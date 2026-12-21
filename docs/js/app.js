import { loadPrefs, savePrefs } from './store.js';
import { filterItems, sortNewest, mediaLabel, timeAgo } from './feed.js';
import { el, icon, renderCard, toast } from './ui.js';

const PAGE_SIZE = 30;
const state = { feed: null, prefs: loadPrefs(), feedError: null };

const $ = (sel) => document.querySelector(sel);
const app = $('#app');
const backBtn = $('#back-btn');
const refreshBtn = $('#refresh-btn');
const settingsBtn = $('#settings-btn');
const pageTitle = $('#page-title');

// ---------- data ----------

async function loadFeed({ bust = false } = {}) {
  // cache: 'no-cache' revalidates with the server; the ?t= param also bypasses the Pages CDN cache.
  const res = await fetch(`data/feed.json${bust ? `?t=${Date.now()}` : ''}`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  state.feed = await res.json();
  state.feedError = null;
}

function feedOptions() {
  const f = state.feed || { media_types: [], topics: [] };
  return {
    mediaTypes: f.media_types.map((id) => ({ id, label: mediaLabel(id), icon: icon(id) })),
    topics: f.topics.map((t) => ({ id: t.id, label: t.name })),
  };
}

function newOptions() {
  const { mediaTypes, topics } = feedOptions();
  const p = state.prefs;
  return [
    ...mediaTypes.filter((o) => !p.knownMediaTypes.includes(o.id)),
    ...topics.filter((o) => !p.knownTopics.includes(o.id)),
  ];
}

function markAllKnown() {
  const { mediaTypes, topics } = feedOptions();
  state.prefs.knownMediaTypes = mediaTypes.map((o) => o.id);
  state.prefs.knownTopics = topics.map((o) => o.id);
  savePrefs(state.prefs);
}

// ---------- shared pieces ----------

function setChrome({ title = 'xyzNews', back = false, actions = false }) {
  pageTitle.textContent = title;
  backBtn.hidden = !back;
  refreshBtn.hidden = !actions;
  settingsBtn.hidden = !actions;
  document.title = title === 'xyzNews' ? 'xyzNews' : `${title} · xyzNews`;
}

// Multi-select chip group. `selected` is a Set that is mutated in place.
function choicePicker({ title, hint, options, selected, known, onChange }) {
  const changed = () => { syncToggle(); onChange(); };
  const chips = options.map((o) => {
    const chip = el('button', { class: 'chip', type: 'button', 'aria-pressed': String(selected.has(o.id)) },
      o.icon ? el('span', { html: o.icon }) : null,
      o.label,
      known && !known.includes(o.id) ? el('span', { class: 'new-badge' }, 'new') : null,
    );
    chip.addEventListener('click', () => {
      selected.has(o.id) ? selected.delete(o.id) : selected.add(o.id);
      chip.setAttribute('aria-pressed', String(selected.has(o.id)));
      changed();
    });
    return chip;
  });
  const toggleAll = el('button', { class: 'link-btn', type: 'button' }, 'Select all');
  const syncToggle = () => { toggleAll.textContent = selected.size === options.length ? 'Clear' : 'Select all'; };
  toggleAll.addEventListener('click', () => {
    const all = selected.size !== options.length;
    selected.clear();
    if (all) options.forEach((o) => selected.add(o.id));
    chips.forEach((c, i) => c.setAttribute('aria-pressed', String(selected.has(options[i].id))));
    changed();
  });
  syncToggle();
  return el('section', { class: 'panel' },
    el('div', { class: 'row' }, el('h2', {}, title), toggleAll),
    hint ? el('p', { class: 'hint' }, hint) : null,
    el('div', { class: 'chips' }, chips),
  );
}

function feedMissingMessage() {
  return el('p', { class: 'empty' },
    state.feedError
      ? `Couldn't load the feed (${state.feedError}). If you're offline, try again once you're connected.`
      : 'Loading…');
}

// ---------- views ----------

function showOnboarding() {
  setChrome({ title: 'Welcome' });
  if (!state.feed) { app.replaceChildren(feedMissingMessage()); return; }
  const { mediaTypes, topics } = feedOptions();
  const selTypes = new Set(state.prefs.mediaTypes.length ? state.prefs.mediaTypes : mediaTypes.map((o) => o.id));
  const selTopics = new Set(state.prefs.topics);
  const start = el('button', { class: 'primary', type: 'button' }, 'Start reading');
  const update = () => { start.disabled = selTypes.size === 0 || selTopics.size === 0; };
  start.addEventListener('click', () => {
    Object.assign(state.prefs, { onboarded: true, mediaTypes: [...selTypes], topics: [...selTopics] });
    markAllKnown();
    location.hash = '#feed';
    route();
  });
  update();
  app.replaceChildren(
    el('div', { class: 'intro' },
      el('h2', {}, 'Your news, your way'),
      el('p', {}, 'Pick what you want to see. You can change this any time in Settings. Your choices stay on this device.')),
    choicePicker({ title: 'Media types', options: mediaTypes, selected: selTypes, onChange: update }),
    choicePicker({ title: 'Topics', hint: 'Pick at least one.', options: topics, selected: selTopics, onChange: update }),
    el('div', { class: 'sticky-actions' }, start),
  );
}

let observer;
function showFeed() {
  setChrome({ actions: true });
  if (!state.feed) { app.replaceChildren(feedMissingMessage()); return; }
  const items = sortNewest(filterItems(state.feed.items, state.prefs));
  const now = Date.now();
  const status = el('p', { class: 'feed-status' },
    `${items.length} stories · updated ${timeAgo(state.feed.generated_at, now)}`);
  const fresh = newOptions();
  const banner = fresh.length
    ? el('section', { class: 'panel' },
        el('div', { class: 'row' },
          el('span', {}, `New choices available: ${fresh.map((o) => o.label).join(', ')}`),
          el('button', { class: 'link-btn', type: 'button', onclick: () => { location.hash = '#settings'; } }, 'Review')))
    : null;

  if (items.length === 0) {
    app.replaceChildren(status, banner || '', el('p', { class: 'empty' }, 'Nothing matches your choices yet. Add topics or media types in Settings.'));
    return;
  }
  const list = el('div', { class: 'cards' });
  const sentinel = el('div', { class: 'sentinel' });
  let shown = 0;
  const more = () => {
    const next = items.slice(shown, shown + PAGE_SIZE);
    list.append(...next.map((it) => renderCard(it, now)));
    shown += next.length;
    if (shown >= items.length) { observer?.disconnect(); sentinel.remove(); }
  };
  more();
  app.replaceChildren(status, banner || '', list, sentinel);
  observer?.disconnect();
  observer = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) more(); }, { rootMargin: '800px' });
  if (shown < items.length) observer.observe(sentinel);
}

