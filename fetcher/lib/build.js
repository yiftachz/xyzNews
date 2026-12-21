// Pure feed-building steps (no I/O), so they can be unit tested.
import { dedupe } from './dedupe.js';
import { gateItems } from './gate.js';
import { canonicalUrl } from './normalize.js';

const DAY_MS = 24 * 60 * 60 * 1000;

const byNewest = (a, b) => Date.parse(b.published) - Date.parse(a.published);

// existing: items from the previous feed.json. fresh: items fetched this run.
export function buildItems({ existing = [], fresh = [], sources, settings, now = Date.now() }) {
  const sourcesById = new Map(sources.map((s) => [s.id, s]));
  const cutoff = now - settings.keep_days * DAY_MS;

  // Existing items go first so they win ties (keeps first-seen dates of undated items stable).
  const withCanonical = [...existing, ...fresh].map((it) => ({
    ...it,
    canonical_url: it.canonical_url || canonicalUrl(it.url) || it.url,
  }));
  const recent = withCanonical.filter((it) => Date.parse(it.published) >= cutoff);
  const gated = gateItems(recent, sourcesById, settings.max_tier);
  // Refresh source-derived fields in case sources.yaml changed.
  for (const it of gated) {
    const src = sourcesById.get(it.source_id);
    it.source_name = src.name;
    it.credibility_tier = src.tier;
    it.media_type = src.type;
  }
  const unique = dedupe(gated).sort(byNewest);

  const perSource = new Map();
  const capped = unique.filter((it) => {
    const n = (perSource.get(it.source_id) || 0) + 1;
    perSource.set(it.source_id, n);
    return n <= settings.max_items_per_source;
  });

  return capped.slice(0, settings.max_items).map(({ canonical_url, ...rest }) => rest);
}

// "See bbc-world; extra words." -> that source's note followed by the extra words (for the app).
export function expandNote(note, sources) {
  const m = /^See ([a-z0-9-]+)(?:[.;]\s*(.*))?$/.exec(note || '');
  const ref = m && sources.find((s) => s.id === m[1]);
  if (!ref || /^See /.test(ref.tier_note || '')) return note || '';
  return m[2] ? `${ref.tier_note} ${m[2].charAt(0).toUpperCase()}${m[2].slice(1)}` : ref.tier_note;
}

// Topics and media types offered by the app are derived from the data, not hard-coded:
// a topic is offered if any item (or source) carries it; areas come before their sub-topics.
export function buildMeta({ sources, topics, items = [] }) {
  const used = new Set([...sources.flatMap((s) => s.topics), ...items.flatMap((i) => i.topics)]);
  for (const id of [...used]) if (topics[id]?.parent) used.add(topics[id].parent);
  const mediaTypes = [...new Set(sources.map((s) => s.type))];
  return {
    media_types: mediaTypes,
    topics: Object.entries(topics)
      .filter(([id]) => used.has(id))
      .map(([id, t]) => ({ id, name: t.name, parent: t.parent })),
    sources: sources.map(({ id, name, type, tier, tier_note, topics: t }) =>
      ({ id, name, type, tier, tier_note: expandNote(tier_note, sources), topics: t })),
  };
}
