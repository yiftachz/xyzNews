// Loads and validates sources.yaml.
import { readFile } from 'node:fs/promises';
import yaml from 'js-yaml';

const FETCHER_KINDS = ['rss', 'arxiv', 'pubmed', 'openalex', 'hackernews', 'bluesky'];

export const MEDIA_TYPES = ['article', 'paper', 'video', 'podcast', 'social'];

const DEFAULT_SETTINGS = { max_tier: 2, keep_days: 7, max_items: 1500, max_items_per_source: 100 };

export async function loadConfig(path) {
  const doc = yaml.load(await readFile(path, 'utf8')) || {};
  return validateConfig(doc);
}

export function validateConfig(doc) {
  const settings = { ...DEFAULT_SETTINGS, ...(doc.settings || {}) };
  const errors = [];
  const topics = flattenTopics(doc.topics || {}, errors);
  const topicKeywords = doc.topic_keywords || {};
  for (const [t, spec] of Object.entries(topicKeywords)) {
    if (!topics[t]) errors.push(`topic_keywords: unknown topic "${t}"`);
    for (const a of (!Array.isArray(spec) && spec?.only_for) || []) if (!topics[a]) errors.push(`topic_keywords.${t}.only_for: unknown topic "${a}"`);
  }
  const seen = new Set();
  const sources = (doc.sources || []).filter((s, i) => {
    const where = `sources[${i}] (${s?.id ?? 'no id'})`;
    const problems = [];
    if (!s || !s.id) problems.push('missing id');
    else if (seen.has(s.id)) problems.push('duplicate id');
    if (!s?.name) problems.push('missing name');
    const kind = s?.fetcher || 'rss';
    if (!FETCHER_KINDS.includes(kind)) problems.push(`fetcher must be one of ${FETCHER_KINDS.join('/')}`);
    if (kind === 'rss' && !s?.url) problems.push('missing url');
    if (['arxiv', 'pubmed', 'openalex'].includes(kind) && !s?.query) problems.push('missing query');
    if (kind === 'bluesky' && !s?.handle) problems.push('missing handle');
    if (!MEDIA_TYPES.includes(s?.type)) problems.push(`type must be one of ${MEDIA_TYPES.join('/')}`);
    if (!Number.isInteger(s?.tier) || s.tier < 1 || s.tier > 4) problems.push('tier must be 1-4');
    if (!Array.isArray(s?.topics) || s.topics.length === 0) problems.push('topics must be a non-empty list');
    else for (const t of s.topics) if (!topics[t]) problems.push(`unknown topic "${t}" (add it under topics:)`);
    if (problems.length) { errors.push(`${where}: ${problems.join(', ')}`); return false; }
    seen.add(s.id);
    return true;
  });
  return { settings, topics, topicKeywords, sources, errors };
}

// topics: { area: "Name" } or { area: { name, sub: { id: "Name" } } }  ->  { id: { name, parent } }
export function flattenTopics(tree, errors = []) {
  const flat = {};
  for (const [id, val] of Object.entries(tree)) {
    const name = typeof val === 'string' ? val : val?.name;
    if (!name) { errors.push(`topics.${id}: missing name`); continue; }
    flat[id] = { name, parent: null };
    for (const [subId, subName] of Object.entries((typeof val === 'object' && val.sub) || {})) {
      if (flat[subId] || tree[subId]) { errors.push(`topics.${id}.sub.${subId}: duplicate topic id`); continue; }
      flat[subId] = { name: subName, parent: id };
    }
  }
  return flat;
}
