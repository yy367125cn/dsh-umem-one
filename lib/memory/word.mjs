// word.mjs —— 词判定模型推理（字符级 CNN，判断候选是不是词）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveModelDir } from './model-path.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = resolveModelDir(HERE, 'model-word');
let cached = null;

function load() {
  if (cached) return cached;
  const meta = JSON.parse(readFileSync(path.join(DIR, 'model.json'), 'utf8'));
  const bin = readFileSync(path.join(DIR, 'model.bin'));
  const TN = meta.tensors ?? meta;
  const t = (name) => {
    const m = TN[name];
    const bytes = bin.subarray(m.offset, m.offset + m.n * 4);
    return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  };
  const char2id = new Map();
  // 交付格式：chars.json 独立文件；兼容 meta.chars
  let chars = meta.chars;
  if (!chars) {
    try { chars = JSON.parse(readFileSync(path.join(DIR, 'chars.json'), 'utf8')); } catch { chars = []; }
  }
  (chars ?? []).forEach((c, i) => char2id.set(c, i + 2));
  cached = {
    emb: t('emb.weight'), c3w: t('c3.weight'), c3b: t('c3.bias'),
    c5w: t('c5.weight'), c5b: t('c5.bias'),
    f1w: t('fc1.weight'), f1b: t('fc1.bias'), f2w: t('fc2.weight'), f2b: t('fc2.bias'),
    char2id, L: meta.maxlen ?? 8, D: meta.dim ?? 32,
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

/** 判断候选是不是词（0-1，越高越像词）。 */
export function isWordScore(text) {
  const m = load();
  const D = m.D, L = m.L;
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
  const z = new Float32Array(2 * D);
  for (let d = 0; d < D; d += 1) { z[d] = mean[d]; z[D + d] = mx[d]; }
  const h1 = new Float32Array(64);
  for (let o = 0; o < 64; o += 1) {
    let s = m.f1b[o];
    for (let i = 0; i < 2 * D; i += 1) s += z[i] * m.f1w[o * 2 * D + i];
    h1[o] = s > 0 ? s : 0;
  }
  let o1 = m.f2b[0];
  for (let i = 0; i < 64; i += 1) o1 += h1[i] * m.f2w[i];
  return 1 / (1 + Math.exp(-o1));
}
