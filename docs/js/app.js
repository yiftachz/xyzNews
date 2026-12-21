import {
  loadPrefs, savePrefs, loadModel, saveModel, loadHistory, saveHistory, loadToken, saveToken,
  exportData, parseImport, emptyHistory,
} from './store.js';
import { mediaLabel, timeAgo } from './feed.js';
import { buildFeed, applyFeedback, decayModel, emptyModel, matchesInterests, mulberry32 } from './rank.js';
import { refreshWithToken, testToken, repoFromLocation } from './refresh.js';
import { el, icon, renderCard, collapsedCard, toast } from './ui.js';

const PAGE_SIZE = 30;
const SEEN_AFTER_MS = 1000; // a card counts as seen after being at least 60% visible for 1s

const state = {
  feed: null,
  feedError: null,
  prefs: loadPrefs(),
  model: decayModel(loadModel()),
  history: loadHistory(),
  refreshing: false,
  seed: (Math.random() * 2 ** 32) >>> 0, // stable exploration picks within one session
};
saveModel(state.model);
saveHistory(state.history);

const $ = (sel) => document.querySelector(sel);
const app = $('#app');
const backBtn = $('#back-btn');
const refreshBtn = $('#refresh-btn');
const settingsBtn = $('#settings-btn');
const pageTitle = $('#page-title');
const statusBar = $('#status-bar');

// ---------- data ----------

