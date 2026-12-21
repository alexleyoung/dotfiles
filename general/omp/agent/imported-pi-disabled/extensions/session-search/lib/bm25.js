import { tokenize } from "./tokenize.js";

const DEFAULT_WEIGHTS = {
  title: 3,
  digest: 2,
  user: 1,
  assistant: 0.5,
};

export class Bm25Index {
  constructor({ k1 = 1.2, b = 0.75, weights = DEFAULT_WEIGHTS } = {}) {
    this.k1 = k1;
    this.b = b;
    this.defaultWeights = { ...DEFAULT_WEIGHTS, ...weights };
    this.docs = new Map();
    this.df = new Map();
    this.totalLength = 0;
  }

  get size() {
    return this.docs.size;
  }

  add(id, fields = {}, weights) {
    if (!id) return;
    if (this.docs.has(id)) {
      this.remove(id);
    }

    const w = weights ? { ...this.defaultWeights, ...weights } : this.defaultWeights;
    const tf = new Map();
    let docLength = 0;

    for (const [fieldName, text] of Object.entries(fields || {})) {
      const weight = Number(w[fieldName] ?? 1);
      if (!text || weight <= 0) continue;
      const tokens = tokenize(String(text));
      for (const tok of tokens) {
        tf.set(tok, (tf.get(tok) || 0) + weight);
        docLength += weight;
      }
    }

    this.docs.set(id, { tf, length: docLength });
    this.totalLength += docLength;

    for (const term of tf.keys()) {
      this.df.set(term, (this.df.get(term) || 0) + 1);
    }
  }

  remove(id) {
    const doc = this.docs.get(id);
    if (!doc) return false;

    this.docs.delete(id);
    this.totalLength = Math.max(0, this.totalLength - doc.length);

    for (const term of doc.tf.keys()) {
      const nextDf = (this.df.get(term) || 1) - 1;
      if (nextDf <= 0) {
        this.df.delete(term);
      } else {
        this.df.set(term, nextDf);
      }
    }
    return true;
  }

  search(query, k = 20) {
    const N = this.docs.size;
    if (N === 0 || !query) return [];

    const queryTokens = [...new Set(tokenize(String(query)))];
    if (queryTokens.length === 0) return [];

    const avgdl = this.totalLength > 0 ? this.totalLength / N : 1;
    const { k1, b } = this;
    const results = [];

    const idfs = new Map();
    for (const term of queryTokens) {
      const n = this.df.get(term) || 0;
      if (n === 0) continue;
      idfs.set(term, Math.log(1 + (N - n + 0.5) / (n + 0.5)));
    }
    if (idfs.size === 0) return [];

    for (const [id, doc] of this.docs.entries()) {
      let score = 0;
      const norm = k1 * (1 - b + b * (doc.length / avgdl));
      for (const [term, idf] of idfs.entries()) {
        const freq = doc.tf.get(term);
        if (!freq) continue;
        score += idf * ((freq * (k1 + 1)) / (freq + norm));
      }
      if (score > 0) {
        results.push({ id, score });
      }
    }

    results.sort((a, bItem) => bItem.score - a.score);
    return results.slice(0, k);
  }
}
