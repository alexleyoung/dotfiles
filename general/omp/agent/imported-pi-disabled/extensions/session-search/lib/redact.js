const PEM_BLOCK_RE = /-----BEGIN [A-Z0-9 _-]+PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 _-]+PRIVATE KEY-----/g;
const BEARER_RE = /\b(Authorization\s*:\s*Bearer\s+|Bearer\s+)([A-Za-z0-9._~+/=-]{12,})/gi;
const BASIC_AUTH_RE = /\b(Authorization\s*:\s*Basic\s+)([A-Za-z0-9+/=]{12,})/gi;
const URL_CRED_RE = /\b(https?:\/\/[^/\s:@]+:)([^/\s@]{4,})(@)/gi;
const SK_TOKEN_RE = /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g;
const GH_TOKEN_RE = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g;
const AWS_KEY_RE = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;
const SLACK_TOKEN_RE = /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]{10,})?\b/g;

// Matches assignments like password="...", token=..., api_key: "...", etc.
const KV_SECRET_RE =
  /\b([A-Za-z0-9_]*(?:password|passwd|secret|token|api_?key|access_?key|client_?secret|private_?key|auth_?key)[A-Za-z0-9_]*)\s*([=:])\s*(?:(["'])([^"'\n]{4,})\3|([^\s"',;)}\]]{6,}))/gi;

// Long (>=32) hex/base64-ish strings next to key-ish context words without redacting bare 40-hex git SHAs.
const CONTEXT_LONG_SECRET_RE =
  /\b(key|secret|token|password|passwd|credential|credentials|auth|apikey|x-api-key|x-goog-api-key)\b([^\n]{0,24}?)([A-Za-z0-9+/=_-]{32,})/gi;

const SAFE_VALUE_WORDS = new Set([
  "true",
  "false",
  "null",
  "undefined",
  "none",
  "[redacted]",
  "redacted",
]);

function looksLikePathOrCode(val) {
  if (!val) return true;
  if (SAFE_VALUE_WORDS.has(val.toLowerCase())) return true;
  if (val.startsWith("/") || val.startsWith("./") || val.startsWith("../") || val.startsWith("~/")) return true;
  if (val.includes("://")) return true;
  if (/^[A-Za-z_$][A-Za-z0-9_$.]*\([^)]*\)$/.test(val)) return true;
  if (/^(?:process\.env|os\.Getenv|env\[|config\.)/.test(val)) return true;
  return false;
}

export function redact(text) {
  if (typeof text !== "string" || text.length === 0) return "";

  let out = text;
  out = out.replace(PEM_BLOCK_RE, "[REDACTED]");
  out = out.replace(BEARER_RE, "$1[REDACTED]");
  out = out.replace(BASIC_AUTH_RE, "$1[REDACTED]");
  out = out.replace(URL_CRED_RE, "$1[REDACTED]$3");
  out = out.replace(SK_TOKEN_RE, "[REDACTED]");
  out = out.replace(GH_TOKEN_RE, "[REDACTED]");
  out = out.replace(AWS_KEY_RE, "[REDACTED]");
  out = out.replace(SLACK_TOKEN_RE, "[REDACTED]");
  out = out.replace(JWT_RE, "[REDACTED]");

  out = out.replace(KV_SECRET_RE, (match, key, sep, quote, quotedVal, bareVal) => {
    const val = quotedVal !== undefined ? quotedVal : bareVal;
    if (looksLikePathOrCode(val)) return match;
    if (quote) return `${key}${sep}${quote}[REDACTED]${quote}`;
    return `${key}${sep}[REDACTED]`;
  });

  out = out.replace(CONTEXT_LONG_SECRET_RE, (match, word, mid, candidate) => {
    if (looksLikePathOrCode(candidate)) return match;
    // Skip ordinary identifiers without digits or mixed entropy
    if (/^[a-z_]+$/i.test(candidate) && (candidate.includes("_") || !/\d/.test(candidate))) {
      return match;
    }
    return `${word}${mid}[REDACTED]`;
  });

  return out;
}
