import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedupe, titleTokens, similarTitles } from '../fetcher/lib/dedupe.js';
import { passesGate, gateSources, gateItems } from '../fetcher/lib/gate.js';
import { canonicalUrl, toPlainText, truncate, assignTopics, compileTopicKeywords, normalizeEntry, pickImage, detectLabel } from '../fetcher/lib/normalize.js';
import { buildItems, buildMeta } from '../fetcher/lib/build.js';
import { validateConfig, flattenTopics } from '../fetcher/lib/config.js';

const item = (over) => ({
  id: over.url, title: 'Some title here', url: 'https://example.com/a', source_id: 's1', source_name: 'S1',
  published: new Date().toISOString(), summary: '', media_type: 'article', topics: ['world'], credibility_tier: 2, label: null, ...over,
});

test('tier gate keeps tiers <= max_tier only', () => {
  assert.equal(passesGate(1, 2), true);
  assert.equal(passesGate(2, 2), true);
  assert.equal(passesGate(3, 2), false);
  assert.equal(passesGate(4, 4), true);
  assert.equal(passesGate(undefined, 2), false);
  const { allowed, blocked } = gateSources([{ id: 'a', tier: 1 }, { id: 'b', tier: 3 }], 2);
  assert.deepEqual(allowed.map((s) => s.id), ['a']);
  assert.deepEqual(blocked.map((s) => s.id), ['b']);
});

test('gateItems drops items from removed or now-too-low-tier sources', () => {
  const sources = new Map([['ok', { tier: 1 }], ['low', { tier: 3 }]]);
  const out = gateItems([item({ source_id: 'ok' }), item({ source_id: 'low' }), item({ source_id: 'gone' })], sources, 2);
  assert.deepEqual(out.map((i) => i.source_id), ['ok']);
});

test('canonicalUrl strips tracking, www, fragments and trailing slash', () => {
  assert.equal(canonicalUrl('http://www.Example.com/story/?utm_source=rss&id=5#top'), 'https://example.com/story?id=5');
  assert.equal(canonicalUrl('https://example.com/'), 'https://example.com/');
  assert.equal(canonicalUrl('not a url'), null);
});

test('dedupe by URL keeps the first occurrence', () => {
  const out = dedupe([
    item({ url: 'https://example.com/a?utm_source=x', title: 'First headline about things', canonical_url: 'https://example.com/a' }),
    item({ url: 'https://example.com/a', title: 'Different wording entirely now', canonical_url: 'https://example.com/a' }),
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].title, 'First headline about things');
});

test('dedupe by near-identical title prefers the more reliable source', () => {
  const out = dedupe([
    item({ url: 'https://a.com/1', canonical_url: 'https://a.com/1', title: 'Earthquake of magnitude 7.1 strikes off coast of Japan', credibility_tier: 2 }),
    item({ url: 'https://b.com/2', canonical_url: 'https://b.com/2', title: 'Earthquake of magnitude 7.1 strikes off the coast of Japan', credibility_tier: 1 }),
    item({ url: 'https://c.com/3', canonical_url: 'https://c.com/3', title: 'Japan earthquake: what we know so far' }),
  ]);
  assert.deepEqual(out.map((i) => i.url), ['https://b.com/2', 'https://c.com/3']);
});

test('short titles only dedupe when identical', () => {
  assert.equal(similarTitles(titleTokens('Live: Day 3'), titleTokens('Live: Day 4')), false);
  assert.equal(similarTitles(titleTokens('Markets today'), titleTokens('Markets Today!')), true);
});

test('toPlainText and truncate produce clean plain text up to 280 chars', () => {
  assert.equal(toPlainText('<p>Hello&nbsp;<b>world</b> &amp; &#8220;friends&#8221;</p>'), 'Hello world & “friends”');
  assert.equal(toPlainText('&lt;p&gt;escaped&lt;/p&gt;'), 'escaped');
  assert.equal(toPlainText('<i>Science</i>’s pick<p>Next</p>'), 'Science’s pick Next');
  const long = 'word '.repeat(100);
  const t = truncate(long.trim(), 280);
  assert.ok(t.length <= 280);
  assert.ok(t.endsWith('…'));
});

test('assignTopics adds keyword topics on whole words only', () => {
  const kw = compileTopicKeywords({ 'israel-middle-east': ['israel', 'west bank'], technology: ['ai'] });
  assert.deepEqual(assignTopics(['world'], 'Talks in Israel and the West Bank', kw).sort(), ['israel-middle-east', 'world']);
  assert.deepEqual(assignTopics(['world'], 'Rain in Spain', kw), ['world']); // "ai" inside "rain"/"spain" must not match
});

test('sub-topics pull in their area; dotted keywords match', () => {
  const tree = flattenTopics({ world: { name: 'World', sub: { 'us-canada': 'US' } }, tech: { name: 'Tech', sub: { ai: 'AI' } } });
  const kw = compileTopicKeywords({ 'us-canada': ['u.s.'], ai: ['ai'] });
  assert.deepEqual(assignTopics([], 'The U.S. bets on AI.', kw, tree).sort(), ['ai', 'tech', 'us-canada', 'world']);
  assert.deepEqual(assignTopics([], 'Thus spoke', kw, tree), []);
});

test('only_for limits keyword topics to sources covering those areas', () => {
  const tree = flattenTopics({ world: { name: 'World', sub: { 'us-canada': 'US' } }, culture: 'Culture' });
  const kw = compileTopicKeywords({ 'us-canada': { only_for: ['world'], words: ['american'] } });
  assert.deepEqual(assignTopics(['culture'], 'An American film', kw, tree), ['culture']);
  assert.deepEqual(assignTopics(['world'], 'An American envoy', kw, tree).sort(), ['us-canada', 'world']);
});

