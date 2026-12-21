import { Bm25Index } from "./bm25.js";
import { fromBase64 } from "./vec.js";

const NEEDS_WORK = new Set(["needs-digest", "needs-embed"]);

function digestText(d) {
  if (!d) return "";
  return [d.summary, d.outcome, (d.topics ?? []).join(" "), (d.entities ?? []).join(" "), (d.searchPhrases ?? []).join(" ")]
    .filter(Boolean)
    .join("\n");
}

export function createIndexStore({ embedModel } = {}) {
  const records = new Map();
  const vectors = new Map();
  const bm25 = new Bm25Index();

  function drop(id) {
    bm25.remove(id);
    vectors.delete(id);
  }

  function upsert(record) {
    if (!record?.id) return;
    const id = record.id;
    records.set(id, record);
    drop(id);
    if (record.state === "skipped") return;

    bm25.add(id, {
      title: record.title,
      digest: digestText(record.digest),
      user: record.lexUser,
      assistant: record.lexAssistant,
    });

    if (record.embedModel === embedModel) {
      const entry = {};
      if (record.digestVec) entry.digestVec = fromBase64(record.digestVec);
      if (record.promptVec) entry.promptVec = fromBase64(record.promptVec);
      if (entry.digestVec || entry.promptVec) vectors.set(id, entry);
    }
  }

  function remove(id) {
    drop(id);
    return records.delete(id);
  }

  function hydrate(map) {
    records.clear();
    vectors.clear();
    bm25.docs.clear();
    bm25.df.clear();
    bm25.totalLength = 0;
    for (const rec of map.values()) upsert(rec);
  }

  function rootOf(id) {
    const seen = new Set();
    let cur = id;
    for (;;) {
      seen.add(cur);
      const parent = records.get(cur)?.parentID;
      if (!parent || !records.has(parent) || seen.has(parent)) return cur;
      cur = parent;
    }
  }

  function stats() {
    let skipped = 0;
    let digested = 0;
    let needsWork = 0;
    for (const rec of records.values()) {
      if (rec.state === "skipped") skipped++;
      else {
        if (rec.digest) digested++;
        if (NEEDS_WORK.has(rec.state)) needsWork++;
      }
    }
    return {
      total: records.size,
      indexed: records.size - skipped,
      skipped,
      digested,
      needsWork,
    };
  }

  return {
    records,
    vectors,
    bm25,
    hydrate,
    upsert,
    remove,
    get: (id) => records.get(id),
    has: (id) => records.has(id),
    rootOf,
    stats,
  };
}