async function loadFeed({ bust = false } = {}) {
  // cache: 'no-cache' revalidates with the server; the ?t= param also bypasses the Pages CDN cache.
  const res = await fetch(`data/feed.json${bust ? `?t=${Date.now()}` : ''}`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  state.feed = await res.json();
  state.feedError = null;
}

function topicParents() {
  return Object.fromEntries((state.feed?.topics || []).map((t) => [t.id, t.parent || null]));
}

function feedOptions() {
  const f = state.feed || { media_types: [], topics: [], sources: [] };
  return {
    mediaTypes: f.media_types.map((id) => ({ id, label: mediaLabel(id), icon: icon(id) })),
    topics: f.topics.map((t) => ({ id: t.id, label: t.name, parent: t.parent || null })),
  };
}

function newOptions() {
  const { mediaTypes, topics } = feedOptions();
  const p = state.prefs;
  return [
    ...mediaTypes.filter((o) => !p.knownMediaTypes.includes(o.id)),
    ...topics.filter((o) => !o.parent && !p.knownTopics.includes(o.id)),
  ];
}

function markAllKnown() {
  const { mediaTypes, topics } = feedOptions();
  state.prefs.knownMediaTypes = mediaTypes.map((o) => o.id);
  state.prefs.knownTopics = topics.map((o) => o.id);
  savePrefs(state.prefs);
}

let historySaveTimer;
function saveHistorySoon() {
  clearTimeout(historySaveTimer);
  historySaveTimer = setTimeout(() => saveHistory(state.history), 500);
}

const TIER_NAMES = { 1: 'highly reliable', 2: 'reliable', 3: 'mixed, use with care', 4: 'unreliable' };
const LABEL_NOTES = {
  opinion: 'An author’s argument or view, not straight news reporting.',
  'preprint (not peer-reviewed)': 'Not yet checked by independent experts; findings may change.',
  'peer-reviewed': 'Published in a journal whose papers are reviewed by independent experts (indexed by MEDLINE, or listed in a curated journal index).',
};

// The "why am I seeing this?" line and the reliability info for an entry's details panel.
function explain(entry) {
  const { item } = entry;
  const topicNames = Object.fromEntries((state.feed?.topics || []).map((t) => [t.id, t.name]));
  const source = (state.feed?.sources || []).find((s) => s.id === item.source_id) || {};
  const mine = item.topics.filter((t) => state.prefs.topics.includes(t)).map((t) => topicNames[t] || t);
  const specific = item.topics.filter((t) => (state.feed?.topics || []).find((x) => x.id === t)?.parent);
  const reasons = [];
  if (entry.seen) reasons.push('you’ve seen it already; it’s in the lower-ranked list');
  else if (entry.explore) reasons.push(`Explore: it’s about ${(specific[0] || item.topics[0]) ? topicNames[specific[0] || item.topics[0]] : 'a new topic'}, outside your chosen topics`);
  else if (mine.length) reasons.push(`it matches your topics: ${mine.join(', ')}`);
  else reasons.push('it’s outside your topics (lower-ranked list)');
  if ((state.model.sources[item.source_id]?.w || 0) >= 0.3) reasons.push(`${item.source_name} is a source you’ve liked`);
  if (item.popularity) reasons.push(item.popularity);
  const why = reasons.join('; ');
  return {
    why: why.charAt(0).toUpperCase() + why.slice(1) + '.',
    tier: item.credibility_tier,
    tierName: TIER_NAMES[item.credibility_tier] || 'unrated',
    tierNote: source.tier_note || '',
    sourceName: item.source_name,
    label: item.label,
    labelNote: LABEL_NOTES[item.label] || '',
    topics: item.topics.map((t) => topicNames[t] || t),
  };
}

// ---------- chrome ----------

function setChrome({ title = 'xyzNews', back = false, actions = false }) {
  pageTitle.textContent = title;
  backBtn.hidden = !back;
  refreshBtn.hidden = !actions;
  settingsBtn.hidden = !actions;
  document.title = title === 'xyzNews' ? 'xyzNews' : `${title} · xyzNews`;
}

let statusTimer;
function setStatus(phase, text) {
  clearTimeout(statusTimer);
  statusBar.hidden = false;
  statusBar.dataset.phase = phase;
  const label = { updating: 'Updating', done: 'Done', failed: 'Failed' }[phase];
  statusBar.replaceChildren(el('strong', {}, `${label}: `), el('span', {}, text));
  if (phase !== 'updating') statusTimer = setTimeout(() => { statusBar.hidden = true; }, phase === 'failed' ? 12000 : 6000);
}

// ---------- pickers ----------

function chipButton(o, selected, known, onToggle) {
  const chip = el('button', { class: 'chip', type: 'button', 'aria-pressed': String(selected.has(o.id)) },
    o.icon ? el('span', { html: o.icon }) : null,
    o.label,
    known && !known.includes(o.id) ? el('span', { class: 'new-badge' }, 'new') : null,
  );
  chip.addEventListener('click', () => {
    selected.has(o.id) ? selected.delete(o.id) : selected.add(o.id);
    onToggle();
  });
  return chip;
}

function panel(title, hint, ...content) {
  return el('section', { class: 'panel' },
    typeof title === 'string' ? el('h2', {}, title) : title,
    hint ? el('p', { class: 'hint' }, hint) : null,
    ...content);
}

function mediaPicker(selected, known, onChange) {
  const { mediaTypes } = feedOptions();
  const box = el('div', { class: 'chips' });
  const draw = () => box.replaceChildren(...mediaTypes.map((o) => chipButton(o, selected, known, () => { draw(); onChange(); })));
  draw();
  return panel('Media types', null, box);
}

// Areas with their sub-topics. Picking an area covers all of it; sub-topics narrow it down.
function topicPicker(selected, known, onChange) {
  const { topics } = feedOptions();
  const areas = topics.filter((t) => !t.parent);
  const box = el('div', { class: 'topic-groups' });
  const draw = () => {
    box.replaceChildren(...areas.map((area) => {
      const subs = topics.filter((t) => t.parent === area.id);
      const areaOn = selected.has(area.id);
      return el('div', { class: 'topic-group' },
        chipButton(area, selected, known, () => { draw(); onChange(); }),
        subs.length ? el('div', { class: 'chips subs' }, ...subs.map((s) => {
          if (areaOn) return el('button', { class: 'chip small', type: 'button', disabled: true, title: `Included in ${area.label}` }, s.label);
          const c = chipButton(s, selected, known, () => { draw(); onChange(); });
          c.classList.add('small');
          return c;
        })) : null);
    }));
  };
  draw();
  return panel('Topics', 'Pick a whole area, or just the sub-topics you want from it.', box);
}

function feedMissingMessage() {
  return el('p', { class: 'empty' },
    state.feedError
      ? `Couldn't load the feed (${state.feedError}). If you're offline, try again once you're connected.`
      : 'Loading…');
}

// ---------- onboarding ----------

function showOnboarding() {
  setChrome({ title: 'Welcome' });
  if (!state.feed) { app.replaceChildren(feedMissingMessage()); return; }
  const types = new Set(state.prefs.mediaTypes.length ? state.prefs.mediaTypes : state.feed.media_types);
  const topics = new Set(state.prefs.topics);
  const start = el('button', { class: 'primary', type: 'button' }, 'Start reading');
  const update = () => { start.disabled = types.size === 0 || topics.size === 0; };
  start.addEventListener('click', () => {
    Object.assign(state.prefs, { onboarded: true, mediaTypes: [...types], topics: [...topics] });
    markAllKnown();
    location.hash = '#feed';
    route();
  });
  update();
  app.replaceChildren(
    el('div', { class: 'intro' },
      el('h2', {}, 'Your news, your way'),
      el('p', {}, 'Pick what you want to see. You can change this any time in Settings. Your choices stay on this device.')),
    mediaPicker(types, null, update),
    topicPicker(topics, null, update),
    el('div', { class: 'sticky-actions' }, start),
  );
}

// ---------- feed ----------

let seenObserver;
let moreObserver;
const seenTimers = new Map();

function trackSeen(card, item) {
  card.dataset.itemId = item.id;
  seenObserver.observe(card);
}

function markSeen(id) {
  if (state.history.seen[id]) return;
  state.history.seen[id] = Date.now();
  saveHistorySoon();
}

function setupSeenObserver() {
  seenObserver?.disconnect();
  seenTimers.forEach(clearTimeout);
  seenTimers.clear();
  seenObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const id = e.target.dataset.itemId;
      if (e.isIntersecting) {
        if (!seenTimers.has(id)) seenTimers.set(id, setTimeout(() => { markSeen(id); seenObserver.unobserve(e.target); }, SEEN_AFTER_MS));
      } else {
        clearTimeout(seenTimers.get(id));
        seenTimers.delete(id);
      }
    }
  }, { threshold: 0.6 });
}

