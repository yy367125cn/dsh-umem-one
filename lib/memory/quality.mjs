// classify.mjs —— 质量把关分类器 Node 端推理（纯 JS，零依赖，复用 embed.mjs 的 conv/pool 思路）
// 用法：node classify.mjs "一段候选文本"   → 输出质量分 [0,1]
import { resolveModelDir } from './model-path.mjs'
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = resolveModelDir(HERE, 'model-quality');
const bin = (() => { try { return fs.readFileSync(path.join(DIR, 'model.bin')); } catch { return null; } })();
const meta = JSON.parse(fs.readFileSync(path.join(DIR, 'model.json'), 'utf8'));
const chars = JSON.parse(fs.readFileSync(path.join(DIR, 'chars.json'), 'utf8'));
const char2id = new Map();
chars.forEach((c, i) => char2id.set(c, i + 2)); // index+2 = id；0=pad,1=unk
const L = 48, D = 64, THR = 0.6;

function get(name) {
  const m = meta[name];
  const bytes = bin.subarray(m.offset, m.offset + m.n * 4);
  return { w: new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), shape: m.shape };
}
const emb = get('emb.weight'), c3w = get('c3.weight'), c3b = get('c3.bias');
const c5w = get('c5.weight'), c5b = get('c5.bias');
const f1w = get('fc1.weight'), f1b = get('fc1.bias'), f2w = get('fc2.weight'), f2b = get('fc2.bias');

function conv(x, w, b, k) {
  const Din = x.length, len = x[0].length, pad = k >> 1;
  const out = Array.from({ length: Din }, () => new Float32Array(len));
  for (let o = 0; o < Din; o++)
    for (let t = 0; t < len; t++) {
      let acc = b.w[o];
      for (let i = 0; i < Din; i++)
        for (let kk = 0; kk < k; kk++) {
          const ti = t + kk - pad;
          if (ti >= 0 && ti < len) acc += w.w[o * Din * k + i * k + kk] * x[i][ti];
        }
      out[o][t] = Math.max(acc, 0);
    }
  return out;
}

export function classify(text) {
  if (bin === null) return null;
  let ids = [...text].slice(0, L).map(c => (char2id.has(c) ? char2id.get(c) : 1));
  const len = ids.length;
  while (ids.length < L) ids.push(0);
  // emb -> [D][len]
  let x = Array.from({ length: D }, () => new Float32Array(len));
  for (let t = 0; t < len; t++) {
    const id = ids[t];
    for (let d = 0; d < D; d++) x[d][t] = emb.w[id * D + d];
  }
  x = conv(x, c3w, c3b, 3);
  x = conv(x, c5w, c5b, 5);
  // pool mean+max（非pad）
  const mean = new Float32Array(D), mx = new Float32Array(D).fill(-1e9);
  let cnt = 0;
  for (let t = 0; t < len; t++) if (ids[t] !== 0) { cnt++; for (let d = 0; d < D; d++) { mean[d] += x[d][t]; if (x[d][t] > mx[d]) mx[d] = x[d][t]; } }
  if (cnt > 0) for (let d = 0; d < D; d++) mean[d] /= cnt;
  const z = new Float32Array(2 * D);
  for (let d = 0; d < D; d++) { z[d] = mean[d]; z[D + d] = mx[d]; }
  // fc1 + ReLU
  const h = new Float32Array(2 * D);
  for (let o = 0; o < 2 * D; o++) { let s = f1b.w[o]; for (let i = 0; i < 2 * D; i++) s += z[i] * f1w.w[o * 2 * D + i]; h[o] = Math.max(s, 0); }
  // fc2 + sigmoid
  let o1 = f2b.w[0];
  for (let i = 0; i < 2 * D; i++) o1 += h[i] * f2w.w[i];
  return 1 / (1 + Math.exp(-o1));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {  // CLI mode
  const t = process.argv.slice(2).join(' ') || '代理配置：在设置页填入 http_proxy 环境变量';
  const s = classify(t);
  console.log(`score=${s.toFixed(3)}  ${s >= THR ? 'PASS(保留)' : 'REJECT(丢弃)'}  :: ${t}`);
}
