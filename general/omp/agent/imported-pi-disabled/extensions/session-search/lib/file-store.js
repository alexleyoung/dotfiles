import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const SAFE_ID_RE = /^[A-Za-z0-9_-]+$/;
const TMP_MARK = ".tmp-";

export function fileNameFor(id) {
  const s = String(id ?? "");
  if (!s) return null;
  return SAFE_ID_RE.test(s) ? `${s}.json` : `b64.${Buffer.from(s).toString("base64url")}.json`;
}

export function emptyRecord(id) {
  return {
    v: 1,
    id,
    parentID: null,
    projectID: "",
    title: "",
    directory: "",
    agent: "",
    created: 0,
    updated: 0,
    fingerprint: "",
    tier: "embed",
    state: "needs-digest",
    digest: null,
    digestedAt: null,
    digestModel: null,
    digestFingerprint: null,
    tickets: [],
    prUrls: [],
    repos: [],
    files: [],
    lexUser: "",
    lexAssistant: "",
    lastSnippet: "",
    digestVec: null,
    promptVec: null,
    embedModel: null,
    indexedAt: 0,
    attempts: 0,
    retryAfter: 0,
  };
}

export function createFileStore({ dir, embedModel, revDebounceMs = 2000, now = Date.now } = {}) {
  const recordsDir = path.join(dir, "records");
  const metaPath = path.join(dir, "meta.json");
  const chains = new Map();
  let revTimer = null;
  let revPending = false;
  let revChain = Promise.resolve();
  const loadInfo = { corrupt: 0, tmpCleaned: 0, loaded: 0, markedNeedsEmbed: 0 };

  async function atomicWrite(file, data) {
    const tmp = `${file}${TMP_MARK}${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
    try {
      await fs.writeFile(tmp, data);
      await fs.rename(tmp, file);
    } catch (err) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw err;
    }
  }

  function serialized(id, fn) {
    const prev = chains.get(id) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    chains.set(id, next);
    next.then(
      () => chains.get(id) === next && chains.delete(id),
      () => chains.get(id) === next && chains.delete(id),
    );
    return next;
  }

  async function readMeta() {
    try {
      const m = JSON.parse(await fs.readFile(metaPath, "utf8"));
      return m && typeof m === "object" ? m : null;
    } catch {
      return null;
    }
  }

  async function writeMeta(meta) {
    await fs.mkdir(dir, { recursive: true });
    await atomicWrite(metaPath, JSON.stringify(meta));
  }

  function bumpRev() {
    revPending = true;
    if (revTimer) return;
    revTimer = setTimeout(() => {
      revTimer = null;
      void flush();
    }, revDebounceMs);
    revTimer.unref?.();
  }

  function flush() {
    if (revTimer) {
      clearTimeout(revTimer);
      revTimer = null;
    }
    if (!revPending) return revChain;
    revPending = false;
    revChain = revChain
      .then(async () => {
        const meta = (await readMeta()) ?? { schema: 1, embedModel, createdAt: now(), rev: 0 };
        meta.rev = (Number(meta.rev) || 0) + 1;
        await writeMeta(meta);
      })
      .catch(() => {});
    return revChain;
  }

  async function load() {
    loadInfo.corrupt = 0;
    loadInfo.tmpCleaned = 0;
    loadInfo.markedNeedsEmbed = 0;
    await fs.mkdir(recordsDir, { recursive: true });
    const map = new Map();
    let names = [];
    try {
      names = await fs.readdir(recordsDir);
    } catch {}

    for (const name of names) {
      const file = path.join(recordsDir, name);
      if (name.includes(TMP_MARK)) {
        await fs.rm(file, { force: true }).catch(() => {});
        loadInfo.tmpCleaned++;
        continue;
      }
      if (!name.endsWith(".json")) continue;
      try {
        const rec = JSON.parse(await fs.readFile(file, "utf8"));
        if (!rec || typeof rec !== "object" || rec.v !== 1 || fileNameFor(rec.id) !== name) {
          throw new Error("bad record");
        }
        map.set(rec.id, rec);
      } catch {
        loadInfo.corrupt++;
      }
    }
    loadInfo.loaded = map.size;

    const meta = await readMeta();
    if (meta && meta.embedModel && embedModel && meta.embedModel !== embedModel) {
      for (const [id, rec] of map) {
        if (rec.state !== "ok") continue;
        const next = { ...rec, state: "needs-embed", digestVec: null, promptVec: null, retryAfter: 0 };
        map.set(id, next);
        loadInfo.markedNeedsEmbed++;
        await atomicWrite(path.join(recordsDir, fileNameFor(id)), JSON.stringify(next)).catch(() => {});
      }
    }
    if (!meta || meta.embedModel !== embedModel) {
      await writeMeta({
        schema: 1,
        embedModel,
        createdAt: meta?.createdAt ?? now(),
        rev: (Number(meta?.rev) || 0) + (loadInfo.markedNeedsEmbed ? 1 : 0),
      }).catch(() => {});
    }
    return map;
  }

  async function put(record) {
    const name = fileNameFor(record?.id);
    if (!name) throw new Error("invalid record id");
    await fs.mkdir(recordsDir, { recursive: true });
    await serialized(record.id, () => atomicWrite(path.join(recordsDir, name), JSON.stringify(record)));
    bumpRev();
  }

  async function remove(id) {
    const name = fileNameFor(id);
    if (!name) return;
    await serialized(id, () => fs.rm(path.join(recordsDir, name), { force: true }));
    bumpRev();
  }

  return { load, put, remove, readMeta, writeMeta, flush, loadInfo, dir };
}
