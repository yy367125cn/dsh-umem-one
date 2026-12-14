// moe.mjs —— MoE embedding 推理（字符级 + 8 专家 top-2 门控）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveModelDir } from './model-path.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = resolveModelDir(HERE, 'model-moe');
let cached = null;

function load() {
  if (cached) return cached;
  const meta = JSON.parse(readFileSync(path.join(DIR, 'model.json'), 'utf8'));
  const chars = JSON.parse(readFileSync(path.join(DIR, 'chars.json'), 'utf8'));
  const bin = readFileSync(path.join(DIR, 'model.bin'));
  const TN = meta.tensors ?? meta;
  const t = (name) => {
    const m = TN[name];
    const bytes = bin.subarray(m.offset, m.offset + m.n * 4);
    return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  };
  const char2id = new Map();
  chars.forEach((c, i) => char2id.set(c, i + 2));
  const experts = [];
  for (let i = 0; i < 8; i += 1) {
    experts.push({ w: t('experts.' + i + '.weight'), b: t('experts.' + i + '.bias') });
  }
  cached = {
    emb: t('emb.weight'), c3w: t('c3.weight'), c3b: t('c3.bias'), c5w: t('c5.weight'), c5b: t('c5.bias'),
    gateW: t('gate.weight'), gateB: t('gate.bias'),
    experts, char2id, QL: meta.QL ?? 64, DL: meta.DL ?? 160, D: meta.dim ?? 128,
  };
  return cached;
}

function conv(x, len, w, b, k, D) {
  const pad = k >> 1;
  const out = new Float32Array(len * D);
  for (let o = 0; o < D; o += 1) {
    for (let pos = 0; pos < len; pos += 1) {
      let sum = b[o];
      for (let j = 0; j < k; j += 1) {
        const p = pos + j - pad;
        if (p < 0 || p >= len) continue;
        const base = p * D;
        const wbase = o * D * k + j;
        for (let i = 0; i < D; i += 1) sum += x[base + i] * w[wbase + i * k];
      }
      out[pos * D + o] = sum > 0 ? sum : 0;
    }
  }
  return out;
}

function softmax(arr) {
  let mx = -Infinity;
  for (const v of arr) if (v > mx) mx = v;
  const ex = arr.map((v) => Math.exp(v - mx));
  const s = ex.reduce((a, b) => a + b, 0);
  return ex.map((v) => v / s);
}

/** MoE 编码：文本 → 128 维 L2 向量。附带 gate 分布（诊断用）。 */
export function moeEncode(text, maxLen = null) {
  const m = load();
  const L = maxLen ?? m.QL;
  const D = m.D;
  const ids = new Array(L).fill(0);
  let n = 0;
  for (const c of String(text)) { if (n >= L) break; ids[n] = m.char2id.get(c) ?? 1; n += 1; }
  const x = new Float32Array(L * D);
  for (let i = 0; i < L; i += 1) {
    const base = ids[i] * D;
    for (let d = 0; d < D; d += 1) x[i * D + d] = m.emb[base + d];
  }
  let h = conv(x, L, m.c3w, m.c3b, 3, D);
  h = conv(h, L, m.c5w, m.c5b, 5, D);
  const mean = new Float32Array(D); const mx = new Float32Array(D);
  let cnt = 0;
  for (let i = 0; i < L; i += 1) {
    if (ids[i] === 0) continue;
    cnt += 1;
    for (let d = 0; d < D; d += 1) { const v = h[i * D + d]; mean[d] += v; if (v > mx[d]) mx[d] = v; }
  }
  if (cnt === 0) cnt = 1;
  for (let d = 0; d < D; d += 1) mean[d] /= cnt;
  // z = [mean ‖ max] (256)
  const z = new Float32Array(2 * D);
  for (let d = 0; d < D; d += 1) { z[d] = mean[d]; z[D + d] = mx[d]; }
  // gate
  const logits = new Float32Array(8);
  for (let e = 0; e < 8; e += 1) {
    let s = m.gateB[e];
    for (let i = 0; i < 2 * D; i += 1) s += z[i] * m.gateW[e * 2 * D + i];
    logits[e] = s;
  }
  const probs = softmax(Array.from(logits));
  // top-2
  const idx = Array.from(probs.keys()).sort((a, b) => probs[b] - probs[a]).slice(0, 2);
  const out = new Float32Array(D);
  let wsum = 0;
  for (const e of idx) {
    const w = probs[e];
    const ex = m.experts[e];
    for (let d = 0; d < D; d += 1) {
      let s = ex.b[d];
      for (let i = 0; i < 2 * D; i += 1) s += z[i] * ex.w[d * 2 * D + i];
      out[d] += w * s;
    }
    wsum += w;
  }
  for (let d = 0; d < D; d += 1) out[d] /= wsum;
  // L2
  let norm = 0;
  for (let d = 0; d < D; d += 1) norm += out[d] * out[d];
  norm = Math.sqrt(norm) || 1;
  for (let d = 0; d < D; d += 1) out[d] /= norm;
  return { vec: out, gate: Array.from(probs), used: idx };
}
