import os from "node:os";
import path from "node:path";

export const DEFAULTS = Object.freeze({
  enabled: true,
  baseUrl: "https://api.openai.com/v1",
  digestModels: Object.freeze(["gpt-4o-mini"]),
  embedModel: "text-embedding-3-small",
  rerankModels: Object.freeze(["gpt-4o-mini"]),
  digestChildren: false,
  excludeDirectories: Object.freeze([]),
  concurrency: 3,
  startDelayMs: 10000,
  sweepIntervalMs: 90000,
  quiesceMs: 60000,
  rerankTimeoutMs: 6000,
  toolAgents: Object.freeze(["planner", "build"]),
  dataDir: "~/.local/share/pi/session-search",
});

const str = (v, d) => (typeof v === "string" && v.trim() ? v.trim() : d);
const bool = (v, d) => (typeof v === "boolean" ? v : d);
const num = (v, d, min, max = Infinity) =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : d;
const strList = (v, d) => {
  if (!Array.isArray(v)) return [...d];
  const out = [...new Set(v.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()))];
  return out.length ? out : [...d];
};

export function expandHome(p) {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function parseOptions(raw) {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const excludeRaw = Array.isArray(o.excludeDirectories)
    ? o.excludeDirectories.filter((x) => typeof x === "string" && x.trim())
    : [];
  return {
    enabled: bool(o.enabled, DEFAULTS.enabled),
    baseUrl: str(o.baseUrl, DEFAULTS.baseUrl),
    digestModels: strList(o.digestModels, DEFAULTS.digestModels),
    embedModel: str(o.embedModel, DEFAULTS.embedModel),
    rerankModels: strList(o.rerankModels, DEFAULTS.rerankModels),
    digestChildren: bool(o.digestChildren, DEFAULTS.digestChildren),
    excludeDirectories: [
      ...new Set(excludeRaw.map((x) => expandHome(x.trim()).replace(/\/+$/, "")).filter(Boolean)),
    ],
    concurrency: Math.floor(num(o.concurrency, DEFAULTS.concurrency, 1, 16)),
    startDelayMs: num(o.startDelayMs, DEFAULTS.startDelayMs, 0),
    sweepIntervalMs: num(o.sweepIntervalMs, DEFAULTS.sweepIntervalMs, 1000),
    quiesceMs: num(o.quiesceMs, DEFAULTS.quiesceMs, 0),
    rerankTimeoutMs: num(o.rerankTimeoutMs, DEFAULTS.rerankTimeoutMs, 500),
    toolAgents: strList(o.toolAgents, DEFAULTS.toolAgents),
    dataDir: path.resolve(expandHome(str(o.dataDir, DEFAULTS.dataDir))),
  };
}

export function isExcluded(directory, prefixes) {
  if (!directory || !prefixes?.length) return false;
  return prefixes.some((p) => directory === p || directory.startsWith(p + "/"));
}
