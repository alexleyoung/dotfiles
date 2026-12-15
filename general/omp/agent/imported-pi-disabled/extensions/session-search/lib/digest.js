const VALID_KINDS = new Set([
  "implementation",
  "investigation",
  "planning",
  "review",
  "ops",
  "chat",
]);

export function digestPrompt(doc = {}) {
  const system =
    "You summarize developer coding sessions into strict JSON for semantic search indexing. " +
    "Output ONLY a valid JSON object matching the schema. Do not wrap in markdown code fences and do not include explanations.";

  const metaLines = [
    `Title: ${doc.title || "(untitled)"}`,
    `Directory: ${doc.directory || "(unknown)"}`,
    `Agent: ${doc.agent || "(unknown)"}`,
  ];
  if (Array.isArray(doc.tickets) && doc.tickets.length) {
    metaLines.push(`Tickets: ${doc.tickets.join(", ")}`);
  }
  if (Array.isArray(doc.repos) && doc.repos.length) {
    metaLines.push(`Repos: ${doc.repos.join(", ")}`);
  }
  if (Array.isArray(doc.prUrls) && doc.prUrls.length) {
    metaLines.push(`PRs: ${doc.prUrls.join(", ")}`);
  }
  if (Array.isArray(doc.files) && doc.files.length) {
    metaLines.push(`Files: ${doc.files.slice(0, 25).join(", ")}`);
  }

  const user = [
    "Return STRICT JSON with this exact structure:",
    "{",
    '  "summary": "2-3 sentences: what was asked and what was done or decided",',
    '  "outcome": "one short sentence describing the final state or result",',
    '  "kind": "implementation" | "investigation" | "planning" | "review" | "ops" | "chat",',
    '  "topics": ["up to 8 concise technical topics"],',
    '  "entities": ["up to 12 specific entities: tickets, repos, services, tools, error strings, files"],',
    '  "searchPhrases": ["5 to 8 natural-language phrases the user might type months later to find this session, deliberately paraphrasing and NOT copying the title"]',
    "}",
    "",
    "Session metadata:",
    metaLines.join("\n"),
    "",
    "User messages:",
    doc.userText || "(none)",
    "",
    "Assistant responses:",
    doc.assistantText || "(none)",
  ].join("\n");

  return { system, user };
}

function stripThinkAndFences(raw) {
  let s = String(raw ?? "");
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, "");
  s = s.replace(/<think>[\s\S]*$/gi, "");
  s = s.trim();

  const fenceMatch = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    s = fenceMatch[1].trim();
  } else if (s.startsWith("```")) {
    s = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  }

  const firstBrace = s.indexOf("{");
  if (firstBrace !== -1) {
    s = s.slice(firstBrace);
  }
  return s.trim();
}

function removeTrailingCommas(jsonText) {
  return jsonText.replace(/,\s*([}\]])/g, "$1");
}

function repairTruncatedJson(partial) {
  let s = partial.trim();
  if (!s.startsWith("{")) return null;

  const lastBrace = s.lastIndexOf("}");
  if (lastBrace !== -1) {
    const candidate = removeTrailingCommas(s.slice(0, lastBrace + 1));
    try {
      return JSON.parse(candidate);
    } catch {}
  }

  // Balance unclosed quotes, brackets, and braces for truncated output
  let inString = false;
  let escaped = false;
  const stack = [];

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      if (inString) escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "{" || ch === "[") {
      stack.push(ch === "{" ? "}" : "]");
    } else if (ch === "}" || ch === "]") {
      if (stack.length && stack[stack.length - 1] === ch) {
        stack.pop();
      }
    }
  }

  let repaired = s;
  if (escaped) repaired = repaired.slice(0, -1);
  if (inString) repaired += '"';
  repaired = repaired.replace(/[,:\s]+$/, "");
  if (stack[stack.length - 1] === "}") {
    repaired = repaired.replace(/,\s*"[^"]*"\s*$/, "");
    repaired = repaired.replace(/\{\s*"[^"]*"\s*$/, "{");
  }

  while (stack.length) {
    repaired += stack.pop();
  }
  repaired = removeTrailingCommas(repaired);

  try {
    return JSON.parse(repaired);
  } catch {
    return null;
  }
}

function cleanStringArray(val, maxLen) {
  if (!Array.isArray(val)) return [];
  const out = [];
  const seen = new Set();
  for (const item of val) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= maxLen) break;
  }
  return out;
}

export function parseDigest(rawText) {
  if (!rawText || typeof rawText !== "string") return null;
  const cleaned = stripThinkAndFences(rawText);
  if (!cleaned) return null;

  let obj = null;
  try {
    obj = JSON.parse(cleaned);
  } catch {
    try {
      obj = JSON.parse(removeTrailingCommas(cleaned));
    } catch {
      obj = repairTruncatedJson(cleaned);
    }
  }

  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return null;
  }

  const summary = typeof obj.summary === "string" ? obj.summary.trim() : "";
  const outcome = typeof obj.outcome === "string" ? obj.outcome.trim() : "";
  if (!summary && !outcome) return null;

  const rawKind = typeof obj.kind === "string" ? obj.kind.trim().toLowerCase() : "";
  const kind = VALID_KINDS.has(rawKind) ? rawKind : "chat";

  const topics = cleanStringArray(obj.topics, 8);
  const entities = cleanStringArray(obj.entities, 12);
  const searchPhrases = cleanStringArray(obj.searchPhrases, 8);

  return {
    summary,
    outcome,
    kind,
    topics,
    entities,
    searchPhrases,
  };
}
