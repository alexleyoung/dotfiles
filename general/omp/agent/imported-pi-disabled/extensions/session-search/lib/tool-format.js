import { relativeAge, shortDir, truncate } from "./format.js";

export const TOOL_NAME = "session_search";

export const TOOL_DESCRIPTION =
  "Search the user's earlier pi sessions (all projects) by meaning, title, ticket key, or topic, to FIND sessions about something " +
  "the user or you worked on before (e.g. 'the session where we debugged the memory leak', 'PROJ-12345'). " +
  "Results are read-only pointers (session id, title, age, directory, one-line why); no transcript text is returned. " +
  "Use short natural-language queries; set rerank=true for vague queries. " +
  "To resume a session the user runs `pi --session <id>`, or picks it from /sessions.";

export const TOOL_INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["query"],
  properties: {
    query: { type: "string", description: "What to look for: a topic, a paraphrase of the work, a ticket key, or part of a title" },
    limit: { type: "integer", minimum: 1, maximum: 10, description: "Max results (default 5)" },
    directory: { type: "string", description: "Only sessions in this directory or below (absolute path)" },
    rerank: { type: "boolean", description: "Use an LLM to rerank the top candidates (slower, better for vague queries). Default false" },
  },
};

export const FOOTER =
  "These are pointers only. To resume a session the user runs `pi --session <id>`, or picks it from /sessions.";

export function checkAgent(agent, allowed) {
  const name = agent ?? "(unknown)";
  if (Array.isArray(allowed) && allowed.includes(name)) return;
  throw new Error(
    `session_search: agent '${name}' is not allowed to use this tool (allowed: ${(allowed ?? []).join(", ")}). ` +
      `Widen via the session-search plugin's "toolAgents" option if intended.`,
  );
}

export function normalizeToolInput(input) {
  const query = String(input?.query ?? "").trim();
  if (!query) throw new Error("session_search: query is required");
  const limit = Math.min(10, Math.max(1, Math.floor(Number(input?.limit)) || 5));
  const directory = typeof input?.directory === "string" && input.directory.trim() ? input.directory.trim() : undefined;
  return { query, limit, directory, rerank: input?.rerank === true };
}

export function note(response) {
  const parts = [];
  const d = response.degraded ?? [];
  if (d.includes("embeddings-unavailable") || d.includes("no-vectors")) parts.push("semantic search unavailable, lexical results only");
  if (d.includes("rerank-failed") || d.includes("rerank-timeout")) parts.push("rerank unavailable, showing fused order");
  if (d.includes("no-confident-match")) parts.push("reranker found no confident match");
  if (d.includes("search-error")) parts.push("search failed");
  if (response.index?.building) parts.push(`index still building (${response.index.indexed}/${response.index.total} sessions)`);
  return parts.length ? `(note: ${parts.join("; ")})` : "";
}

export function formatToolResults(response, { now = Date.now(), home } = {}) {
  const lines = [];
  const results = response?.results ?? [];
  if (results.length === 0) {
    lines.push("No matching sessions found.");
  }
  results.forEach((r, i) => {
    const agent = r.agent || "?";
    const dir = home === undefined ? shortDir(r.directory) : shortDir(r.directory, home);
    lines.push(`${i + 1}. ${truncate(r.title || "(untitled)", 120)} — ${relativeAge(r.updated, now)}, ${dir}, agent ${agent}`);
    const matched = r.matchedSessionID ? ` · matched in subagent: ${truncate(r.matchedTitle || r.matchedSessionID, 80)}` : "";
    lines.push(`   id: ${r.sessionID}${matched}`);
    const why = truncate(String(r.why || r.summary || "").replace(/\s+/g, " ").trim(), 240);
    if (why) lines.push(`   ${why}`);
    if (r.tickets?.length) lines.push(`   tickets: ${r.tickets.slice(0, 6).join(", ")}`);
  });
  const n = note(response ?? {});
  if (n) lines.push(n);
  lines.push(FOOTER);
  return lines.join("\n");
}
