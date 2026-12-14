// rel.mjs —— 相关性分类器推理（cross-encoder 微缩版）
// (query, doc) -> 相关分 [0,1]
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveModelDir } from './model-path.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = resolveModelDir(HERE, 'model-rel');
let cached = null;

function load() {
  if (cached) return cached;
  const meta = JSON.parse(readFileSync(path.join(DIR, 'model.json'), 'utf8'));
  const chars = JSON.parse(readFileSync(path.join(DIR, 'chars.json'), 'utf8'));
  const bin = readFileSync(path.join(DIR, 'model.bin'));
  const t = (name) => {
    const m = meta.tensors[name];
    const bytes = bin.subarray(m.offset, m.offset + m.n * 4);
    return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  };
  const char2id = new Map();
  chars.forEach((c, i) => char2id.set(c, i + 2));
  cached = {
    qe: { emb: t('qe.emb.weight'), c3w: t('qe.c3.weight'), c3b: t('qe.c3.bias'), c5w: t('qe.c5.weight'), c5b: t('qe.c5.bias') },
    de: { emb: t('de.emb.weight'), c3w: t('de.c3.weight'), c3b: t('de.c3.bias'), c5w: t('de.c5.weight'), c5b: t('de.c5.bias') },
    fc1w: t('fc1.weight'), fc1b: t('fc1.bias'), fc2w: t('fc2.weight'), fc2b: t('fc2.bias'),
    char2id, ql: meta.maxlen_q, dl: meta.maxlen_d, D: meta.dim,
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

function encode(text, L, side) {
  const m = load();
  const D = m.D;
  const ids = new Array(L).fill(0);
  let n = 0;
  for (const c of String(text)) {
    if (n >= L) break;
    ids[n] = m.char2id.get(c) ?? 1;
    n += 1;
  }
  const x = new Float32Array(L * D);
  for (let i = 0; i < L; i += 1) {
    const base = ids[i] * D;
    for (let d = 0; d < D; d += 1) x[i * D + d] = side.emb[base + d];
  }
  let h = conv(x, L, side.c3w, side.c3b, 3, D);
  h = conv(h, L, side.c5w, side.c5b, 5, D);
  const mean = new Float32Array(D); const mx = new Float32Array(D);
  let cnt = 0;
  for (let i = 0; i < L; i += 1) {
    if (ids[i] === 0) continue;
    cnt += 1;
    for (let d = 0; d < D; d += 1) { const v = h[i * D + d]; mean[d] += v; if (v > mx[d]) mx[d] = v; }
  }
  if (cnt === 0) cnt = 1;
  for (let d = 0; d < D; d += 1) mean[d] /= cnt;
  return { mean, mx, D };
}

/** (query, doc) -> 相关分 [0,1] */
export function relScore(query, doc) {
  const m = load();
  const q = encode(query, m.ql, m.qe);
  const d = encode(doc, m.dl, m.de);
  const z = new Float32Array(2 * m.D);
  for (let i = 0; i < m.D; i += 1) { z[i] = q.mean[i]; z[m.D + i] = q.mx[i]; }
  const z2 = new Float32Array(2 * m.D);
  for (let i = 0; i < m.D; i += 1) { z2[i] = d.mean[i]; z2[m.D + i] = d.mx[i]; }
  const cat = new Float32Array(4 * m.D);
  for (let i = 0; i < 2 * m.D; i += 1) { cat[i] = z[i]; cat[2 * m.D + i] = z2[i]; }
  // fc1(128->64) + relu
  const h = new Float32Array(64);
  for (let o = 0; o < 64; o += 1) {
    let s = m.fc1b[o];
    for (let i = 0; i < 4 * m.D; i += 1) s += cat[i] * m.fc1w[o * 4 * m.D + i];
    h[o] = s > 0 ? s : 0;
  }
  let o1 = m.fc2b[0];
  for (let i = 0; i < 64; i += 1) o1 += h[i] * m.fc2w[i];
  return 1 / (1 + Math.exp(-o1));
}
