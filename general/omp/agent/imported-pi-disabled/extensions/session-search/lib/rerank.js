import { relativeAge, shortDir, truncate } from "./format.js";
import { stripThink } from "./llm.js";

export function rerankPrompt(query, candidates, now = Date.now()) {
  const system =
    "You rerank search results over a developer's past coding sessions. " +
    "In this task relevance means the session likely contains the work/discussion the user is trying to recall; " +
    "judge by meaning, not by word overlap. " +
    "Output ONLY a strict JSON array, no markdown fences and no explanations.";

  const lines = candidates.map((c) => {
    const meta = [shortDir(c.directory), c.age ?? (c.updated ? relativeAge(c.updated, now) : "")].filter(Boolean).join(", ");
    return `[${c.n}] ${c.title || "(untitled)"}${meta ? ` (${meta})` : ""}\n    ${truncate(String(c.summary ?? "").replace(/\s+/g, " ").trim(), 350)}`;
  });

  const user = [
    `Query: ${query}`,
    "",
    "Candidate sessions:",
    lines.join("\n"),
    "",
    "Return STRICT JSON for the candidates that are genuinely relevant, best first:",
    '[{"n":1,"relevance":0,"why":"<=15 words"}]',
    "relevance: 3 = almost certainly the session being recalled, 2 = likely, 1 = loosely related, 0 = not relevant (omit these).",
    "n is the candidate number. Return [] if nothing is relevant.",
  ].join("\n");

  return { system, user };
}

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    try {
      return JSON.parse(text.replace(/,\s*([}\]])/g, "$1"));
    } catch {
      return undefined;
    }
  }
}

export function parseRerank(raw, maxN) {
  let s = stripThink(String(raw ?? ""));
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1];
  else s = s.replace(/^```(?:json)?\s*/i, "");

  let items;
  const start = s.indexOf("[");
  const end = s.lastIndexOf("]");
  if (start !== -1 && end > start) {
    const parsed = tryParse(s.slice(start, end + 1));
    if (Array.isArray(parsed)) items = parsed;
  }
  if (!items) {
    const braceStart = s.indexOf("{");
    const braceEnd = s.lastIndexOf("}");
    if (braceStart !== -1 && braceEnd > braceStart) {
      const parsed = tryParse(s.slice(braceStart, braceEnd + 1));
      if (parsed && Array.isArray(parsed.results)) items = parsed.results;
    }
  }
  if (!items) {
    if (start === -1) return null;
    const objs = s.slice(start).match(/\{[^{}]*\}/g) ?? [];
    items = objs.map(tryParse).filter(Boolean);
    if (items.length === 0) return /^\s*\[\s*\]/.test(s.slice(start)) ? new Map() : null;
  }

  const out = new Map();
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const n = Number(it.n);
    const rel = Number(it.relevance);
    if (!Number.isInteger(n) || n < 1 || n > maxN || out.has(n) || !Number.isFinite(rel)) continue;
    out.set(n, {
      relevance: Math.min(3, Math.max(0, Math.round(rel))),
      why: typeof it.why === "string" ? truncate(it.why.replace(/\s+/g, " ").trim(), 160) : "",
    });
  }
  return out;
}

export async function rerankWith(fallbackChat, models, { query, candidates, signal, timeoutMs, now }) {
  const { system, user } = rerankPrompt(query, candidates, now);
  const raw = await fallbackChat(models, { system, user, maxTokens: 1500, signal, timeoutMs });
  return parseRerank(raw, candidates.length);
}
