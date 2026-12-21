// Ranking and learning. Pure functions only (no DOM, no storage), so they run in Node tests.
//
// Model: a weight per topic, per source and per title keyword, each { w, up, down }.
//   w     learned preference, clamped to [-3, 3], slowly decays toward 0
//   up    number of thumbs-up involving it (used by exploration)
//   down  number of thumbs-down involving it

export const WEIGHT_CAP = 3;
export const MODEL_HALF_LIFE_DAYS = 30; // learned weights halve after a month without new feedback
export const FRESH_HALF_LIFE_HOURS = 24; // an item's freshness halves every day
// Slower media age slower: papers reach the indexes days after submission and stay relevant longer.
export const FRESH_HALF_LIFE_BY_TYPE = { paper: 72, podcast: 48 };
const KEYWORD_LIMIT = 400;
const DAY_MS = 864e5;

export function emptyModel(now = Date.now()) {
  return { version: 1, topics: {}, sources: {}, keywords: {}, decayedAt: now };
}

const STOPWORDS = new Set(('about after again against all also among another around because been before being between both ' +
  'could does doing down during each even every from further have having here into just more most much must never ' +
  'only other over same says should since some still such than that their them then there these they this those ' +
  'through under until very what when where which while will with would your year years first last week says said ' +
  'news live latest update how why who new’s what’s took make makes made gets take takes give gives back know want ' +
  'like look looks says told tell many people thing things time times could might '.trim()).split(' '));

// Distinctive lowercase words from a title (4+ letters, no stopwords), at most 8.
export function keywordsOf(title) {
  const words = String(title).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]s\b/g, '').split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
  return [...new Set(words)].slice(0, 8);
}

const clamp = (x) => Math.max(-WEIGHT_CAP, Math.min(WEIGHT_CAP, x));

function bump(map, key, delta, counter) {
  const e = (map[key] ||= { w: 0, up: 0, down: 0 });
  e.w = clamp(e.w + delta);
  if (counter) e[counter] += 1;
}

// Slow decay: multiply every weight by 0.5^(days / half-life). Applied at most once a day.
export function decayModel(model, now = Date.now()) {
  const days = (now - (model.decayedAt || now)) / DAY_MS;
  if (days < 1) return model;
  const f = 0.5 ** (days / MODEL_HALF_LIFE_DAYS);
  for (const map of [model.topics, model.sources, model.keywords]) {
    for (const [k, e] of Object.entries(map)) {
      e.w *= f;
      if (Math.abs(e.w) < 0.01 && map === model.keywords) delete map[k];
    }
  }
  model.decayedAt = now;
  return model;
}

// Splits an item's topics into the most specific ones (sub-topics) and their areas.
// parents: { topicId: parentId | null }
function splitTopics(item, parents) {
  const subs = item.topics.filter((t) => parents[t]);
  const areas = item.topics.filter((t) => !parents[t]);
  return subs.length ? { specific: subs, general: areas } : { specific: areas, general: [] };
}

// kind: 'up' | 'down-topic' | 'down-source' | 'down-seen'
export function applyFeedback(model, item, kind, parents = {}) {
  const { specific, general } = splitTopics(item, parents);
  if (kind === 'up') {
    for (const t of specific) bump(model.topics, t, 0.4, 'up');
    for (const t of general) bump(model.topics, t, 0.15, 'up');
    bump(model.sources, item.source_id, 0.3, 'up');
    for (const k of keywordsOf(item.title)) bump(model.keywords, k, 0.15, 'up');
  } else if (kind === 'down-topic') {
    for (const t of specific) bump(model.topics, t, -0.6, 'down');
    for (const t of general) bump(model.topics, t, -0.15, 'down');
  } else if (kind === 'down-source') {
    bump(model.sources, item.source_id, -1, 'down');
  } // 'down-seen' changes nothing in the model; the caller just hides the item.
  pruneKeywords(model);
  return model;
}

function pruneKeywords(model) {
  const entries = Object.entries(model.keywords);
  if (entries.length <= KEYWORD_LIMIT) return;
  entries.sort((a, b) => Math.abs(b[1].w) - Math.abs(a[1].w));
  model.keywords = Object.fromEntries(entries.slice(0, KEYWORD_LIMIT));
}

export function freshness(publishedIso, now = Date.now(), mediaType = 'article') {
  const ageHours = Math.max(0, (now - Date.parse(publishedIso)) / 36e5);
  return 0.5 ** (ageHours / (FRESH_HALF_LIFE_BY_TYPE[mediaType] || FRESH_HALF_LIFE_HOURS));
}

// Learned preference for an item: mean topic weight + source weight + keyword signal.
export function preference(item, model) {
  const tw = item.topics.map((t) => model.topics[t]?.w || 0);
  const topic = tw.length ? tw.reduce((a, b) => a + b, 0) / tw.length : 0;
  const source = model.sources[item.source_id]?.w || 0;
  const kws = keywordsOf(item.title).map((k) => model.keywords[k]?.w || 0).filter((w) => w !== 0);
  const keyword = Math.max(-1, Math.min(1, kws.reduce((a, b) => a + b, 0)));
  return topic + source + keyword;
}

// Final score: freshness, boosted or damped by preference (exp keeps it positive and smooth).
export function score(item, model, now = Date.now()) {
  return freshness(item.published, now, item.media_type) * Math.exp(0.6 * preference(item, model));
}

