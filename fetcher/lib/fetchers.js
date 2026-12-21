// One entry point per source kind. Each returns items in the common schema.
// sources.yaml `fetcher:` picks the kind (default rss). See README "Papers and social".
import Parser from 'rss-parser';
import { fetchFeed, USER_AGENT } from './fetch-rss.js';
import { normalizeEntry, makeItem, toPlainText } from './normalize.js';

const DAY = 864e5;
const PREPRINT = 'preprint (not peer-reviewed)';
const PEER_REVIEWED = 'peer-reviewed';

async function getJson(url, { timeoutMs = 20000, headers = {}, retries = 2 } = {}) {
  const res = await fetch(url, { headers: { 'user-agent': USER_AGENT, accept: 'application/json', ...headers }, signal: AbortSignal.timeout(timeoutMs) });
  if (res.status === 429 && retries > 0) { // rate limited: back off and try again
    await new Promise((r) => setTimeout(r, 2000));
    return getJson(url, { timeoutMs, headers, retries: retries - 1 });
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// Spaces out calls to one host (arXiv asks for 3 s between requests, NCBI allows 3 per second).
const lanes = new Map();
function throttle(key, gapMs) {
  const prev = lanes.get(key) || Promise.resolve();
  const next = prev.then(() => new Promise((r) => setTimeout(r, gapMs)));
  lanes.set(key, next);
  return prev;
}

const daysAgo = (n, now) => new Date(now - n * DAY).toISOString().slice(0, 10);

// ---------- RSS / Atom (news sites, YouTube, podcasts, Mastodon) ----------

async function rss(source, ctx) {
  const { entries, image } = await fetchFeed(source.url);
  return entries.map((e) => normalizeEntry(e, source, { ...ctx, feedImage: image })).filter(Boolean);
}

// ---------- arXiv (API, Atom) ----------

const atom = new Parser();
async function arxiv(source, ctx) {
  await throttle('arxiv', 3100);
  const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(source.query)}` +
    `&sortBy=submittedDate&sortOrder=descending&max_results=${source.max || 25}`;
  const res = await fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const feed = await atom.parseString(await res.text());
  return (feed.items || []).map((e) => {
    const abs = String(e.id || e.link || '').replace(/^http:/, 'https:').replace(/v\d+$/, '');
    return makeItem(source, {
      title: e.title,
      url: abs,
      published: e.isoDate || e.pubDate,
      summary: e.summary || e.contentSnippet,
      label: PREPRINT,
    }, ctx);
  }).filter(Boolean);
}

// ---------- PubMed (NCBI E-utilities) ----------

const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const medlineCache = new Map();

// "Currently indexed for MEDLINE" according to the NLM Catalog.
async function isMedlineIndexed(nlmId) {
  if (!nlmId) return false;
  if (!medlineCache.has(nlmId)) {
    medlineCache.set(nlmId, (async () => {
      await throttle('ncbi', 450);
      const r = await getJson(`${EUTILS}/esearch.fcgi?db=nlmcatalog&retmode=json&term=${encodeURIComponent(`${nlmId}[nlmid] AND currentlyindexed[All]`)}`);
      return Number(r.esearchresult?.count) > 0;
    })());
  }
  return medlineCache.get(nlmId);
}

async function pubmed(source, ctx) {
  await throttle('ncbi', 450);
  const search = await getJson(`${EUTILS}/esearch.fcgi?db=pubmed&retmode=json&sort=pub_date&datetype=edat&reldate=7` +
    `&retmax=${source.max || 20}&term=${encodeURIComponent(source.query)}`);
  const ids = search.esearchresult?.idlist || [];
  if (!ids.length) return [];
  await throttle('ncbi', 450);
  const summary = await getJson(`${EUTILS}/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(',')}`);
  const items = [];
  for (const id of ids) {
    const r = summary.result?.[id];
    if (!r?.title) continue;
    const entrez = r.history?.find((h) => h.pubstatus === 'entrez')?.date || r.sortpubdate;
    const isPreprint = (r.pubtype || []).some((t) => /preprint/i.test(t));
    const label = isPreprint ? PREPRINT : (await isMedlineIndexed(r.nlmuniqueid)) ? PEER_REVIEWED : null;
    const authors = (r.authors || []).filter((a) => a.authtype === 'Author').map((a) => a.name);
    const byline = authors.length ? `${authors.slice(0, 3).join(', ')}${authors.length > 3 ? ' et al.' : ''}. ` : '';
    items.push(makeItem(source, {
      title: r.title,
      url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
      published: entrez ? entrez.replace(/\//g, '-').replace(' ', 'T') + ':00Z' : null,
      summary: `${byline}${r.fulljournalname || r.source}${r.pubtype?.length ? ` · ${r.pubtype.join(', ')}` : ''}`,
      label,
    }, ctx));
  }
  return items.filter(Boolean);
}

// ---------- OpenAlex ----------

// OpenAlex rebuilds abstracts from an inverted index: { word: [positions] }.
function abstractFrom(inv) {
  if (!inv) return '';
  const words = [];
  for (const [w, positions] of Object.entries(inv)) for (const p of positions) words[p] = w;
  return words.join(' ');
}

async function openalex(source, ctx) {
  const key = process.env.OPENALEX_API_KEY;
  const filter = [`from_publication_date:${daysAgo(7, ctx.now)}`, `to_publication_date:${daysAgo(0, ctx.now)}`, source.query].join(',');
  const url = `https://api.openalex.org/works?filter=${encodeURIComponent(filter)}&sort=publication_date:desc` +
    `&per-page=${source.max || 25}&select=id,title,doi,publication_date,type,primary_location,abstract_inverted_index` +
    (key ? `&api_key=${encodeURIComponent(key)}` : '');
  const data = await getJson(url);
  return (data.results || []).map((w) => {
    const src = w.primary_location?.source || {};
    if (src.is_suspected_hijacked) return null;
    const isPreprint = w.type === 'preprint' || src.type === 'repository';
    const indexed = src.type === 'journal' && (src.is_core || src.is_in_doaj);
    return makeItem(source, {
      title: w.title,
      url: w.doi || w.primary_location?.landing_page_url || w.id,
      published: w.publication_date ? `${w.publication_date}T00:00:00Z` : null,
      summary: [src.display_name, abstractFrom(w.abstract_inverted_index)].filter(Boolean).join(' · '),
      label: isPreprint ? PREPRINT : indexed ? PEER_REVIEWED : null,
    }, ctx);
  }).filter(Boolean);
}