function cardHandlers(list) {
  const parents = topicParents();
  const rerenderCard = (oldNode, entry) => {
    const fresh = renderCard(entry, { vote: state.history.votes[entry.item.id], showImages: state.prefs.showImages !== false, handlers: cardHandlers(list) });
    fresh.dataset.source = entry.item.source_id;
    oldNode.replaceWith(fresh);
    trackSeen(fresh, entry.item);
  };
  return {
    explain,
    onOpen(item) { markSeen(item.id); },
    onUp(item, card) {
      const snapshot = structuredClone(state.model);
      applyFeedback(state.model, item, 'up', parents);
      state.history.votes[item.id] = 'up';
      markSeen(item.id);
      saveModel(state.model);
      saveHistory(state.history);
      toast('Got it. You’ll see more like this.', {
        action: {
          label: 'Undo',
          onClick: () => {
            state.model = snapshot;
            delete state.history.votes[item.id];
            saveModel(state.model);
            saveHistory(state.history);
            card.querySelector('.vote[aria-pressed]')?.setAttribute('aria-pressed', 'false');
          },
        },
      });
    },
    onDown(item, kind, card) {
      const snapshot = { model: structuredClone(state.model), blocked: [...(state.prefs.blockedSources || [])] };
      applyFeedback(state.model, item, kind, parents);
      state.history.hidden[item.id] = Date.now();
      state.history.votes[item.id] = 'down';
      let message = 'Hidden.';
      const collapsed = [];
      if (kind === 'down-topic') message = 'Hidden. You’ll see less of this topic.';
      if (kind === 'down-source') {
        state.prefs.blockedSources = [...new Set([...(state.prefs.blockedSources || []), item.source_id])];
        savePrefs(state.prefs);
        message = `Blocked ${item.source_name}. You won’t see it again (undo in Settings).`;
        // Collapse every other visible card from that source too.
        for (const other of list.querySelectorAll('.card[data-source]')) {
          if (other !== card && other.dataset.source === item.source_id) {
            const stub = collapsedCard(`${item.source_name} blocked.`);
            collapsed.push([stub, other]);
            other.replaceWith(stub);
          }
        }
      }
      saveModel(state.model);
      saveHistory(state.history);
      const entry = { item, explore: card.querySelector('.explore') !== null, seen: false };
      const stub = collapsedCard(message, () => {
        state.model = snapshot.model;
        state.prefs.blockedSources = snapshot.blocked;
        delete state.history.hidden[item.id];
        delete state.history.votes[item.id];
        saveModel(state.model);
        savePrefs(state.prefs);
        saveHistory(state.history);
        for (const [s, original] of collapsed) s.replaceWith(original);
        rerenderCard(stub, entry);
      });
      card.replaceWith(stub);
    },
  };
}

