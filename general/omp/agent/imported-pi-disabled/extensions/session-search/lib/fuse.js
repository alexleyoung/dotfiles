const SIXTY_DAYS_MS = 60 * 24 * 60 * 60 * 1000;

export function rrf(lists, k = 60) {
  if (!Array.isArray(lists) || lists.length === 0) return [];
  const rrfK = Number(k) > 0 ? Number(k) : 60;
  const byId = new Map();

  for (const list of lists) {
    if (!list || !Array.isArray(list.items)) continue;
    const name = String(list.name ?? "default");
    const weight = list.weight !== undefined ? Number(list.weight) : 1;
    if (!(weight > 0)) continue;

    for (let i = 0; i < list.items.length; i++) {
      const item = list.items[i];
      if (!item || !item.id) continue;
      const rank = i + 1;
      const contrib = weight * (1 / (rrfK + rank));
      let entry = byId.get(item.id);
      if (!entry) {
        entry = { id: item.id, score: 0, sources: [] };
        byId.set(item.id, entry);
      }
      entry.score += contrib;
      if (!entry.sources.includes(name)) {
        entry.sources.push(name);
      }
    }
  }

  const out = [...byId.values()];
  out.sort((a, b) => b.score - a.score);
  return out;
}

export function recencyBoost(updatedMs, nowMs = Date.now()) {
  const updated = Number(updatedMs);
  const now = Number(nowMs);
  if (!Number.isFinite(updated) || !Number.isFinite(now) || updated <= 0) {
    return 1.0;
  }
  const ageMs = Math.max(0, now - updated);
  const decay = Math.pow(0.5, ageMs / SIXTY_DAYS_MS);
  return 1.0 + 0.1 * decay;
}