// ---------- Hacker News (Algolia API) ----------

async function hackernews(source, ctx) {
  const since = Math.floor((ctx.now - 2 * DAY) / 1000);
  const minPoints = source.min_points || 150;
  const data = await getJson(`https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=${source.max || 50}` +
    `&numericFilters=${encodeURIComponent(`points>=${minPoints},created_at_i>${since}`)}`);
  return (data.hits || []).map((h) => {
    const discussion = `https://news.ycombinator.com/item?id=${h.objectID}`;
    const item = makeItem(source, {
      title: h.title,
      url: h.url || discussion,
      published: h.created_at,
      summary: `${h.points} points · ${h.num_comments ?? 0} comments on Hacker News`,
    }, ctx);
    if (item) item.popularity = `popular on Hacker News (${h.points} points)`;
    return item;
  }).filter(Boolean);
}

// ---------- link shorteners ----------

const SHORTENERS = /^(bit\.ly|buff\.ly|ow\.ly|trib\.al|reut\.rs|apne\.ws|nyti\.ms|t\.co|dlvr\.it|tinyurl\.com|shorturl\.at|wapo\.st|cnn\.it|n\.pr|bbc\.in|econ\.st|on\.ft\.com|propub\.li|lnkd\.in)$/i;

// Follows a short link's redirects (without loading the page) to get the real article URL, so
// dedupe works and taps don't go through the shortener.
export async function resolveShortLink(url, hops = 4) {
  let current = url;
  for (let i = 0; i < hops; i++) {
    let host;
    try { host = new URL(current).hostname.replace(/^www\./, ''); } catch { return url; }
    if (i > 0 && !SHORTENERS.test(host)) return current;
    if (!SHORTENERS.test(host)) return current;
    try {
      const res = await fetch(current, { method: 'HEAD', redirect: 'manual', headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(8000) });
      const loc = res.headers.get('location');
      if (!loc) return current;
      current = new URL(loc, current).href;
    } catch {
      return current;
    }
  }
  return current;
}

// ---------- Bluesky (public AppView API, no login) ----------

async function bluesky(source, ctx) {
  const data = await getJson(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(source.handle)}` +
    `&filter=posts_no_replies&limit=${source.max || 30}`);
  const posts = (data.feed || []).filter((f) => !f.reason);
  return (await Promise.all(posts.map(async ({ post }) => {
    const text = toPlainText(post.record?.text || '');
    const ext = post.embed?.external || post.embed?.media?.external;
    const rkey = String(post.uri).split('/').pop();
    const postUrl = `https://bsky.app/profile/${post.author.handle}/post/${rkey}`;
    return makeItem(source, {
      title: ext?.title || (text.length > 140 ? `${text.slice(0, 139)}…` : text),
      url: ext?.uri ? await resolveShortLink(ext.uri) : postUrl,
      published: post.record?.createdAt || post.indexedAt,
      summary: ext?.title ? text || ext.description : ext?.description || '',
      image: ext?.thumb || post.embed?.images?.[0]?.thumb || null,
    }, ctx);
  }))).filter(Boolean);
}

const FETCHERS = { rss, arxiv, pubmed, openalex, hackernews, bluesky };
export const FETCHER_KINDS = Object.keys(FETCHERS);

// Slow-moving sources can set every_hours (e.g. 6): they are fetched only on runs whose UTC hour is a
// multiple of it, which keeps API use low. Their earlier items stay in the feed in between.
export function isDue(source, now, force = false) {
  const n = source.every_hours;
  return force || !n || new Date(now).getUTCHours() % n === 0;
}

export async function fetchSourceItems(source, ctx) {
  const fn = FETCHERS[source.fetcher || 'rss'];
  if (!fn) throw new Error(`unknown fetcher "${source.fetcher}"`);
  return fn(source, ctx);
}