export function matchesInterests(item, prefs) {
  return prefs.mediaTypes.includes(item.media_type) && item.topics.some((t) => prefs.topics.includes(t));
}

// ---------- exploration (Thompson sampling over topics) ----------

// Gamma(k) for integer k: sum of k exponentials. Beta(a, b) = X / (X + Y).
function gammaInt(k, rng) {
  let s = 0;
  for (let i = 0; i < k; i++) s -= Math.log(1 - rng());
  return s;
}
export function sampleBeta(a, b, rng = Math.random) {
  const x = gammaInt(Math.min(a, 30), rng);
  const y = gammaInt(Math.min(b, 30), rng);
  return x / (x + y);
}

// Picks up to `count` items from `pool`. Each pick: sample a Beta(1+up, 1+down) per topic present in
// the pool, take the topic with the highest sample, then that topic's best remaining item.
// Topics with no history have the widest distribution, so they get tried; disliked ones fade out.
export function pickExploration(pool, count, model, { now = Date.now(), rng = Math.random } = {}) {
  const remaining = new Map(pool.map((it) => [it.id, it]));
  const scores = new Map(pool.map((it) => [it.id, score(it, model, now)]));
  const picks = [];
  while (picks.length < count && remaining.size) {
    const topics = new Set();
    for (const it of remaining.values()) it.topics.forEach((t) => topics.add(t));
    let best = null;
    let bestTheta = -1;
    for (const t of topics) {
      const e = model.topics[t] || { up: 0, down: 0 };
      const theta = sampleBeta(1 + e.up, 1 + e.down, rng);
      if (theta > bestTheta) { bestTheta = theta; best = t; }
    }
    let chosen = null;
    let chosenScore = -1;
    for (const it of remaining.values()) {
      if (!it.topics.includes(best)) continue;
      const s = scores.get(it.id);
      if (s > chosenScore) { chosenScore = s; chosen = it; }
    }
    remaining.delete(chosen.id);
    picks.push(chosen);
  }
  return picks;
}

// Slot i (0-based) is an exploration slot when the running share crosses an integer:
// rate 0.25 -> slots 3, 7, 11, ... so exactly ~25% of the feed explores.
export function isExploreSlot(i, rate) {
  return rate > 0 && Math.floor((i + 1) * rate) > Math.floor(i * rate);
}

// ---------- diversity ----------

function violates(out, item, maxRun) {
  if (out.length < maxRun) return false;
  const last = out.slice(-maxRun).map((e) => e.item);
  if (last.every((x) => x.source_id === item.source_id)) return true;
  return item.topics.some((t) => last.every((x) => x.topics.includes(t)));
}

// Greedy re-rank: keep order, but never let more than `maxRun` consecutive entries share a source
// or a topic, when an item within the next `window` positions can break the run. Best effort: if
// nothing in the window can break a run (e.g. the tail of a one-topic feed), order is kept.
export function diversify(entries, { maxRun = 2, window = 40 } = {}) {
  const pool = [...entries];
  const out = [];
  while (pool.length) {
    let idx = 0;
    const limit = Math.min(window, pool.length);
    for (let k = 0; k < limit; k++) {
      if (!violates(out, pool[k].item, maxRun)) { idx = k; break; }
    }
    out.push(pool.splice(idx, 1)[0]);
  }
  return out;
}

// ---------- the feed ----------

// Returns { main, rest }: arrays of { item, explore, seen }.
//   main: unseen items matching your interests, ranked, with exploration items mixed in
//   rest: what "Show lower-ranked items" reveals: unpicked items outside your interests, then seen ones
export function buildFeed({ items, prefs, model, seen = {}, hidden = {}, now = Date.now(), rng = Math.random }) {
  const blocked = new Set(prefs.blockedSources || []);
  const eligible = items.filter((it) => prefs.mediaTypes.includes(it.media_type) && !blocked.has(it.source_id) && !hidden[it.id]);
  const unseen = eligible.filter((it) => !seen[it.id]);
  const byScore = (list) => list.map((it) => ({ it, s: score(it, model, now) })).sort((a, b) => b.s - a.s).map((x) => x.it);

  const mainItems = byScore(unseen.filter((it) => matchesInterests(it, prefs)));
  const explorePool = unseen.filter((it) => !matchesInterests(it, prefs));
  const rate = Math.max(0, Math.min(0.5, prefs.exploreRate ?? 0.25));
  const wanted = rate > 0 ? Math.round((mainItems.length * rate) / (1 - rate)) : 0;
  const explored = pickExploration(explorePool, Math.min(wanted, explorePool.length), model, { now, rng });

  const merged = [];
  let m = 0;
  let x = 0;
  for (let i = 0; m < mainItems.length || x < explored.length; i++) {
    if ((isExploreSlot(i, rate) && x < explored.length) || m >= mainItems.length) {
      merged.push({ item: explored[x++], explore: true, seen: false });
    } else {
      merged.push({ item: mainItems[m++], explore: false, seen: false });
    }
  }

  const pickedIds = new Set(explored.map((it) => it.id));
  const rest = [
    ...byScore(explorePool.filter((it) => !pickedIds.has(it.id))).map((item) => ({ item, explore: false, seen: false })),
    ...byScore(eligible.filter((it) => seen[it.id])).map((item) => ({ item, explore: false, seen: true })),
  ];
  return { main: diversify(merged), rest };
}

// Seeded RNG for tests and stable per-session ordering.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
