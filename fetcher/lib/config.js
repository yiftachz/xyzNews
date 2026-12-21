// Loads and validates sources.yaml.
import { readFile } from 'node:fs/promises';
import yaml from 'js-yaml';

export const MEDIA_TYPES = ['article', 'paper', 'video', 'podcast', 'social'];

const DEFAULT_SETTINGS = { max_tier: 2, keep_days: 7, max_items: 1500, max_items_per_source: 100 };

export async function loadConfig(path) {
  const doc = yaml.load(await readFile(path, 'utf8')) || {};
  return validateConfig(doc);
}

export function validateConfig(doc) {
  const settings = { ...DEFAULT_SETTINGS, ...(doc.settings || {}) };
  const topics = doc.topics || {};
  const topicKeywords = doc.topic_keywords || {};
  const errors = [];
  const seen = new Set();
  const sources = (doc.sources || []).filter((s, i) => {
    const where = `sources[${i}] (${s?.id ?? 'no id'})`;
    const problems = [];
    if (!s || !s.id) problems.push('missing id');
    else if (seen.has(s.id)) problems.push('duplicate id');
    if (!s?.name) problems.push('missing name');
    if (!s?.url) problems.push('missing url');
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
