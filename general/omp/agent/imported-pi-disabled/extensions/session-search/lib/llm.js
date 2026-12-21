const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const MAX_EMBED_BATCH = 128;

const defaultSleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error("Aborted"));
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal.reason ?? new Error("Aborted"));
    }
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });

export function stripThink(text) {
  if (typeof text !== "string") return "";
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

export function limiter(concurrency = 4) {
  const max = Math.max(1, Number(concurrency) || 4);
  let active = 0;
  const queue = [];

  const next = () => {
    if (active >= max || queue.length === 0) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    Promise.resolve()
      .then(fn)
      .then(resolve, reject)
      .finally(() => {
        active--;
        next();
      });
  };

  return (fn) =>
    new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      next();
    });
}

function makeRequestSignal(signal, timeoutMs) {
  if (!timeoutMs || !(timeoutMs > 0)) {
    return { signal, cleanup: () => {} };
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs);
  const onCallerAbort = () => ac.abort(signal.reason ?? new Error("Aborted"));
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      ac.abort(signal.reason ?? new Error("Aborted"));
    } else {
      signal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }
  return {
    signal: ac.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onCallerAbort);
    },
  };
}

function isRetryableError(err, callerSignal) {
  if (callerSignal?.aborted) return false;
  if (err && typeof err.status === "number") {
    return err.status === 429 || (err.status >= 500 && err.status < 600);
  }
  return true;
}

export function makeClient({
  baseUrl = DEFAULT_BASE_URL,
  token = process.env.SESSION_SEARCH_API_KEY,
  fetch: fetchFn = globalThis.fetch,
  sleep = defaultSleep,
  random = Math.random,
  maxRetries = 3,
  baseDelayMs = 200,
  embedBatchSize = MAX_EMBED_BATCH,
} = {}) {
  const cleanBase = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const batchLimit = Math.min(MAX_EMBED_BATCH, Math.max(1, Number(embedBatchSize) || MAX_EMBED_BATCH));

  async function requestWithRetry(makeReq, callerSignal) {
    let attempt = 0;
    for (;;) {
      if (callerSignal?.aborted) {
        throw callerSignal.reason ?? new Error("Aborted");
      }
      try {
        return await makeReq();
      } catch (err) {
        if (attempt >= maxRetries || !isRetryableError(err, callerSignal)) {
          throw err;
        }
        const expDelay = baseDelayMs * Math.pow(2, attempt);
        const jitter = expDelay * 0.25 * random();
        attempt++;
        await sleep(expDelay + jitter, callerSignal);
      }
    }
  }

  async function postJson(path, headers, payload, { signal, timeoutMs } = {}) {
    if (!token) {
      throw new Error("Missing inference API token");
    }
    return requestWithRetry(async () => {
      const { signal: reqSignal, cleanup } = makeRequestSignal(signal, timeoutMs);
      try {
        const res = await fetchFn(`${cleanBase}${path}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
            ...headers,
          },
          body: JSON.stringify(payload),
          signal: reqSignal,
        });
        if (!res.ok) {
          let errBody = "";
          try {
            errBody = await res.text();
          } catch {}
          const httpErr = new Error(`HTTP ${res.status}: ${errBody.slice(0, 200)}`);
          httpErr.status = res.status;
          throw httpErr;
        }
        return await res.json();
      } finally {
        cleanup();
      }
    }, signal);
  }

  async function chat({ model, system = "", user = "", maxTokens, signal, timeoutMs } = {}) {
    if (!model) throw new Error("chat requires a model");
    const isAnthropic = String(model).toLowerCase().includes("claude");

    if (isAnthropic) {
      const payload = {
        model,
        max_tokens: maxTokens ?? 16384,
        thinking: { type: "disabled" },
        system,
        messages: [{ role: "user", content: user }],
      };
      const headers = {
        "x-api-key": token,
        "anthropic-version": "2023-06-01",
      };
      const data = await postJson("/messages", headers, payload, { signal, timeoutMs });
      const blocks = Array.isArray(data?.content) ? data.content : [];
      // Some OpenAI-compatible models still emit a thinking block at content[0] even when thinking is disabled.
      const textBlock = blocks.find((b) => b && b.type === "text" && typeof b.text === "string" && b.text.trim().length > 0);
      if (!textBlock) {
        throw new Error("Empty Anthropic messages completion");
      }
      return stripThink(textBlock.text);
    }

    const payload = {
      model,
      max_tokens: maxTokens ?? 4096,
      temperature: 0.2,
      chat_template_kwargs: { thinking: false, enable_thinking: false },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    };
    const data = await postJson("/chat/completions", {}, payload, { signal, timeoutMs });
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new Error("Empty chat completion");
    }
    return stripThink(content);
  }

  async function fallbackChat(models, opts = {}) {
    if (!Array.isArray(models) || models.length === 0) {
      throw new Error("fallbackChat requires a non-empty models array");
    }
    let lastErr;
    for (const model of models) {
      if (opts.signal?.aborted) {
        throw opts.signal.reason ?? new Error("Aborted");
      }
      try {
        return await chat({ ...opts, model });
      } catch (err) {
        lastErr = err;
        if (opts.signal?.aborted) throw err;
      }
    }
    throw lastErr ?? new Error("All fallback models failed");
  }

  async function embed({ model = "text-embedding-3-small", inputs = [], signal, timeoutMs } = {}) {
    if (!Array.isArray(inputs) || inputs.length === 0) return [];
    const results = new Array(inputs.length);

    for (let start = 0; start < inputs.length; start += batchLimit) {
      const batch = inputs.slice(start, start + batchLimit);
      const data = await postJson(
        "/embeddings",
        {},
        { model, input: batch },
        { signal, timeoutMs },
      );
      const items = Array.isArray(data?.data) ? data.data : [];
      if (items.length !== batch.length) {
        throw new Error(`Embeddings count mismatch: expected ${batch.length}, got ${items.length}`);
      }
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const targetOffset = typeof item?.index === "number" ? item.index : i;
        results[start + targetOffset] = new Float32Array(item.embedding);
      }
    }

    return results;
  }

  return {
    chat,
    fallbackChat,
    embed,
    limiter,
  };
}
