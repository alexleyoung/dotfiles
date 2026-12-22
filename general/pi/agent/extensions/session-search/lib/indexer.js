import { buildDoc, finalAssistantText } from "./docbuilder.js";
import { digestPrompt, parseDigest } from "./digest.js";
import { quantize, toBase64 } from "./vec.js";
import { redact } from "./redact.js";
import { isExcluded } from "./config.js";

const REDIGEST_INTERVAL_MS = 30 * 60 * 1000;
const STALE_BUSY_MS = 10 * 60 * 1000;
const MIN_USER_TEXT = 20;
const BACKOFF_BASE_MS = 60 * 1000;
const BACKOFF_CAP_MS = 60 * 60 * 1000;
const LOG_EVERY = 50;
const BREAKER_THRESHOLD = 8;
const MAX_ABSENCE_CHECKS = 200;
const DIGEST_TIMEOUT_MS = 90_000;
const EMBED_TIMEOUT_MS = 30_000;

const defaultSleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error("Aborted"));
    const t = setTimeout(resolve, ms);
    t.unref?.();
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(signal.reason ?? new Error("Aborted"));
      },
      { once: true },
    );
  });

const unwrap = (r) => (r && !Array.isArray(r) && typeof r === "object" && "data" in r ? r.data : r);

export function isNotFound(err) {
  if (!err) return false;
  if (err.status === 404 || err.statusCode === 404 || err._tag === "NotFound") return true;
  return /not.?found|404/i.test(String(err.message ?? err));
}

function isBusy(time, nowMs) {
  if (!time?.busy) return false;
  if (time.idle && time.idle >= time.busy) return false;
  return nowMs - (time.updated || 0) < STALE_BUSY_MS;
}

function backoffMs(attempts) {
  return Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1));
}

function digestEmbedText(title, d) {
  return [title, d.summary, d.outcome, d.topics.join(", "), d.entities.join(", "), d.searchPhrases.join("; ")]
    .filter(Boolean)
    .join("\n")
    .slice(0, 6000);
}

function splitMessages(raw) {
  const users = [];
  const assistants = [];
  for (const m of Array.isArray(raw) ? raw : []) {
    if (!m || typeof m !== "object") continue;
    if (m.type === "compaction" && typeof m.summary === "string" && m.summary.trim()) {
      users.push({ id: m.id, type: "user", summary: m.summary });
    } else if (m.type === "user") users.push(m);
    else if (m.type === "assistant") assistants.push(m);
  }
  return { users, assistants };
}

