// Fetcher entry point: node fetcher/index.js
// Reads sources.yaml, fetches every source, writes docs/data/feed.json only if the content changed.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './lib/config.js';
import { gateSources } from './lib/gate.js';
import { mapLimit } from './lib/fetch-rss.js';
import { fetchSourceItems, isDue } from './lib/fetchers.js';
import { compileTopicKeywords, assignTopics, detectLabel } from './lib/normalize.js';
import { buildItems, buildMeta } from './lib/build.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCES_PATH = resolve(ROOT, 'sources.yaml');
const FEED_PATH = resolve(ROOT, 'docs/data/feed.json');

async function readExisting() {
  try {
    return JSON.parse(await readFile(FEED_PATH, 'utf8'));
  } catch {
    return null;
  }
}

async function main() {
  const now = Date.now();
  const config = await loadConfig(SOURCES_PATH);
  for (const e of config.errors) console.warn(`[config] skipped ${e}`);

  const { allowed, blocked } = gateSources(config.sources, config.settings.max_tier);
  if (blocked.length) {
    console.log(`[gate] max_tier=${config.settings.max_tier}: not fetching ${blocked.map((s) => `${s.id}(tier ${s.tier})`).join(', ')}`);
  }

  const compiledKeywords = compileTopicKeywords(config.topicKeywords);
  const ctx = { now, compiledKeywords, topicTree: config.topics };
  const force = process.argv.includes('--all');
  const results = await mapLimit(allowed, 8, async (source) => {
    if (!isDue(source, now, force)) return { source, items: [], skipped: true };
    try {
      return { source, items: await fetchSourceItems(source, ctx) };
    } catch (err) {
      return { source, items: [], error: err.cause?.code || err.message };
    }
  });

  let failed = 0;
  for (const r of results) {
    if (r.skipped) console.log(`[wait] ${r.source.id}: fetched every ${r.source.every_hours}h (use --all to force)`);
    else if (r.error) { failed++; console.warn(`[fail] ${r.source.id}: ${r.error}`); }
    else console.log(`[ok]   ${r.source.id}: ${r.items.length} entries`);
  }
  if (allowed.length && failed === results.filter((r) => !r.skipped).length) {
    console.error('Every source failed; leaving feed.json untouched.');
    process.exit(1);
  }

  const previous = await readExisting();
  // Re-tag stored items with the current topic rules, so edits to sources.yaml apply right away.
  const sourcesById = new Map(allowed.map((s) => [s.id, s]));
  const existing = (previous?.items || []).map((it) => {
    const src = sourcesById.get(it.source_id);
    if (!src) return it;
    const topics = assignTopics(src.topics, `${it.title} ${it.summary}`, compiledKeywords, config.topics);
    return { ...it, topics, label: it.label || detectLabel({}, it.url, it.title) };
  });
  const items = buildItems({
    existing,
    fresh: results.flatMap((r) => r.items),
    sources: allowed,
    settings: config.settings,
    now,
  });
  const body = { version: 1, max_tier: config.settings.max_tier, ...buildMeta({ sources: allowed, topics: config.topics, items }), items };

  if (previous) {
    const { generated_at, ...prevBody } = previous;
    if (JSON.stringify(prevBody) === JSON.stringify(body)) {
      console.log(`No changes (${items.length} items). feed.json not rewritten.`);
      return;
    }
  }
  await mkdir(dirname(FEED_PATH), { recursive: true });
  await writeFile(FEED_PATH, JSON.stringify({ generated_at: new Date(now).toISOString(), ...body }) + '\n');
  console.log(`Wrote ${items.length} items from ${allowed.length - failed}/${allowed.length} sources to docs/data/feed.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
