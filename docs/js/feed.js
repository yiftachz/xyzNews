// Pure feed helpers (no DOM), usable from Node tests.

export function filterItems(items, prefs) {
  const types = new Set(prefs.mediaTypes);
  const topics = new Set(prefs.topics);
  return items.filter((it) => types.has(it.media_type) && it.topics.some((t) => topics.has(t)));
}

export function sortNewest(items) {
  return [...items].sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
}

export function timeAgo(iso, now = Date.now()) {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}

// Only ever link to http(s) URLs.
export function safeUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

const MEDIA_LABELS = { article: 'Articles', paper: 'Papers', video: 'Videos', podcast: 'Podcasts', social: 'Social' };
export function mediaLabel(type) {
  return MEDIA_LABELS[type] || type.charAt(0).toUpperCase() + type.slice(1);
}