function showFeed() {
  setChrome({ actions: true });
  if (!state.feed) { app.replaceChildren(feedMissingMessage()); return; }
  const now = Date.now();
  const { main, rest } = buildFeed({
    items: state.feed.items,
    prefs: state.prefs,
    model: state.model,
    seen: state.history.seen,
    hidden: state.history.hidden,
    now,
    rng: mulberry32(state.seed),
  });

  const exploreShare = Math.round((state.prefs.exploreRate ?? 0.25) * 100);
  const status = el('p', { class: 'feed-status' },
    `${main.length} new stories · updated ${timeAgo(state.feed.generated_at, now)}${exploreShare ? ` · ${exploreShare}% explore` : ''}`);
  const fresh = newOptions();
  const banner = fresh.length
    ? el('section', { class: 'panel' },
        el('div', { class: 'row' },
          el('span', {}, `New choices available: ${fresh.map((o) => o.label).join(', ')}`),
          el('button', { class: 'link-btn', type: 'button', onclick: () => { location.hash = '#settings'; } }, 'Review')))
    : null;

  const list = el('div', { class: 'cards' });
  const sentinel = el('div', { class: 'sentinel' });
  const handlers = cardHandlers(list);
  setupSeenObserver();
  moreObserver?.disconnect();

  let queue = main;
  let shown = 0;
  let showingRest = false;
  const appendCards = () => {
    const next = queue.slice(shown, shown + PAGE_SIZE);
    for (const entry of next) {
      const card = renderCard(entry, { now, vote: state.history.votes[entry.item.id], showImages: state.prefs.showImages !== false, handlers });
      card.dataset.source = entry.item.source_id;
      list.append(card);
      if (!entry.seen) trackSeen(card, entry.item);
    }
    shown += next.length;
    if (shown >= queue.length) {
      moreObserver.unobserve(sentinel);
      list.append(showingRest ? endCard() : caughtUpCard());
    }
  };
  const caughtUpCard = () => {
    const card = el('section', { class: 'panel caught-up' },
      el('h2', {}, 'You’re all caught up'),
      el('p', { class: 'hint' }, main.length
        ? 'That’s every new story matching your interests.'
        : 'No new stories match your interests right now.'),
      el('div', { class: 'row-buttons' },
        rest.length ? el('button', { class: 'secondary', type: 'button', onclick: () => {
          card.remove();
          showingRest = true;
          queue = rest;
          shown = 0;
          appendCards();
          if (shown < queue.length) moreObserver.observe(sentinel);
        } }, 'Show lower-ranked items') : null,
        el('button', { class: 'secondary', type: 'button', onclick: onRefresh }, 'Refresh')));
    return card;
  };
  const endCard = () => el('p', { class: 'empty' }, 'That’s everything from the last 7 days.');

  moreObserver = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) appendCards(); }, { rootMargin: '800px' });
  app.replaceChildren(status, banner || '', list, sentinel);
  appendCards();
  if (shown < queue.length) moreObserver.observe(sentinel);
}

// ---------- settings ----------

function showSettings() {
  setChrome({ title: 'Settings', back: true });
  if (!state.feed) { app.replaceChildren(feedMissingMessage()); return; }
  const p = state.prefs;
  const types = new Set(p.mediaTypes);
  const topics = new Set(p.topics);
  const save = () => { p.mediaTypes = [...types]; p.topics = [...topics]; savePrefs(p); };

  app.replaceChildren(
    mediaPicker(types, [...p.knownMediaTypes], save),
    topicPicker(topics, [...p.knownTopics], save),
    explorationPanel(),
    imagesPanel(),
    blockedPanel(),
    tokenPanel(),
    backupPanel(),
    el('section', { class: 'panel about' },
      el('h2', {}, 'About'),
      el('p', {}, `Feed generated ${new Date(state.feed.generated_at).toLocaleString()} · ${state.feed.items.length} items from ${state.feed.sources.length} sources (reliability tiers 1–${state.feed.max_tier}).`),
      el('p', {}, 'Your preferences and learning are stored only on this device.')),
  );
  markAllKnown(); // "new" badges show once, on this visit
}

function explorationPanel() {
  const value = Math.round((state.prefs.exploreRate ?? 0.25) * 100);
  const label = el('output', {}, `${value}%`);
  const slider = el('input', { type: 'range', min: '0', max: '50', step: '5', value: String(value), 'aria-label': 'Exploration share' });
  slider.addEventListener('input', () => {
    label.textContent = `${slider.value}%`;
    state.prefs.exploreRate = Number(slider.value) / 100;
    savePrefs(state.prefs);
  });
  return panel(el('div', { class: 'row' }, el('h2', {}, 'Exploration'), label),
    'Share of the feed picked from topics outside your choices, marked “Explore”. 0% turns it off.',
    slider);
}

