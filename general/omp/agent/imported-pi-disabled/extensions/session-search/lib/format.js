import os from "node:os";

export function relativeAge(ms, now = Date.now()) {
  const t = Number(ms);
  const n = Number(now);
  if (!Number.isFinite(t) || !Number.isFinite(n)) return "";
  const diffSec = Math.max(0, Math.floor((n - t) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  const diffMo = Math.floor(diffDay / 30);
  if (diffMo < 12) return `${diffMo}mo ago`;
  const diffYr = Math.floor(diffDay / 365);
  return `${diffYr}y ago`;
}

export function shortDir(dirPath, home = os.homedir()) {
  if (!dirPath || typeof dirPath !== "string") return "";
  let p = dirPath.trim().replace(/\/+$/, "");
  if (!p) return "/";
  const cleanHome = (home || "").replace(/\/+$/, "");
  if (cleanHome && (p === cleanHome || p.startsWith(cleanHome + "/"))) {
    p = "~" + p.slice(cleanHome.length);
  }
  const parts = p.split("/").filter(Boolean);
  if (parts.length <= 2) {
    if (p.startsWith("/") && !p.startsWith("~/")) {
      return "/" + parts.join("/");
    }
    return parts.join("/");
  }
  return parts.slice(-2).join("/");
}

export function truncate(s, n) {
  if (s === null || s === undefined) return "";
  const str = String(s);
  const max = Number(n);
  if (!Number.isFinite(max) || max <= 0) return "";
  if (str.length <= max) return str;
  if (max === 1) return "…";
  return str.slice(0, max - 1) + "…";
}
