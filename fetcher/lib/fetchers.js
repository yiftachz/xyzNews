// One entry point per source kind. Each returns items in the common schema.
// sources.yaml: `fetcher:` picks the kind (default rss).
import { fetchFeed } from './fetch-rss.js';
import { normalizeEntry } from './normalize.js';

const FETCHERS = {
  async rss(source, ctx) {
    const { entries, image } = await fetchFeed(source.url);
    return entries.map((e) => normalizeEntry(e, source, { ...ctx, feedImage: image })).filter(Boolean);
  },
};

export const FETCHER_KINDS = Object.keys(FETCHERS);

export async function fetchSourceItems(source, ctx) {
  const fn = FETCHERS[source.fetcher || 'rss'];
  if (!fn) throw new Error(`unknown fetcher "${source.fetcher}"`);
  return fn(source, ctx);
}