function imagesPanel() {
  const box = el('input', { type: 'checkbox', id: 'show-images' });
  box.checked = state.prefs.showImages !== false;
  box.addEventListener('change', () => { state.prefs.showImages = box.checked; savePrefs(state.prefs); });
  return panel(el('label', { class: 'row switch', for: 'show-images' }, el('h2', {}, 'Show images'), box),
    'Thumbnails load directly from each publisher’s server (like visiting their site, so they see your IP address; no referrer is sent). Turn off to load nothing from other sites until you tap a story.');
}

function blockedPanel() {
  const list = el('ul', { class: 'plain-list' });
  const all = el('ul', { class: 'plain-list sources' });
  const setBlocked = (id, on) => {
    const set = new Set(state.prefs.blockedSources || []);
    on ? set.add(id) : set.delete(id);
    state.prefs.blockedSources = [...set];
    savePrefs(state.prefs);
    draw();
  };
  const sources = [...state.feed.sources].sort((a, b) => a.name.localeCompare(b.name));
  const draw = () => {
    const blocked = new Set(state.prefs.blockedSources || []);
    const blockedSources = sources.filter((s) => blocked.has(s.id));
    list.replaceChildren(...(blockedSources.length
      ? blockedSources.map((s) => el('li', { class: 'row' }, el('span', {}, s.name),
          el('button', { class: 'link-btn', type: 'button', onclick: () => setBlocked(s.id, false) }, 'Unblock')))
      : [el('li', { class: 'hint' }, 'None blocked.')]));
    all.replaceChildren(...sources.map((s) => el('li', { class: 'source-row' },
      el('div', { class: 'row' },
        el('span', {}, el('span', { class: `tier tier-${s.tier}`, title: `Reliability tier ${s.tier} of 4` }, `T${s.tier}`), ' ', s.name),
        el('button', { class: 'link-btn', type: 'button', onclick: () => setBlocked(s.id, !blocked.has(s.id)) }, blocked.has(s.id) ? 'Unblock' : 'Block')),
      el('p', { class: 'hint' }, s.tier_note || ''))));
  };
  draw();
  return panel('Sources',
    `Blocked sources are hidden for good. Only sources rated tier 1–${state.feed.max_tier} reach the app (1 = highly reliable, 2 = reliable); the threshold is max_tier in sources.yaml.`,
    list,
    el('details', {}, el('summary', {}, `All ${sources.length} sources and their reliability tiers`), all));
}

function tokenPanel() {
  const repo = repoFromLocation(location);
  const input = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'github_pat_…', 'aria-label': 'GitHub token' });
  const status = el('p', { class: 'hint' });
  const drawStatus = () => {
    const t = loadToken();
    status.textContent = t ? `A token is saved (ending …${t.slice(-4)}). Refresh will start a new fetch.` : 'No token saved. Refresh only reloads the latest hourly update.';
  };
  drawStatus();
  const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener' }, text);
  return panel('Refresh on demand (optional)',
    'With a GitHub token, the Refresh button starts a new fetch right away (takes about 1–2 minutes) instead of only reloading the last hourly update.',
    el('ol', { class: 'steps' },
      el('li', {}, 'Open ', link('https://github.com/settings/personal-access-tokens/new', 'GitHub → new fine-grained token'), '.'),
      el('li', {}, `Repository access: “Only select repositories” → ${repo.repo}.`),
      el('li', {}, 'Repository permissions: Actions → “Read and write”. Leave everything else as is.'),
      el('li', {}, 'Pick an expiry (e.g. 90 days), generate, and paste it here.')),
    el('div', { class: 'token-row' }, input,
      el('button', { class: 'secondary', type: 'button', onclick: () => {
        const v = input.value.trim();
        if (!v) { toast('Paste a token first.'); return; }
        saveToken(v);
        input.value = '';
        drawStatus();
        toast('Token saved on this device.');
      } }, 'Save')),
    el('div', { class: 'row-buttons' },
      el('button', { class: 'link-btn', type: 'button', onclick: async () => {
        const t = loadToken();
        if (!t) { toast('No token saved.'); return; }
        try { await testToken(t); toast('Token works: it can see the fetch workflow.'); } catch (e) { toast(e.message, { ms: 6000 }); }
      } }, 'Test token'),
      el('button', { class: 'link-btn', type: 'button', onclick: () => { saveToken(''); drawStatus(); toast('Token removed from this device.'); } }, 'Remove token')),
    status,
    el('p', { class: 'hint' }, 'The token is stored only on this device, sent only to api.github.com, and never included in exports. To revoke it, delete it at ',
      link('https://github.com/settings/personal-access-tokens', 'github.com/settings/personal-access-tokens'), '.'),
  );
}