test('pickImage prefers wide media images and skips tracking pixels', () => {
  const src = { type: 'article' };
  assert.equal(pickImage({ 'media:content': [{ $: { url: 'https://i.x/a.jpg?w=140', width: '140' } }, { $: { url: 'https://i.x/a.jpg?w=460', width: '460' } }] }, src), 'https://i.x/a.jpg?w=460');
  assert.equal(pickImage({ content: '<img src="https://c.x/count.gif"><img src="https://c.x/photo.jpg">' }, src), 'https://c.x/photo.jpg');
  assert.equal(pickImage({ 'media:thumbnail': [{ $: { url: 'https://ichef.bbci.co.uk/ace/standard/240/p/a.jpg', width: '240' } }] }, src), 'https://ichef.bbci.co.uk/ace/standard/480/p/a.jpg');
  assert.equal(pickImage({ content: '<img src="http://insecure.x/a.jpg">' }, src), null);
  assert.equal(pickImage({}, { type: 'podcast' }, 'https://p.x/show.jpg'), 'https://p.x/show.jpg');
});

test('detectLabel finds opinion pieces by path, category or title', () => {
  assert.equal(detectLabel({}, 'https://www.theguardian.com/commentisfree/2026/dec/21/x', 'A view'), 'opinion');
  assert.equal(detectLabel({}, 'https://www.haaretz.com/opinion/2026-12-21/ty-article/x', 'X'), 'opinion');
  assert.equal(detectLabel({ categories: ['World', 'Opinion'] }, 'https://x.com/a', 'X'), 'opinion');
  assert.equal(detectLabel({ categories: [{ _: 'Op-Ed' }] }, 'https://x.com/a', 'X'), 'opinion');
  assert.equal(detectLabel({}, 'https://x.com/a', 'Opinion: why X matters'), 'opinion');
  assert.equal(detectLabel({}, 'https://x.com/news/opinion-polls-tighten', 'Opinion polls tighten'), null);
  assert.equal(detectLabel({ categories: ['World'] }, 'https://x.com/world/a', 'Plain news'), null);
});

test('dedupe merges topics from duplicate copies', () => {
  const out = dedupe([
    item({ url: 'https://bbc.co.uk/x', canonical_url: 'https://bbc.co.uk/x', topics: ['world'], credibility_tier: 1 }),
    item({ url: 'https://bbc.co.uk/x', canonical_url: 'https://bbc.co.uk/x', topics: ['world', 'europe'], credibility_tier: 1 }),
  ]);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].topics.sort(), ['europe', 'world']);
});

test('normalizeEntry builds the schema and clamps future dates', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  const src = { id: 's', name: 'Src', type: 'video', topics: ['science'], tier: 1 };
  const it = normalizeEntry({ title: 'A <i>video</i>', link: 'https://x.com/v?utm_medium=rss', isoDate: '2030-01-01T00:00:00Z', contentSnippet: 'desc' }, src, { now });
  assert.equal(it.title, 'A video');
  assert.equal(it.published, new Date(now).toISOString());
  assert.equal(it.media_type, 'video');
  assert.equal(it.credibility_tier, 1);
  assert.equal(it.label, null);
  assert.equal(normalizeEntry({ title: '', link: 'https://x.com' }, src), null);
});

test('buildItems merges, drops old items, gates, caps per source and total', () => {
  const now = Date.parse('2026-06-10T00:00:00Z');
  const day = 864e5;
  const sources = [{ id: 'a', name: 'A', type: 'article', tier: 1 }, { id: 'b', name: 'B', type: 'article', tier: 3 }];
  const settings = { max_tier: 2, keep_days: 7, max_items: 3, max_items_per_source: 2 };
  const mk = (src, n, ageDays) => item({ source_id: src, url: `https://e.com/${src}${n}`, title: `Unique headline number ${src} ${n} xyz`, published: new Date(now - ageDays * day).toISOString() });
  const out = buildItems({
    existing: [mk('a', 1, 8)], // too old
    fresh: [mk('a', 2, 1), mk('a', 3, 2), mk('a', 4, 3), mk('b', 1, 0)],
    sources, settings, now,
  });
  assert.deepEqual(out.map((i) => i.url), ['https://e.com/a2', 'https://e.com/a3']);
  assert.ok(!('canonical_url' in out[0]));
});

test('buildMeta derives topics and media types from sources', () => {
  const meta = buildMeta({
    sources: [{ id: 'a', name: 'A', type: 'video', tier: 1, topics: ['science'] }],
    topics: { science: { name: 'Science', parent: null }, space: { name: 'Space', parent: 'science' }, sports: { name: 'Sports', parent: null } },
    items: [{ topics: ['space'] }],
  });
  assert.deepEqual(meta.media_types, ['video']);
  assert.deepEqual(meta.topics, [{ id: 'science', name: 'Science', parent: null }, { id: 'space', name: 'Space', parent: 'science' }]);
});

test('validateConfig rejects bad sources but keeps good ones', () => {
  const cfg = validateConfig({
    topics: { world: 'World' },
    sources: [
      { id: 'ok', name: 'OK', type: 'article', url: 'https://x', topics: ['world'], tier: 1 },
      { id: 'bad', name: 'Bad', type: 'blog', url: 'https://x', topics: ['nope'], tier: 9 },
    ],
  });
  assert.deepEqual(cfg.sources.map((s) => s.id), ['ok']);
  assert.equal(cfg.errors.length, 1);
  assert.equal(cfg.settings.max_tier, 2);
});
