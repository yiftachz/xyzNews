// Tests every source in sources.yaml (including ones the tier gate skips) and reports problems.
//   npm run check-sources            all sources
//   npm run check-sources -- bbc-world nature   only these ids
// Exit code 1 if any source is DEAD, so it can run in CI.
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../fetcher/lib/config.js';
import { fetchSourceItems } from '../fetcher/lib/fetchers.js';
import { mapLimit } from '../fetcher/lib/fetch-rss.js';
import { passesGate } from '../fetcher/lib/gate.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STALE_DAYS = 14;
const DAY = 864e5;

const config = await loadConfig(resolve(ROOT, 'sources.yaml'));
for (const e of config.errors) console.log(`CONFIG  ${e}`);
const only = process.argv.slice(2);
const sources = only.length ? config.sources.filter((s) => only.includes(s.id)) : config.sources;
const now = Date.now();
const ctx = { now, compiledKeywords: [], topicTree: config.topics };

const started = Date.now();
const rows = await mapLimit(sources, 6, async (s) => {
  const t0 = Date.now();
  try {
    const items = await fetchSourceItems(s, ctx);
    const newest = items.reduce((m, i) => Math.max(m, Date.parse(i.published)), 0);
    const ageDays = newest ? (now - newest) / DAY : Infinity;
    const status = items.length === 0 ? 'EMPTY' : ageDays > STALE_DAYS ? 'STALE' : 'OK';
    return {
      s, status, n: items.length, ageDays, ms: Date.now() - t0,
      images: items.filter((i) => i.image).length, labelled: items.filter((i) => i.label).length,
    };
  } catch (err) {
    return { s, status: 'DEAD', error: err.cause?.code || err.message.split('\n')[0], ms: Date.now() - t0 };
  }
});

const order = { DEAD: 0, EMPTY: 1, STALE: 2, OK: 3 };
rows.sort((a, b) => order[a.status] - order[b.status] || a.s.id.localeCompare(b.s.id));
const pad = (x, n) => String(x).padEnd(n);
console.log(`${pad('STATUS', 7)}${pad('SOURCE', 26)}${pad('TIER', 6)}${pad('ITEMS', 7)}${pad('NEWEST', 10)}${pad('IMG', 6)}DETAIL`);
for (const r of rows) {
  const gate = passesGate(r.s.tier, config.settings.max_tier) ? '' : ' (gated out)';
  const newest = r.ageDays === undefined ? '-' : r.ageDays === Infinity ? 'undated' : r.ageDays < 1 ? `${Math.round(r.ageDays * 24)}h` : `${Math.round(r.ageDays)}d`;
  const img = r.n ? `${Math.round((r.images / r.n) * 100)}%` : '-';
  const detail = r.error || (r.status === 'STALE' ? `nothing new for ${STALE_DAYS}+ days` : r.labelled ? `${r.labelled} labelled` : '');
  console.log(`${pad(r.status, 7)}${pad(r.s.id, 26)}${pad(r.s.tier + gate, 6)}${pad(r.n ?? '-', 7)}${pad(newest, 10)}${pad(img, 6)}${detail}`);
}
const counts = Object.fromEntries(Object.keys(order).map((k) => [k, rows.filter((r) => r.status === k).length]));
console.log(`\n${rows.length} sources in ${Math.round((Date.now() - started) / 1000)}s: ${counts.OK} ok, ${counts.STALE} stale, ${counts.EMPTY} empty, ${counts.DEAD} dead.`);
if (counts.DEAD || counts.EMPTY) console.log('Fix or remove DEAD/EMPTY sources in sources.yaml. STALE ones may just be slow publishers.');
process.exitCode = counts.DEAD ? 1 : 0;
