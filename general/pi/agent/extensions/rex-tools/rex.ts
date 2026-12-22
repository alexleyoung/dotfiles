import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_TIMEOUT_MS = 20000;

export class RexError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = "RexError";
    this.kind = kind;
  }
}

const DETAIL_LIMIT = 300;

const clip = (value) => {
  const text = String(value ?? "").trim();
  return text.length > DETAIL_LIMIT ? `${text.slice(0, DETAIL_LIMIT)}…` : text;
};

export function defaultRexPath(env = process.env, home = os.homedir()) {
  if (env.REX_PATH) return env.REX_PATH;
  const candidates = [
    env.REX_BIN_DIR ? path.join(env.REX_BIN_DIR, "rex") : undefined,
    path.join(home, "Library", "Application Support", "com.superlogical.rex", "RexServer", "Versions", "Current", "Rex Server.app", "Contents", "MacOS", "rex"),
  ].filter(Boolean);
  return candidates.find((candidate) => path.isAbsolute(candidate) && fs.existsSync(candidate)) ?? "rex";
}

const commandLabel = (args) => `rex ${args[0] === "window" || args[0] === "session" ? args.slice(0, 2).join(" ") : args[0]}`;

export function createRex({ path = defaultRexPath(), timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  function run(args, { json = false, signal } = {}) {
    const label = commandLabel(args);
    return new Promise((resolve, reject) => {
      execFile(path, ["--color=never", ...args], { timeout: timeoutMs, signal, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) {
          if (error.name === "AbortError" || error.code === "ABORT_ERR") return reject(error);
          if (error.code === "ENOENT") {
            return reject(new RexError("unavailable", `cannot run ${path}: ${error.message}. Is Rex installed and on PATH? (set REX_PATH or the plugin's rexPath option)`));
          }
          if (error.killed) return reject(new RexError("timeout", `${label} timed out after ${timeoutMs}ms`));
          return reject(new RexError("failed", `${label} failed (exit ${error.code ?? error.signal}): ${clip(stderr) || clip(stdout) || "no output"}`));
        }
        if (!json) return resolve(stdout);
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new RexError("bad_output", `${label} printed invalid JSON: ${clip(stdout)}`));
        }
      });
    });
  }

  return {
    path,
    run,
    json: (args, options) => run(args, { ...options, json: true }),
  };
}