function showSettings() {
  setChrome({ title: 'Settings', back: true });
  if (!state.feed) { app.replaceChildren(feedMissingMessage()); return; }
  const { mediaTypes, topics } = feedOptions();
  const p = state.prefs;
  const selTypes = new Set(p.mediaTypes);
  const selTopics = new Set(p.topics);
  const knownTypes = [...p.knownMediaTypes];
  const knownTopics = [...p.knownTopics];
  const save = () => {
    p.mediaTypes = [...selTypes];
    p.topics = [...selTopics];
    savePrefs(p);
  };
  app.replaceChildren(
    choicePicker({ title: 'Media types', options: mediaTypes, selected: selTypes, known: knownTypes, onChange: save }),
    choicePicker({ title: 'Topics', hint: 'Stories matching any selected topic are shown.', options: topics, selected: selTopics, known: knownTopics, onChange: save }),
    el('section', { class: 'panel about' },
      el('h2', {}, 'About'),
      el('p', {}, `Feed generated ${new Date(state.feed.generated_at).toLocaleString()} · ${state.feed.items.length} items from ${state.feed.sources.length} sources (reliability tiers 1–${state.feed.max_tier}).`),
      el('p', {}, 'Preferences are stored only on this device.')),
  );
  markAllKnown(); // "new" badges show once, on this visit
}

function route() {
  observer?.disconnect();
  if (!state.prefs.onboarded) return showOnboarding();
  if (location.hash === '#settings') return showSettings();
  return showFeed();
}

// ---------- events ----------

backBtn.addEventListener('click', () => { location.hash = '#feed'; });
settingsBtn.addEventListener('click', () => { location.hash = '#settings'; });
window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });

refreshBtn.addEventListener('click', async () => {
  if (refreshBtn.classList.contains('spinning')) return;
  refreshBtn.classList.add('spinning');
  try {
    await loadFeed({ bust: true });
    route();
    toast(`Reloaded the latest published feed (updated ${timeAgo(state.feed.generated_at)}).`);
  } catch (err) {
    toast(`Refresh failed: ${err.message}`);
  } finally {
    refreshBtn.classList.remove('spinning');
  }
});

// ---------- start ----------

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker not registered:', err));
}

route();
loadFeed()
  .catch((err) => { state.feedError = err.message; })
  .finally(route);
