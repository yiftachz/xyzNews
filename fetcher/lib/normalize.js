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
  return Object.entries(topicKeywords).map(([topic, words]) => ({
    topic,
    re: new RegExp(`(?<![\\p{L}\\p{N}])(${words.map((w) => escapeRe(String(w).toLowerCase())).join('|')})(?![\\p{L}\\p{N}])`, 'iu'),
  }));
}

// Source topics + keyword topics, plus the parent area of every sub-topic.
// topicTree: { id: { parent } } (from config); optional for flat topic lists.
export function assignTopics(sourceTopics, text, compiledKeywords, topicTree = {}) {
  const topics = new Set(sourceTopics);
  for (const { topic, re } of compiledKeywords) if (re.test(text)) topics.add(topic);
  for (const t of [...topics]) if (topicTree[t]?.parent) topics.add(topicTree[t].parent);
  return [...topics];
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

function pickUrl(entry) {
  const link = typeof entry.link === 'string' ? entry.link : entry.link?.href;
  return link || (entry.guid && /^https?:\/\//.test(entry.guid) ? entry.guid : null) || entry.enclosure?.url || null;
}

// Returns a schema item, or null if the entry is unusable.
export function normalizeEntry(entry, source, { now = Date.now(), compiledKeywords = [], topicTree = {} } = {}) {
  const title = toPlainText(entry.title);
  const rawUrl = pickUrl(entry);
  const canonical = rawUrl && canonicalUrl(rawUrl);
  if (!title || !canonical) return null;
  let published = pickDate(entry) ?? now; // undated items get "first seen" time; kept stable by merging
  if (published > now) published = now; // clamp bad clocks
  const summary = truncate(toPlainText(pickSummary(entry)), 280);
  return {
    id: itemId(canonical),
    title,
    url: String(rawUrl).trim(),
    canonical_url: canonical,
    source_id: source.id,
    source_name: source.name,
    published: new Date(published).toISOString(),
    summary,
    media_type: source.type,
    topics: assignTopics(source.topics, `${title} ${summary}`, compiledKeywords, topicTree),
    credibility_tier: source.tier,
    label: null,
  };
}