export function createIndexer({
  opts,
  store,
  index,
  listSessions,
  getMessages,
  getSession,
  llm,
  now = Date.now,
  log = () => {},
  sleep = defaultSleep,
  codeVersion = "",
}) {
  const ac = new AbortController();
  const forced = new Map();
  const failures = new Map();
  const stats = {
    sweeps: 0,
    digestCalls: 0,
    digestMs: 0,
    digestModels: {},
    embedCalls: 0,
    tokensIn: 0,
    tokensOut: 0,
    itemErrors: 0,
    removed: 0,
  };
  let sweepPromise = null;
  let hydratePromise = null;
  let started = false;
  let stopped = false;
  let rerun = false;
  let sweeping = false;
  let queue = [];
  let running = 0;
  let lastError = null;
  let lastSweepAt = null;
  let lastTotal = null;
  let deferred = 0;
  let hasToken = true;
  let currentLlm = null;
  let lastLoggedState = "";

  const resolveLlm = () => (typeof llm === "function" ? llm() : llm);

  function ensureHydrated() {
    hydratePromise ??= (async () => {
      const map = await store.load();
      index.hydrate(map);
      const info = store.loadInfo;
      log(
        `loaded ${map.size} records` +
          (info ? ` (corrupt=${info.corrupt} tmp=${info.tmpCleaned} reembed=${info.markedNeedsEmbed})` : ""),
      );
    })().catch((err) => {
      hydratePromise = null;
      throw err;
    });
    return hydratePromise;
  }

  function state() {
    if (!hasToken) return "no-token";
    return sweeping ? "indexing" : "idle";
  }

  function logState() {
    const s = state();
    if (s !== lastLoggedState) {
      lastLoggedState = s;
      if (s !== "idle" || stats.sweeps > 1) log(`state ${s}`);
    }
  }

  async function runDigest(doc, signal) {
    const { system, user } = digestPrompt(doc);
    let lastErr = new Error("no digest models");
    for (const model of opts.digestModels) {
      if (signal.aborted) throw signal.reason ?? new Error("Aborted");
      let prompt = user;
      for (let attempt = 0; attempt < 2; attempt++) {
        const t0 = now();
        let text;
        try {
          text = await currentLlm.chat({
            model,
            system,
            user: prompt,
            maxTokens: 1500,
            timeoutMs: DIGEST_TIMEOUT_MS,
            signal,
          });
        } catch (err) {
          lastErr = err;
          break;
        }
        stats.tokensIn += Math.round((system.length + prompt.length) / 4);
        stats.tokensOut += Math.round(String(text ?? "").length / 4);
        const digest = parseDigest(text);
        if (digest) {
          stats.digestCalls++;
          stats.digestMs += now() - t0;
          stats.digestModels[model] = (stats.digestModels[model] || 0) + 1;
          return { digest, model };
        }
        lastErr = new Error("unparsable digest");
        prompt = `${user}\n\nYour previous reply was not valid JSON. Reply with ONLY the JSON object.`;
      }
    }
    throw lastErr;
  }

  async function indexOne(id, { force = false, session } = {}) {
    currentLlm ??= resolveLlm();
    const llmNow = currentLlm;
    const tokenOk = llmNow?.hasToken !== false;
    const signal = ac.signal;
    session ??= unwrap(await getSession(id));
    if (!session?.id) throw new Error("session not found");

    const raw = unwrap(await getMessages(id));
    const { users, assistants } = splitMessages(raw);
    const existing = index.get(id);
    const nowMs = now();

    const base = {
      v: 1,
      id,
      parentID: session.parentID ?? null,
      projectID: session.projectID ?? "",
      title: redact(String(session.title ?? "")),
      directory: session.location?.directory ?? session.directory ?? "",
      agent: session.agent ?? "",
      created: session.time?.created ?? 0,
      updated: session.time?.updated ?? 0,
    };

    const hasText = users.some((u) => String(u.text ?? u.summary ?? "").trim().length >= MIN_USER_TEXT);
    if (!hasText) {
      const tomb = {
        ...base,
        fingerprint: "",
        tier: "embed",
        state: "skipped",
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
        indexedAt: nowMs,
        attempts: 0,
        retryAfter: 0,
      };
      await store.put(tomb);
      index.upsert(tomb);
      return { outcome: "skipped" };
    }

    const doc = buildDoc({ session, userMessages: users, assistantMessages: assistants });
    const isChild = Boolean(session.parentID);
    const wantDigest = !isChild || Boolean(opts.digestChildren);

    if (
      !force &&
      existing?.state === "ok" &&
      existing.fingerprint === doc.fingerprint &&
      existing.embedModel === opts.embedModel &&
      (!wantDigest || existing.digestFingerprint === doc.fingerprint)
    ) {
      return { outcome: "unchanged" };
    }

    let digest = existing?.digest ?? null;
    let digestedAt = existing?.digestedAt ?? null;
    let digestModel = existing?.digestModel ?? null;
    let digestFingerprint = existing?.digestFingerprint ?? null;
    let digestChanged = false;
    let digestFailed = false;
    let llmFailed = false;
    let llmOk = false;
    let lastErrMsg = null;

    if (wantDigest) {
      const fresh = digest && digestFingerprint === doc.fingerprint && !force;
      const throttled =
        digest && !fresh && !force && digestedAt != null && nowMs - digestedAt < REDIGEST_INTERVAL_MS;
      if (!fresh && !throttled) {
        const stored = index.get(id);
        if (
          !force &&
          stored?.digest &&
          stored.digestFingerprint === doc.fingerprint &&
          stored.fingerprint === doc.fingerprint
        ) {
          digest = stored.digest;
          digestedAt = stored.digestedAt;
          digestModel = stored.digestModel;
          digestFingerprint = stored.digestFingerprint;
        } else if (!tokenOk) {
          digestFailed = !digest;
        } else {
          try {
            const r = await runDigest(doc, signal);
            digest = r.digest;
            digestModel = r.model;
            digestedAt = now();
            digestFingerprint = doc.fingerprint;
            digestChanged = true;
            llmOk = true;
          } catch (err) {
            if (signal.aborted) throw err;
            digestFailed = true;
            llmFailed = true;
            lastErrMsg = String(err?.message ?? err).slice(0, 200);
          }
        }
      }
    }

    const vecUsable = existing?.embedModel === opts.embedModel;
    let digestVec = digest && vecUsable && !digestChanged ? (existing?.digestVec ?? null) : null;
    const sameText = vecUsable && existing?.fingerprint === doc.fingerprint && !force;
    let promptVec = sameText ? (existing?.promptVec ?? null) : null;

    const inputs = [];
    if (wantDigest && digest && !digestVec) {
      inputs.push({ key: "digestVec", text: digestEmbedText(doc.title, digest) });
    }
    if (!promptVec) {
      const text = wantDigest
        ? `${doc.userText.slice(0, 4500)}\n\n${doc.assistantText.slice(0, 1500)}`.trim()
        : [doc.title, doc.userText.slice(0, 1500), doc.assistantText.slice(-800)].filter(Boolean).join("\n");
      inputs.push({ key: "promptVec", text });
    }

    let embedFailed = false;
    if (inputs.length && tokenOk) {
      try {
        const vecs = await llmNow.embed({
          model: opts.embedModel,
          inputs: inputs.map((i) => i.text),
          signal,
          timeoutMs: EMBED_TIMEOUT_MS,
        });
        stats.embedCalls++;
        stats.tokensIn += Math.round(inputs.reduce((n, i) => n + i.text.length, 0) / 4);
        inputs.forEach((inp, i) => {
          const v = vecs?.[i];
          if (!v || !v.length) throw new Error("missing embedding");
          const b64 = toBase64(quantize(v));
          if (inp.key === "digestVec") digestVec = b64;
          else promptVec = b64;
        });
        llmOk = true;
      } catch (err) {
        if (signal.aborted) throw err;
        embedFailed = true;
        llmFailed = true;
        lastErrMsg = String(err?.message ?? err).slice(0, 200);
        digestVec = inputs.some((i) => i.key === "digestVec") ? null : digestVec;
        promptVec = inputs.some((i) => i.key === "promptVec") ? null : promptVec;
      }
    }

    const missingEmbed = !promptVec || (wantDigest && digest && !digestVec);
    const stateName = wantDigest && (!digest || digestFailed) ? "needs-digest" : missingEmbed ? "needs-embed" : "ok";
    const failedNow = llmFailed;
    const attempts = failedNow ? (existing?.attempts || 0) + 1 : stateName === "ok" ? 0 : (existing?.attempts || 0);

    let snippet = "";
    for (let i = assistants.length - 1; i >= 0 && !snippet; i--) {
      snippet = finalAssistantText(assistants[i]);
    }

    const record = {
      ...base,
      fingerprint: doc.fingerprint,
      tier: wantDigest && digest ? "digest" : "embed",
      state: stateName,
      digest,
      digestedAt,
      digestModel,
      digestFingerprint,
      tickets: doc.tickets,
      prUrls: doc.prUrls,
      repos: doc.repos,
      files: doc.files.slice(0, 50),
      lexUser: doc.userText.slice(0, 3000),
      lexAssistant: doc.assistantText.slice(0, 1000),
      lastSnippet: redact(snippet).slice(0, 300),
      digestVec,
      promptVec,
      embedModel: digestVec || promptVec ? opts.embedModel : null,
      indexedAt: nowMs,
      attempts,
      retryAfter: failedNow ? now() + backoffMs(attempts) : 0,
    };
    await store.put(record);
    index.upsert(record);
    return {
      outcome: stateName,
      digested: digestChanged,
      embedded: inputs.length > 0 && !embedFailed && tokenOk,
      llmFailed,
      llmOk,
      error: lastErrMsg,
    };
  }

  async function checkAbsent(seen) {
    const candidates = [...index.records.keys()].filter((id) => !seen.has(id)).slice(0, MAX_ABSENCE_CHECKS);
    for (const id of candidates) {
      if (stopped) return;
      let gone = false;
      try {
        const s = unwrap(await getSession(id));
        gone = !s?.id;
      } catch (err) {
        gone = isNotFound(err);
      }
      if (gone) {
        await store.remove(id);
        index.remove(id);
        forced.delete(id);
        stats.removed++;
      }
    }
  }

  async function runSweep() {
    await ensureHydrated();
    currentLlm = resolveLlm();
    hasToken = currentLlm?.hasToken !== false;
    sweeping = true;
    stats.sweeps++;
    logState();
    const nowMs = now();
    const seen = new Set();
    const sessions = [];
    let listed = true;

    try {
      for await (const s of await listSessions()) {
        if (s?.id) sessions.push(s);
      }
    } catch (err) {
      listed = false;
      lastError = `list failed: ${String(err?.message ?? err).slice(0, 160)}`;
    }

    const work = [];
    deferred = 0;
    if (listed) {
      lastTotal = sessions.length;
      for (const s of sessions) {
        const id = s.id;
        seen.add(id);
        const dir = s.location?.directory ?? "";
        if (isExcluded(dir, opts.excludeDirectories)) {
          if (index.has(id)) {
            await store.remove(id);
            index.remove(id);
          }
          continue;
        }
        const rec = index.get(id);
        const updated = s.time?.updated ?? 0;
        const isForced = forced.has(id);
        let reason = null;
        if (isForced) reason = "forced";
        else if (!rec) reason = "new";
        else if (updated > (rec.updated || 0)) reason = "changed";
        else if (
          hasToken &&
          (rec.state === "needs-digest" || rec.state === "needs-embed") &&
          (rec.retryAfter || 0) <= nowMs
        ) {
          reason = "retry";
        } else if (
          hasToken &&
          rec.state === "ok" &&
          rec.tier === "digest" &&
          rec.digestFingerprint !== rec.fingerprint &&
          nowMs - (rec.digestedAt || 0) >= REDIGEST_INTERVAL_MS
        ) {
          reason = "redigest";
        }
        if (!reason) continue;
        const bypass = forced.get(id) === true;
        if (!isForced) {
          const f = failures.get(id);
          if (f && f.until > nowMs) continue;
        }
        if (!bypass && (isBusy(s.time, nowMs) || nowMs - updated < opts.quiesceMs)) {
          deferred++;
          continue;
        }
        work.push({ id, session: s, force: isForced });
      }
      for (const [id] of forced) {
        if (!seen.has(id)) work.unshift({ id, session: null, force: true });
      }
      work.sort((a, b) => {
        const ar = a.session && !a.session.parentID ? 0 : a.session ? 1 : -1;
        const br = b.session && !b.session.parentID ? 0 : b.session ? 1 : -1;
        if (ar !== br) return ar - br;
        return (b.session?.time?.updated ?? 0) - (a.session?.time?.updated ?? 0);
      });
      await checkAbsent(seen);
    }

    queue = work;
    const totalWork = work.length;
    let done = 0;
    let digests = 0;
    let embeds = 0;
    let failed = 0;
    let consecutiveLlmFailures = 0;
    let breaker = false;
    if (totalWork) log(`backfill start queued=${totalWork} deferred=${deferred}`);

    const worker = async () => {
      for (;;) {
        if (stopped || breaker) return;
        const item = queue.shift();
        if (!item) return;
        running++;
        try {
          const r = await indexOne(item.id, { force: item.force, session: item.session ?? undefined });
          forced.delete(item.id);
          failures.delete(item.id);
          if (r.digested) digests++;
          if (r.embedded) embeds++;
          if (r.llmFailed) {
            failed++;
            lastError = r.error ?? lastError;
            if (++consecutiveLlmFailures >= BREAKER_THRESHOLD) {
              breaker = true;
              lastError = `llm failing; sweep aborted (${lastError ?? "unknown"})`;
            }
          } else if (r.llmOk) consecutiveLlmFailures = 0;
        } catch (err) {
          if (stopped) return;
          failed++;
          stats.itemErrors++;
          const prev = failures.get(item.id)?.n ?? 0;
          failures.set(item.id, { n: prev + 1, until: now() + backoffMs(prev + 1) });
          lastError = `index ${item.id} failed: ${String(err?.message ?? err).slice(0, 160)}`;
        } finally {
          running--;
          done++;
          if (done % LOG_EVERY === 0) {
            log(`backfill ${done}/${totalWork} digests=${digests} embeds=${embeds} failed=${failed}`);
          }
        }
      }
    };

    try {
      const n = Math.max(1, opts.concurrency || 1);
      await Promise.all(Array.from({ length: n }, worker));
    } finally {
      queue = [];
      sweeping = false;
      if (listed && !breaker && failed === 0) lastError = null;
      if (listed) lastSweepAt = now();
      if (totalWork) {
        log(`backfill done ${done}/${totalWork} digests=${digests} embeds=${embeds} failed=${failed}`);
      }
      logState();
    }
  }

  function sweep() {
    if (sweepPromise) return sweepPromise;
    sweepPromise = runSweep()
      .catch((err) => {
        lastError = `sweep failed: ${String(err?.message ?? err).slice(0, 160)}`;
      })
      .finally(() => {
        sweepPromise = null;
        sweeping = false;
        if (rerun && !stopped) {
          rerun = false;
          void sweep();
        }
      });
    return sweepPromise;
  }

  async function loop() {
    try {
      void ensureHydrated().catch(() => {});
      await sleep(opts.startDelayMs, ac.signal);
      while (!stopped) {
        await sweep();
        await sleep(opts.sweepIntervalMs, ac.signal);
      }
    } catch {}
  }

  function start() {
    if (started || stopped) return;
    started = true;
    void loop();
  }

  function stop() {
    stopped = true;
    ac.abort(new Error("indexer stopped"));
  }

  async function requeue({ sessionID, full } = {}) {
    await ensureHydrated();
    let queued = 0;
    const stale = async (rec, bypass) => {
      const next = { ...rec, fingerprint: "", updated: 0, retryAfter: 0 };
      await store.put(next);
      index.upsert(next);
      forced.set(rec.id, bypass);
      queued++;
    };
    if (full) {
      for (const rec of [...index.records.values()]) await stale(rec, false);
    } else if (sessionID) {
      const rec = index.get(sessionID);
      if (rec) await stale(rec, true);
      else {
        forced.set(sessionID, true);
        queued++;
      }
    }
    if (queued) {
      if (sweepPromise) rerun = true;
      else void sweep();
    }
    return queued;
  }

  function status() {
    const s = index.stats();
    const digestAvg = stats.digestCalls ? Math.round(stats.digestMs / stats.digestCalls) : 0;
    return {
      enabled: true,
      state: state(),
      indexed: s.indexed,
      digested: s.digested,
      total: lastTotal ?? s.total,
      pending: queue.length + running,
      failed: s.needsWork + failures.size,
      lastError,
      lastSweepAt,
      models: {
        digest: opts.digestModels[0] ?? "",
        embed: opts.embedModel,
        rerank: opts.rerankModels[0] ?? "",
      },
      dataDir: opts.dataDir ?? "",
      codeVersion,
      skipped: s.skipped,
      deferred,
      stats: { ...stats, digestAvgMs: digestAvg },
    };
  }

  return { sweep, indexOne, start, stop, status, requeue, ensureHydrated };
}
