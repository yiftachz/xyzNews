// Turns raw feed entries into the common item schema.
import { createHash } from 'node:crypto';

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', bull: '•', middot: '·',
  eacute: 'é', egrave: 'è', aacute: 'á', oacute: 'ó', uuml: 'ü', ouml: 'ö', auml: 'ä', copy: '©', reg: '®', trade: '™',
};

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      try { return String.fromCodePoint(n); } catch { return m; }
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? m;
  });
}

// HTML -> plain text, whitespace collapsed.
export function toPlainText(html) {
  if (!html) return '';
  let s = String(html)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, ' ')
    .replace(/<\/?(i|b|em|strong|span|a|u|sup|sub|small|mark|abbr|cite|q)\b[^>]*>/gi, '') // inline: no gap
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  // Entities can decode into tags (e.g. &lt;p&gt;), strip once more.
  s = s.replace(/<[^>]+>/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

export function truncate(s, max = 280) {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:–—-]+$/, '') + '…';
}

const TRACKING_PARAMS = /^(utm_|mc_|fbclid$|gclid$|ocid$|cmpid$|at_|ns_|xtor$|ref$|rss$|src$|smid$|guccounter$|CMP$)/i;

// Canonical form used for dedupe and ids: https, no www, no fragment, no tracking params, no trailing slash.
export function canonicalUrl(raw) {
  try {
    const u = new URL(String(raw).trim());
    u.protocol = 'https:';
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) if (TRACKING_PARAMS.test(key)) u.searchParams.delete(key);
    u.searchParams.sort();
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.replace(/\/+$/, '');
    return u.toString().replace(/\?$/, '');
  } catch {
    return null;
  }
}

