import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyModel, applyFeedback, decayModel, freshness, preference, score, keywordsOf,
  pickExploration, isExploreSlot, diversify, buildFeed, mulberry32, sampleBeta, WEIGHT_CAP,
} from '../docs/js/rank.js';

const NOW = Date.parse('2026-06-10T12:00:00Z');
const HOUR = 36e5;
const PARENTS = { world: null, europe: 'world', science: null, space: 'science', sports: null };
let n = 0;
const item = (over = {}) => ({
  id: `i${++n}`, title: `Story ${n}`, url: `https://e.com/${n}`, source_id: 's1', source_name: 'S1',
  published: new Date(NOW - HOUR).toISOString(), summary: '', media_type: 'article', topics: ['world'],
  credibility_tier: 1, label: null, ...over,
});
const prefs = (over = {}) => ({ mediaTypes: ['article'], topics: ['world'], exploreRate: 0, blockedSources: [], ...over });

test('freshness halves every 24 hours', () => {
  assert.equal(freshness(new Date(NOW).toISOString(), NOW), 1);
  assert.ok(Math.abs(freshness(new Date(NOW - 24 * HOUR).toISOString(), NOW) - 0.5) < 1e-9);
  assert.ok(freshness(new Date(NOW - 48 * HOUR).toISOString(), NOW) < freshness(new Date(NOW - 24 * HOUR).toISOString(), NOW));
});

test('thumbs up raises sub-topic most, area a little, plus source and keywords', () => {
  const m = emptyModel(NOW);
  applyFeedback(m, item({ topics: ['science', 'space'], source_id: 'nasa', title: 'Telescope spots galaxy' }), 'up', PARENTS);
  assert.equal(m.topics.space.w, 0.4);
  assert.equal(m.topics.science.w, 0.15);
  assert.equal(m.topics.space.up, 1);
  assert.equal(m.sources.nasa.w, 0.3);
  assert.ok(m.keywords.telescope.w > 0);
});

test('each thumbs-down reason updates a different part of the model', () => {
  const it = item({ topics: ['sports'], source_id: 'x', title: 'Cricket final tonight' });
  const a = applyFeedback(emptyModel(NOW), it, 'down-topic', PARENTS);
  assert.equal(a.topics.sports.w, -0.6);
  assert.equal(a.topics.sports.down, 1);
  assert.equal(a.sources.x, undefined);

  const b = applyFeedback(emptyModel(NOW), it, 'down-source', PARENTS);
  assert.equal(b.sources.x.w, -1);
  assert.deepEqual(b.topics, {});

  const c = applyFeedback(emptyModel(NOW), it, 'down-seen', PARENTS);
  assert.deepEqual(c, emptyModel(NOW));
});

test('weights are capped and decay slowly toward zero', () => {
  const m = emptyModel(NOW);
  for (let i = 0; i < 30; i++) applyFeedback(m, item({ topics: ['world'] }), 'up', PARENTS);
  assert.equal(m.topics.world.w, WEIGHT_CAP);
  decayModel(m, NOW + 30 * 864e5); // one half-life later
  assert.ok(Math.abs(m.topics.world.w - WEIGHT_CAP / 2) < 1e-9);
  const before = m.topics.world.w;
  decayModel(m, NOW + 30 * 864e5 + 3600e3); // < 1 day later: no-op
  assert.equal(m.topics.world.w, before);
});

test('preference and score reward liked topics and sources', () => {
  const m = emptyModel(NOW);
  m.topics.science = { w: 1, up: 2, down: 0 };
  m.sources.bad = { w: -1, up: 0, down: 1 };
  const liked = item({ topics: ['science'] });
  const plain = item({ topics: ['world'] });
  const disliked = item({ topics: ['world'], source_id: 'bad' });
  assert.ok(preference(liked, m) > preference(plain, m));
  assert.ok(score(liked, m, NOW) > score(plain, m, NOW));
  assert.ok(score(disliked, m, NOW) < score(plain, m, NOW));
});

test('keywordsOf drops short words, stopwords and numbers', () => {
  assert.deepEqual(keywordsOf("Mars rover's 2026 photos show what water did"), ['mars', 'rover', 'photos', 'show', 'water']);
});

test('explore slots give the requested share', () => {
  const slots = Array.from({ length: 100 }, (_, i) => isExploreSlot(i, 0.25)).filter(Boolean).length;
  assert.equal(slots, 25);
  assert.equal(Array.from({ length: 100 }, (_, i) => isExploreSlot(i, 0)).filter(Boolean).length, 0);
});

test('Thompson sampling prefers liked topics and avoids disliked ones', () => {
  const rng = mulberry32(42);
  const m = emptyModel(NOW);
  m.topics.liked = { w: 1, up: 20, down: 0 };
  m.topics.disliked = { w: -1, up: 0, down: 20 };
  const counts = { liked: 0, disliked: 0 };
  for (let r = 0; r < 200; r++) {
    const pool = [item({ topics: ['liked'] }), item({ topics: ['disliked'] })];
    const [pick] = pickExploration(pool, 1, m, { now: NOW, rng });
    counts[pick.topics[0]]++;
  }
  assert.ok(counts.liked > 190, JSON.stringify(counts));
  const s = sampleBeta(1, 1, rng);
  assert.ok(s > 0 && s < 1);
});

