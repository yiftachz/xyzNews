// Fetches one RSS/Atom feed and returns raw parsed entries.
import Parser from 'rss-parser';

export const USER_AGENT = 'xyzNews-fetcher/1.0 (+https://github.com/yiftachz/xyzNews)';

const parser = new Parser({
  customFields: {
    item: [
      ['media:group', 'media:group'],
      ['media:thumbnail', 'media:thumbnail', { keepArray: true }],
      ['media:content', 'media:content', { keepArray: true }],
      ['dc:date', 'dc:date'],
      'published',
      'updated',
    ],
  },
});

export async function fetchFeed(url, { timeoutMs = 20000 } = {}) {
  const res = await fetch(url, {
    headers: {
      'user-agent': USER_AGENT,
      accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.8',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  const feed = await parser.parseString(xml);
  return { entries: feed.items || [], image: feed.itunes?.image || feed.image?.url || null };
}

// Runs fn over items with at most `limit` in flight.
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
