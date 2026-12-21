import { tokenize } from "./tokenize.js";
import { rrf, recencyBoost } from "./fuse.js";
import { topK } from "./vec.js";

export const WEIGHTS = Object.freeze({ digest: 1.0, prompt: 0.7, bm25: 1.0, ticket: 2.0, title: 1.5 });

const LIST_SIZE = 100;
const RERANK_TOP = 20;
const EMBED_TIMEOUT_MS = 3000;
const CACHE_SIZE = 64;
const DAY_MS = 86_400_000;
const TICKET_RE = /\b[A-Za-z][A-Za-z0-9]+-\d+\b/g;
const SESSION_ID_RE = /^ses_[A-Za-z0-9_-]+$/;

function withTimeout(fn, ms, label) {
  const ac = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} timeout after ${ms}ms`);
      err.code = "TIMEOUT";
      ac.abort(err);
      reject(err);
    }, ms);
  });
  const work = Promise.resolve().then(() => fn(ac.signal));
  work.catch(() => {});
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

function normDir(dir) {
  if (typeof dir !== "string") return "";
  const d = dir.trim().replace(/\/+$/, "");
  return d;
}

function firstSentence(text, max = 240) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const m = s.match(/^.*?[.!?](?=\s|$)/);
  const out = m ? m[0] : s;
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

export function createSearcher({ index, opts = {}, embedQuery, rerank, now = Date.now, status } = {}) {
  const cache = new Map();

  async function queryVector(query) {
    const key = query.toLowerCase();
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    const vec = await withTimeout((signal) => embedQuery(query, { signal }), EMBED_TIMEOUT_MS, "embed");
    if (!vec || !vec.length) throw new Error("empty query embedding");
    cache.set(key, vec);
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
    return vec;
  }

  function indexInfo() {
    try {
      if (status) {
        const s = status();
        return { indexed: s.indexed ?? 0, total: s.total ?? 0, building: Boolean(s.building) };
      }
      const s = index.stats();
      return { indexed: s.indexed, total: s.total, building: false };
    } catch {
      return { indexed: 0, total: 0, building: false };
    }
  }

  function toItem(id, score, sources, matchedId, why) {
    const rec = index.get(id);
    const d = rec.digest;
    const item = {
      sessionID: id,
      rootID: index.rootOf(id),
      title: rec.title ?? "",
      agent: rec.agent ?? "",
      directory: rec.directory ?? "",
      created: rec.created ?? 0,
      updated: rec.updated ?? 0,
      score: Math.round(score * 10000) / 10000,
      why: why || firstSentence(d?.summary) || rec.lastSnippet || "",
      summary: d?.summary ?? "",
      outcome: d?.outcome ?? "",
      tickets: Array.isArray(rec.tickets) ? rec.tickets : [],
      isChild: Boolean(rec.parentID) && index.rootOf(id) !== id,
      sources,
    };
    if (matchedId && matchedId !== id) {
      item.matchedSessionID = matchedId;
      item.matchedTitle = index.get(matchedId)?.title ?? "";
    }
    return item;
  }

  async function search(input = {}) {
    const t0 = performance.now();
    const query = String(input.query ?? "").trim();
    const limit = Math.min(50, Math.max(1, Math.floor(Number(input.limit)) || 15));
    const includeChildren = input.includeChildren !== false;
    const wantRerank = input.rerank === true;
    const directory = normDir(input.directory);
    const sinceDays = Number(input.sinceDays);
    const sinceMs = Number.isFinite(sinceDays) && sinceDays > 0 ? now() - sinceDays * DAY_MS : 0;
    const degraded = [];
    const out = (results, reranked = false) => ({
      results,
      tookMs: Math.round(performance.now() - t0),
      reranked,
      degraded,
      index: indexInfo(),
    });

    if (!query) return out([]);

    if (SESSION_ID_RE.test(query)) {
      const rec = index.get(query);
      if (rec && rec.state !== "skipped") return out([toItem(query, 1, ["id"], null, "")]);
    }

    const allowed = (rec) => {
      if (!rec || rec.state === "skipped") return false;
      if (directory && rec.directory !== directory && !String(rec.directory ?? "").startsWith(`${directory}/`)) return false;
      if (sinceMs && !(rec.updated >= sinceMs)) return false;
      if (!includeChildren && index.rootOf(rec.id) !== rec.id) return false;
      return true;
    };
    const keep = (list) => list.filter((x) => allowed(index.get(x.id)));
    const restricted = Boolean(directory || sinceMs || !includeChildren);

    const lists = [];
    const exact = new Set();

    const bm = index.bm25.search(query, restricted ? Math.max(LIST_SIZE, index.bm25.size) : LIST_SIZE);
    lists.push({ name: "bm25", weight: WEIGHTS.bm25, items: keep(bm).slice(0, LIST_SIZE) });

    if (index.vectors.size === 0) {
      degraded.push("no-vectors");
    } else {
      let qvec = null;
      try {
        qvec = await queryVector(query);
      } catch {
        degraded.push("embeddings-unavailable");
      }
      if (qvec) {
        for (const [name, field] of [["digest", "digestVec"], ["prompt", "promptVec"]]) {
          const items = [];
          for (const [id, v] of index.vectors) {
            if (v[field] && allowed(index.get(id))) items.push({ id, quantized: v[field] });
          }
          const top = topK(qvec, items, LIST_SIZE).filter((x) => x.score > 0);
          lists.push({ name, weight: WEIGHTS[name], items: top });
        }
      }
    }

    const keys = [...new Set((query.match(TICKET_RE) ?? []).map((k) => k.toUpperCase()))];
    const qLower = query.toLowerCase();
    const qTokens = [...new Set(tokenize(query))];
    const tickets = [];
    const titles = [];
    for (const rec of index.records.values()) {
      if (!allowed(rec)) continue;
      const title = String(rec.title ?? "").toLowerCase();
      if (keys.length) {
        const hits = keys.filter((k) => (rec.tickets ?? []).includes(k) || title.includes(k.toLowerCase())).length;
        if (hits) tickets.push({ id: rec.id, score: hits, updated: rec.updated });
      }
      if (!title) continue;
      if (qLower.length >= 4 && title.includes(qLower)) {
        titles.push({ id: rec.id, score: 2, updated: rec.updated });
        exact.add(rec.id);
      } else if (qTokens.length) {
        const tt = new Set(tokenize(title));
        if (qTokens.every((t) => tt.has(t))) titles.push({ id: rec.id, score: 1, updated: rec.updated });
      }
    }
    const byScore = (a, b) => b.score - a.score || (b.updated ?? 0) - (a.updated ?? 0);
    tickets.sort(byScore);
    titles.sort(byScore);
    for (const t of tickets) exact.add(t.id);
    lists.push({ name: "ticket", weight: WEIGHTS.ticket, items: tickets.slice(0, LIST_SIZE) });
    lists.push({ name: "title", weight: WEIGHTS.title, items: titles.slice(0, LIST_SIZE) });

    const t = now();
    const fused = rrf(lists, 60)
      .map((e) => ({ ...e, score: e.score * recencyBoost(index.get(e.id)?.updated, t) }))
      .sort((a, b) => b.score - a.score);

    const families = new Map();
    for (const e of fused) {
      const root = includeChildren ? index.rootOf(e.id) : e.id;
      if (!families.has(root)) families.set(root, { root, best: e });
    }
    const ranked = [...families.values()].map((f) => {
      const rootRec = index.get(f.root);
      const displayed = rootRec && rootRec.state !== "skipped" ? f.root : f.best.id;
      return { displayed, matched: f.best.id, score: f.best.score, sources: f.best.sources, exact: exact.has(f.best.id) };
    });

    let reranked = false;
    let judgments = null;
    const dominated = ranked[0]?.exact && ranked.filter((f) => f.exact).length <= 3;
    if (wantRerank && rerank && ranked.length > 3 && !dominated) {
      const top = ranked.slice(0, RERANK_TOP);
      const candidates = top.map((f, i) => {
        const rec = index.get(f.displayed);
        return {
          n: i + 1,
          title: rec.title ?? "",
          directory: rec.directory ?? "",
          updated: rec.updated ?? 0,
          summary: rec.digest?.summary ?? rec.lastSnippet ?? "",
        };
      });
      try {
        const res = await withTimeout((signal) => rerank(query, candidates, { signal }), opts.rerankTimeoutMs ?? 6000, "rerank");
        if (res instanceof Map) {
          judgments = new Map();
          top.forEach((f, i) => {
            const j = res.get(i + 1);
            judgments.set(f, j ?? { relevance: 0, why: "" });
          });
          reranked = true;
          if (![...judgments.values()].some((j) => j.relevance > 0)) degraded.push("no-confident-match");
        } else {
          degraded.push("rerank-failed");
        }
      } catch (err) {
        degraded.push(err?.code === "TIMEOUT" ? "rerank-timeout" : "rerank-failed");
      }
    }
    if (judgments) {
      const rel = (f) => judgments.get(f)?.relevance ?? 0;
      ranked.sort((a, b) => rel(b) - rel(a) || b.score - a.score);
    }

    const results = ranked.slice(0, limit).map((f) => toItem(f.displayed, f.score, f.sources, f.matched, judgments?.get(f)?.why));
    return out(results, reranked);
  }

  return { search };
}