test('diversify: no more than 2 consecutive items share a source or topic while alternatives remain', () => {
  // Ranked input arrives in clumps (6 world stories from one source, then sports, then science).
  const entries = [
    ...Array.from({ length: 6 }, () => ({ item: item({ source_id: 'a', topics: ['world'] }) })),
    ...Array.from({ length: 6 }, () => ({ item: item({ source_id: 'b', topics: ['sports'] }) })),
    ...Array.from({ length: 6 }, () => ({ item: item({ source_id: 'c', topics: ['science'] }) })),
  ];
  const out = diversify(entries).map((e) => e.item);
  assert.equal(out.length, 18);
  // Expected: aab aab aab bcb bcc ccc. Higher-ranked stories are never pushed below lower-ranked
  // ones just to balance the tail, so the last few (only "c" left) may cluster. Check the part
  // where alternatives exist.
  assert.equal(out.map((x) => x.source_id).join(''), 'aabaabaabbcbbccccc');
  for (let i = 2; i < 13; i++) {
    const run = out.slice(i - 2, i + 1);
    assert.ok(!run.every((x) => x.source_id === run[0].source_id), `source run ending at ${i}`);
    assert.ok(!run[0].topics.some((t) => run.every((x) => x.topics.includes(t))), `topic run ending at ${i}`);
  }
  assert.equal(out[0].id, entries[0].item.id); // top story stays on top
});

test('diversify keeps order when it cannot help', () => {
  const entries = Array.from({ length: 5 }, () => ({ item: item({ source_id: 'a' }) }));
  assert.deepEqual(diversify(entries).map((e) => e.item.id), entries.map((e) => e.item.id));
});

test('buildFeed: filters, hides seen/hidden/blocked, ranks fresh first, mixes in exploration', () => {
  const fresh = item({ published: new Date(NOW - HOUR).toISOString() });
  const old = item({ published: new Date(NOW - 72 * HOUR).toISOString(), source_id: 's2' });
  const seenIt = item();
  const hiddenIt = item();
  const blockedIt = item({ source_id: 'blocked' });
  const video = item({ media_type: 'video' });
  const outside = Array.from({ length: 3 }, () => item({ topics: ['science'], source_id: 's3' }));
  const { main, rest } = buildFeed({
    items: [old, fresh, seenIt, hiddenIt, blockedIt, video, ...outside],
    prefs: prefs({ exploreRate: 0.5, blockedSources: ['blocked'] }),
    model: emptyModel(NOW),
    seen: { [seenIt.id]: NOW },
    hidden: { [hiddenIt.id]: NOW },
    now: NOW,
    rng: mulberry32(1),
  });
  const mainIds = main.map((e) => e.item.id);
  assert.ok(mainIds.indexOf(fresh.id) < mainIds.indexOf(old.id));
  assert.equal(main.filter((e) => !e.explore).length, 2);
  assert.equal(main.filter((e) => e.explore).length, 2); // 50% share: 2 explore for 2 main
  for (const bad of [seenIt, hiddenIt, blockedIt, video]) assert.ok(!mainIds.includes(bad.id));
  // rest: the unpicked outside item, then the seen one
  assert.equal(rest.length, 2);
  assert.equal(rest.at(-1).item.id, seenIt.id);
  assert.equal(rest.at(-1).seen, true);
});

test('buildFeed with exploration off shows only your interests', () => {
  const { main } = buildFeed({
    items: [item(), item({ topics: ['science'] })],
    prefs: prefs({ exploreRate: 0 }),
    model: emptyModel(NOW),
    now: NOW,
  });
  assert.equal(main.length, 1);
  assert.equal(main[0].explore, false);
});

test('export never contains the token; import rejects foreign files', async () => {
  const { exportData, parseImport } = await import('../docs/js/store.js');
  const out = exportData({ prefs: { topics: ['world'], token: 'secret' }, model: emptyModel(NOW), history: {} });
  const back = parseImport(JSON.stringify(out));
  assert.ok(!('token' in back.prefs));
  assert.ok(!JSON.stringify(exportData({ prefs: {}, model: {}, history: {} })).includes('githubToken'));
  assert.throws(() => parseImport('{"hello":1}'), /not an xyzNews/);
  assert.throws(() => parseImport('nope'), /not valid JSON/);
});

test('repoFromLocation reads owner and repo from the Pages URL', async () => {
  const { repoFromLocation } = await import('../docs/js/refresh.js');
  assert.deepEqual(repoFromLocation({ hostname: 'yiftachz.github.io', pathname: '/xyzNews/' }), { owner: 'yiftachz', repo: 'xyzNews' });
  assert.deepEqual(repoFromLocation({ hostname: 'localhost', pathname: '/' }), { owner: 'yiftachz', repo: 'xyzNews' });
});

test('papers and podcasts age slower than articles', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  const threeDays = '2026-12-18T12:00:00Z';
  assert.ok(Math.abs(freshness(threeDays, now, 'paper') - 0.5) < 1e-9);
  assert.ok(Math.abs(freshness(threeDays, now) - 0.125) < 1e-9);
  assert.ok(freshness(threeDays, now, 'podcast') > freshness(threeDays, now, 'video'));
});