function backupPanel() {
  const fileInput = el('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const data = parseImport(await file.text());
      if (!confirm('Replace your current preferences and learning with the ones in this file?')) return;
      Object.assign(state, { prefs: data.prefs, model: data.model, history: data.history });
      savePrefs(state.prefs);
      saveModel(state.model);
      saveHistory(state.history);
      toast('Preferences imported.');
      route();
    } catch (e) {
      toast(e.message, { ms: 6000 });
    }
  });
  const exportBtn = el('button', { class: 'secondary', type: 'button', onclick: () => {
    const blob = new Blob([JSON.stringify(exportData(state), null, 2)], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: `xyznews-preferences-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } }, 'Export');
  const importBtn = el('button', { class: 'secondary', type: 'button', onclick: () => fileInput.click() }, 'Import');
  const resetBtn = el('button', { class: 'secondary danger', type: 'button', onclick: () => {
    if (!confirm('Forget everything the app has learned from your thumbs up/down? Your topics, media types and blocked sources stay.')) return;
    state.model = emptyModel();
    state.history.votes = {};
    saveModel(state.model);
    saveHistory(state.history);
    toast('Learning reset.');
  } }, 'Reset learning');
  const clearSeenBtn = el('button', { class: 'secondary', type: 'button', onclick: () => {
    if (!confirm('Show stories you have already seen or hidden again?')) return;
    state.history = { ...emptyHistory(), votes: state.history.votes };
    saveHistory(state.history);
    toast('Seen history cleared.');
  } }, 'Clear seen history');
  return panel('Backup & reset',
    'Export saves your choices and learning to a file (for backup or another device). The GitHub token is never included.',
    el('div', { class: 'row-buttons' }, exportBtn, importBtn, fileInput),
    el('div', { class: 'row-buttons' }, resetBtn, clearSeenBtn));
}

// ---------- refresh ----------

async function plainReload() {
  await loadFeed({ bust: true });
  route();
}

async function onRefresh() {
  if (state.refreshing) return;
  const token = loadToken();
  state.refreshing = true;
  refreshBtn.classList.add('spinning');
  try {
    if (!token) {
      await plainReload();
      setStatus('done', `No GitHub token saved, so this reloaded the latest hourly update (from ${timeAgo(state.feed.generated_at)}). Add a token in Settings to fetch new stories on demand.`);
      return;
    }
    const before = new Set((state.feed?.items || []).map((i) => i.id));
    const result = await refreshWithToken({
      token,
      previousGeneratedAt: state.feed?.generated_at,
      reload: async () => { await loadFeed({ bust: true }); return state.feed.generated_at; },
      onState: setStatus,
    });
    route();
    const added = state.feed.items.filter((i) => !before.has(i.id) && matchesInterests(i, state.prefs)).length;
    setStatus('done', result.changed
      ? `${added} new ${added === 1 ? 'story' : 'stories'} for you.`
      : 'No new stories since the last update.');
  } catch (err) {
    setStatus('failed', err.message);
  } finally {
    state.refreshing = false;
    refreshBtn.classList.remove('spinning');
  }
}

// ---------- routing ----------

function route() {
  moreObserver?.disconnect();
  if (!state.prefs.onboarded) return showOnboarding();
  if (location.hash === '#settings') return showSettings();
  return showFeed();
}

backBtn.addEventListener('click', () => { location.hash = '#feed'; });
settingsBtn.addEventListener('click', () => { location.hash = '#settings'; });
refreshBtn.addEventListener('click', onRefresh);
window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });
document.addEventListener('visibilitychange', () => { if (document.hidden) saveHistory(state.history); });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker not registered:', err));
}

route();
loadFeed()
  .catch((err) => { state.feedError = err.message; })
  .finally(route);