export function itemId(canonical) {
  return createHash('sha1').update(canonical).digest('hex').slice(0, 16);
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Compiles topic_keywords into regexes once. Matches whole words/phrases, so "ai" never matches "rain"
// and "u.s." works despite the dots.
export function compileTopicKeywords(topicKeywords) {
  return Object.entries(topicKeywords).map(([topic, spec]) => {
    const words = Array.isArray(spec) ? spec : spec?.words || [];
    return {
      topic,
      onlyFor: Array.isArray(spec) ? null : spec?.only_for || null,
      re: new RegExp(`(?<![\\p{L}\\p{N}])(${words.map((w) => escapeRe(String(w).toLowerCase())).join('|')})(?![\\p{L}\\p{N}])`, 'iu'),
    };
  });
}

// Source topics + keyword topics, plus the parent area of every sub-topic.
// topicTree: { id: { parent } } (from config); optional for flat topic lists.
export function assignTopics(sourceTopics, text, compiledKeywords, topicTree = {}) {
  const withAreas = (list) => new Set([...list, ...list.map((t) => topicTree[t]?.parent).filter(Boolean)]);
  const sourceAreas = withAreas(sourceTopics);
  const topics = new Set(sourceTopics);
  for (const { topic, re, onlyFor } of compiledKeywords) {
    if (onlyFor && !onlyFor.some((a) => sourceAreas.has(a))) continue;
    if (re.test(text)) topics.add(topic);
  }
  return [...withAreas([...topics])];
}

function pickDate(entry) {
  for (const v of [entry.isoDate, entry.pubDate, entry.published, entry.updated, entry['dc:date']]) {
    if (!v) continue;
    const t = Date.parse(v);
    if (!Number.isNaN(t)) return t;
  }
  return null;
}

function pickSummary(entry) {
  const media = entry['media:group']?.['media:description']?.[0];
  return entry.contentSnippet || entry.summary || entry['itunes:summary'] || entry.itunes?.summary ||
    (typeof media === 'string' ? media : media?._) || entry.content || entry.description || '';
}

// ---------- images ----------

const PIXEL = /count\.gif|pixel|tracking|spacer|\/1x1|feedburner|doubleclick|gravatar|emoji|favicon|logo/i;

function httpsImage(raw) {
  if (!raw) return null;
  const url = decodeEntities(String(raw).trim());
  if (!/^https:\/\//i.test(url) || PIXEL.test(url) || /\.(svg|gif)(\?|$)/i.test(url)) return null;
  // BBC serves 240px thumbnails in feeds; the same image exists at 480px.
  return url.replace(/(ichef\.bbci\.co\.uk\/ace\/(?:standard|ws)\/)240\//, '$1480/');
}

const attrs = (x) => x?.$ || {};
const isImageType = (a) => /^image\//i.test(a.type || '') || a.medium === 'image' || (!a.type && !a.medium && /\.(jpe?g|png|webp)(\?|$)/i.test(a.url || ''));

// Best image for an entry: media:thumbnail / media:content (widest), image enclosure, YouTube
// thumbnail, iTunes episode art, first <img> in the HTML. Podcasts fall back to the show's artwork.
export function pickImage(entry, source, feedImage = null) {
  const candidates = [];
  for (const t of entry['media:thumbnail'] || []) candidates.push({ url: attrs(t).url, w: Number(attrs(t).width) || 0 });
  for (const c of entry['media:content'] || []) {
    const a = attrs(c);
    if (isImageType(a)) candidates.push({ url: a.url, w: Number(a.width) || 0 });
    for (const t of c['media:thumbnail'] || []) candidates.push({ url: attrs(t).url, w: Number(attrs(t).width) || 0 });
  }
  if (/^image\//i.test(entry.enclosure?.type || '')) candidates.push({ url: entry.enclosure.url, w: 0 });
  const yt = entry['media:group']?.['media:thumbnail']?.[0];
  if (yt) candidates.push({ url: attrs(yt).url, w: Number(attrs(yt).width) || 480 });
  if (typeof entry.itunes?.image === 'string') candidates.push({ url: entry.itunes.image, w: 0 });
  // Prefer the widest known size, but skip huge originals (slow on phones) when a smaller one exists.
  const sized = candidates.map((c) => ({ ...c, url: httpsImage(c.url) })).filter((c) => c.url);
  sized.sort((a, b) => score(b.w) - score(a.w));
  if (sized[0]) return sized[0].url;
  for (const html of [entry['content:encoded'], entry.content, entry.description, entry.summary]) {
    if (typeof html !== 'string') continue;
    for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
      const tag = m[0];
      const w = Number((/\bwidth=["']?(\d+)/i.exec(tag) || [])[1] || 0);
      if (w && w < 50) continue;
      const url = httpsImage((/\bsrc=["']([^"']+)/i.exec(tag) || [])[1]);
      if (url) return url;
    }
  }
  return source.type === 'podcast' || source.type === 'video' ? httpsImage(feedImage) : null;
}
function score(w) {
  if (!w) return 300; // unknown size: assume medium
  return w > 1600 ? 1600 - (w - 1600) / 10 : w;
}

// ---------- labels ----------

const OPINION_PATH = /\/(opinion|opinions|commentisfree|editorials?|op-?ed|op-eds|columnists?|columns|blogs?|letters|ideas|perspectives?|viewpoints?)(\/|$)/i;
const OPINION_CATEGORY = /^(opinion|opinions|editorial|editorials|op-?ed|commentary|comment is free|columns?|columnists?|letters|perspective|viewpoint|analysis and opinion)$/i;
const OPINION_TITLE = /^(opinion|op-?ed|editorial|column|letters?)\s*[:|–—-]/i;

function categoryNames(entry) {
  return (entry.categories || []).map((c) => (typeof c === 'string' ? c : c?._ || c?.$?.term || '')).map((c) => c.trim());
}

// "opinion" when the feed's categories, the URL path or a title prefix says so; otherwise null.
export function detectLabel(entry, url, title) {
  let path = '';
  try { path = new URL(url).pathname; } catch { /* ignore */ }
  if (OPINION_PATH.test(path)) return 'opinion';
  if (categoryNames(entry).some((c) => OPINION_CATEGORY.test(c))) return 'opinion';
  if (OPINION_TITLE.test(title)) return 'opinion';
  return null;
}

function pickUrl(entry) {
  const link = typeof entry.link === 'string' ? entry.link : entry.link?.href;
  return link || (entry.guid && /^https?:\/\//.test(entry.guid) ? entry.guid : null) || entry.enclosure?.url || null;
}

// Builds a schema item from plain fields; returns null if unusable. Used by every fetcher.
// fields: { title, url, published (date string), summary (HTML or text), label, image }
export function makeItem(source, fields, { now = Date.now(), compiledKeywords = [], topicTree = {} } = {}) {
  const title = toPlainText(fields.title);
  const canonical = fields.url && canonicalUrl(fields.url);
  if (!title || !canonical) return null;
  let published = fields.published ? Date.parse(fields.published) : NaN;
  if (Number.isNaN(published)) published = now; // undated items get "first seen" time; kept stable by merging
  if (published > now) published = now; // clamp bad clocks and future publication dates
  const summary = truncate(toPlainText(fields.summary || ''), 280);
  return {
    id: itemId(canonical),
    title,
    url: String(fields.url).trim(),
    canonical_url: canonical,
    source_id: source.id,
    source_name: source.name,
    published: new Date(published).toISOString(),
    summary,
    media_type: source.type,
    topics: assignTopics(source.topics, `${title} ${summary}`, compiledKeywords, topicTree),
    credibility_tier: source.tier,
    label: fields.label ?? null,
    image: fields.image ? httpsImage(fields.image) : null,
  };
}

// RSS/Atom entry -> schema item (or null).
export function normalizeEntry(entry, source, { feedImage = null, ...ctx } = {}) {
  const rawUrl = pickUrl(entry);
  const title = toPlainText(entry.title);
  const date = pickDate(entry);
  return makeItem(source, {
    title: entry.title,
    url: rawUrl,
    published: date ? new Date(date).toISOString() : null,
    summary: pickSummary(entry),
    label: rawUrl ? detectLabel(entry, rawUrl, title) : null,
    image: pickImage(entry, source, feedImage),
  }, ctx);
}
