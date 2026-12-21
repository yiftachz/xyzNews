// Credibility gate: a hard filter, never a ranking factor.
// Tier 1 = highly reliable ... 4 = unreliable. Anything with a tier number above maxTier is dropped.

export function passesGate(tier, maxTier) {
  return Number.isInteger(tier) && tier >= 1 && tier <= maxTier;
}

export function gateSources(sources, maxTier) {
  const allowed = [];
  const blocked = [];
  for (const s of sources) (passesGate(s.tier, maxTier) ? allowed : blocked).push(s);
  return { allowed, blocked };
}

// Re-checks items (including ones kept from previous runs) against the current sources list,
// so tightening max_tier or removing a source takes effect immediately.
export function gateItems(items, sourcesById, maxTier) {
  return items.filter((it) => {
    const src = sourcesById.get(it.source_id);
    return src && passesGate(src.tier, maxTier);
  });
}
