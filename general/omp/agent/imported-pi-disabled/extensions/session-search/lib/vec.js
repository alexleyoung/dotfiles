import { Buffer } from "node:buffer";

const MAGIC_B0 = 0x56; // 'V'
const MAGIC_B1 = 0x51; // 'Q'
const MAGIC_B2 = 0x30; // '0'
const MAGIC_B3 = 0x31; // '1'

// Lossy symmetric int8 quantization of an L2-normalized vector.
export function quantize(vec) {
  const n = vec ? vec.length : 0;
  if (!n) return { scale: 0, data: new Int8Array(0) };

  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = Number(vec[i]) || 0;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) {
    return { scale: 0, data: new Int8Array(n) };
  }

  const invNorm = 1 / norm;
  let maxAbs = 0;
  for (let i = 0; i < n; i++) {
    const u = Math.abs((Number(vec[i]) || 0) * invNorm);
    if (u > maxAbs) maxAbs = u;
  }

  if (maxAbs === 0) {
    return { scale: 0, data: new Int8Array(n) };
  }

  const scale = maxAbs / 127;
  const invScale = 127 / maxAbs;
  const data = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    const u = (Number(vec[i]) || 0) * invNorm;
    const q = Math.round(u * invScale);
    data[i] = q > 127 ? 127 : q < -127 ? -127 : q;
  }

  return { scale, data };
}

export function toBase64(quantized) {
  if (!quantized) return "";
  if (quantized instanceof Int8Array || quantized instanceof Uint8Array) {
    return Buffer.from(quantized.buffer, quantized.byteOffset, quantized.byteLength).toString("base64");
  }
  const data = quantized.data instanceof Int8Array
    ? quantized.data
    : new Int8Array(quantized.data || []);
  const scale = Number(quantized.scale) || 0;
  const buf = Buffer.allocUnsafe(8 + data.byteLength);
  buf[0] = MAGIC_B0;
  buf[1] = MAGIC_B1;
  buf[2] = MAGIC_B2;
  buf[3] = MAGIC_B3;
  buf.writeFloatLE(scale, 4);
  Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(buf, 8);
  return buf.toString("base64");
}

export function fromBase64(b64, scale = 1 / 127) {
  if (!b64 || typeof b64 !== "string") {
    return { scale: 0, data: new Int8Array(0) };
  }
  const buf = Buffer.from(b64, "base64");
  if (
    buf.byteLength >= 8 &&
    buf[0] === MAGIC_B0 &&
    buf[1] === MAGIC_B1 &&
    buf[2] === MAGIC_B2 &&
    buf[3] === MAGIC_B3
  ) {
    const parsedScale = buf.readFloatLE(4);
    const copy = new Uint8Array(buf.byteLength - 8);
    buf.copy(copy, 0, 8);
    return {
      scale: parsedScale,
      data: new Int8Array(copy.buffer, copy.byteOffset, copy.byteLength),
    };
  }
  const copy = new Uint8Array(buf.byteLength);
  buf.copy(copy, 0, 0);
  return {
    scale,
    data: new Int8Array(copy.buffer, copy.byteOffset, copy.byteLength),
  };
}

export function cosineQuantized(qFloat, quantized) {
  if (!qFloat || !quantized) return 0;
  const qData = quantized instanceof Int8Array ? quantized : quantized.data;
  if (!qData || qData.length === 0 || qFloat.length !== qData.length) return 0;
  if (quantized && typeof quantized === "object" && "scale" in quantized && quantized.scale === 0) {
    return 0;
  }

  const n = qFloat.length;
  let dot = 0;
  let normQ = 0;
  let normD = 0;

  for (let i = 0; i < n; i++) {
    const a = Number(qFloat[i]) || 0;
    const b = qData[i];
    dot += a * b;
    normQ += a * a;
    normD += b * b;
  }

  if (normQ === 0 || normD === 0) return 0;
  return dot / Math.sqrt(normQ * normD);
}

export function topK(queryVec, items, k = 10) {
  if (!queryVec || !items || k <= 0) return [];
  const scored = [];
  for (const item of items) {
    if (!item || !item.id) continue;
    const target = item.quantized ?? item.vec ?? item;
    const score = cosineQuantized(queryVec, target);
    scored.push({ id: item.id, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k);
}
