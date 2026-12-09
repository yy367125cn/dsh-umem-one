// maxsim.mjs —— token 级 late-interaction 推理（纯 JS 零依赖）
// 模型：Embedding(V×64) → Conv3(ReLU) → Conv5(ReLU) → proj(64→64) → 每 token L2 归一化
// MaxSim(q, d) = mean_i max_j cos(q_i, d_j)
import { resolveModelDir } from './model-path.mjs'
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODEL_DIR = resolveModelDir(HERE, 'model-maxsim');

let cached = null;
function load() {
  if (cached) return cached;
  const meta = JSON.parse(readFileSync(path.join(MODEL_DIR, 'model.json'), 'utf8'));
  const chars = JSON.parse(readFileSync(path.join(MODEL_DIR, 'chars.json'), 'utf8'));
  const bin = readFileSync(path.join(MODEL_DIR, 'model.bin'));
  // 兼容两种 model.json 格式：{tensors:{...}} 或直接平铺 {name:...}
  const TN = meta.tensors ?? meta;
  const t = (name) => {
    const m = TN[name];
    const bytes = bin.subarray(m.offset, m.offset + m.n * 4);
    return { data: new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), shape: m.shape };
  };
  const char2id = new Map();
  chars.forEach((c, i) => char2id.set(c, i + 2));
  cached = {
    emb: t('emb.weight'), c3w: t('c3.weight'), c3b: t('c3.bias'),
    c5w: t('c5.weight'), c5b: t('c5.bias'),
    pw: t('proj.weight'), pb: t('proj.bias'),
    char2id, maxlen: meta.maxlen || 64,
    // 维度从 emb.weight 形状推断（128 维模型没有 dim 字段）
    dim: Number(meta.dim) || Number(TN['emb.weight']?.shape?.[1]) || 64,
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

/** 文本 → [len, dim] 的 token 向量矩阵（每行 L2 归一化）。 */
export function encodeTokens(text) {
  const m = load();
  const D = m.dim, L = m.maxlen;
  const ids = new Array(L).fill(0);
  let n = 0;
  for (const c of String(text)) {
    if (n >= L) break;
    ids[n] = m.char2id.get(c) ?? 1;
    n += 1;
  }
  const len = Math.max(1, n);
  const x = new Float32Array(L * D);
  for (let i = 0; i < L; i += 1) {
    const base = ids[i] * D;
    for (let d = 0; d < D; d += 1) x[i * D + d] = m.emb.data[base + d];
  }
  let h = conv(x, L, m.c3w.data, m.c3b.data, 3, D);
  h = conv(h, L, m.c5w.data, m.c5b.data, 5, D);
  // proj + per-token L2
  const out = new Float32Array(len * D);
  for (let i = 0; i < len; i += 1) {
    const base = i * D;
    let norm = 0;
    for (let o = 0; o < D; o += 1) {
      let sum = m.pb.data[o];
      for (let j = 0; j < D; j += 1) sum += h[base + j] * m.pw.data[o * D + j];
      out[base + o] = sum;
      norm += sum * sum;
    }
    norm = Math.sqrt(norm) || 1;
    for (let o = 0; o < D; o += 1) out[base + o] /= norm;
  }
  return { vec: out, len, dim: D };
}

/** MaxSim：query 每个 token 取文档最相似 token 的余弦，求平均。 */
export function maxsim(q, d) {
  const { vec: qv, len: ql, dim: D } = q;
  const { vec: dv, len: dl } = d;
  let sum = 0;
  for (let i = 0; i < ql; i += 1) {
    let best = -1;
    const qb = i * D;
    for (let j = 0; j < dl; j += 1) {
      const db = j * D;
      let s = 0;
      for (let k = 0; k < D; k += 1) s += qv[qb + k] * dv[db + k];
      if (s > best) best = s;
    }
    sum += best;
  }
  return sum / ql;
}
