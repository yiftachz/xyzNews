// Dedupe by canonical URL and by near-identical titles.

const STOPWORDS = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'at', 'by', 'with', 'as', 'from', 'after', 'over']);

export function titleTokens(title) {
  return new Set(
    title.toLowerCase()
      .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/['’]s\b/g, '')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w && !STOPWORDS.has(w)),
  );
}

export function jaccard(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

// Near-identical: same tokens, or very high overlap on titles long enough to be meaningful.
export function similarTitles(a, b, threshold = 0.85) {
  const minSize = Math.min(a.size, b.size);
  if (minSize === 0) return false;
  const sim = jaccard(a, b);
  if (sim === 1) return true;
  return minSize >= 4 && sim >= threshold;
}

// Items earlier in the list win ties, so pass existing items first to keep them stable.
// Between duplicates, the more reliable source (lower tier number) wins.
export function dedupe(items, { titleThreshold = 0.85 } = {}) {
  const kept = [];
  const byUrl = new Map();
  for (const item of items) {
    const key = item.canonical_url || item.url;
    const tokens = titleTokens(item.title);
    let dupIndex = byUrl.get(key);
    if (dupIndex === undefined) {
      dupIndex = kept.findIndex((k) => similarTitles(k.tokens, tokens, titleThreshold));
      if (dupIndex === -1) dupIndex = undefined;
    }
    if (dupIndex === undefined) {
      byUrl.set(key, kept.length);
      kept.push({ item, tokens });
    } else {
      // Same story from two places: keep the more reliable copy, but keep both copies' topics
      // (e.g. BBC World + BBC Europe => tagged world AND europe).
      const prev = kept[dupIndex].item;
      const winner = item.credibility_tier < prev.credibility_tier ? item : prev;
      const other = winner === item ? prev : item;
      const topics = [...new Set([...prev.topics, ...item.topics])];
      // Fill fields the kept copy lacks (e.g. older stored items get images/labels from a fresh copy).
      const merged = { ...winner, topics, image: winner.image || other.image || null, label: winner.label || other.label || null };
      kept[dupIndex] = { item: merged, tokens: winner === item ? tokens : kept[dupIndex].tokens };
      byUrl.set(key, dupIndex);
    }
  }
  return kept.map((k) => k.item);
}
