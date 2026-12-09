// 记忆 embedding 推理引擎（纯 JS，零依赖）
// 模型：字符级双塔 Encoder（Embedding → Conv1d(3) → Conv1d(5) → mean/max → Linear → L2）
// 权重：model.bin（float32 LE 拼接）+ model.json（形状/偏移）+ chars_real.json（字符表）
import { resolveModelDir } from './model-path.mjs'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
// 模型文件跟着记忆数据走：<DSH>/home/memory/model（不是插件目录）
const MODEL_DIR = resolveModelDir(HERE, 'model-xling')
const MAXLEN = 160  // 跨语言模型：中文 QL=48 / 英文 DL=160，统一取 160 以覆盖
const DIM = 256

let cached = null

function load() {
  if (cached) return cached
  const raw = JSON.parse(readFileSync(path.join(MODEL_DIR, 'model.json'), 'utf8'))
  const meta = raw.tensors ?? raw
  const chars = JSON.parse(readFileSync(path.join(MODEL_DIR, 'chars_real.json'), 'utf8'))
  const buf = readFileSync(path.join(MODEL_DIR, 'model.bin'))
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  const tensor = (name) => {
    const m = meta[name]
    // model.json 里的 offset 是**字节**偏移（Python 侧 off += arr.nbytes）
    return { data: new Float32Array(ab, m.offset, m.n), shape: m.shape }
  }
  const char2id = new Map()
  chars.forEach((c, i) => char2id.set(c, i + 2))
  cached = {
    emb: tensor('emb.weight'),
    c3w: tensor('c3.weight'), c3b: tensor('c3.bias'),
    c5w: tensor('c5.weight'), c5b: tensor('c5.bias'),
    fcw: tensor('fc.weight'), fcb: tensor('fc.bias'),
    char2id,
    vocab: chars.length + 2,
  }
  return cached
}

function encodeText(text, ch) {
  const ids = new Array(MAXLEN).fill(0)
  let n = 0
  for (const c of String(text)) {
    if (n >= MAXLEN) break
    ids[n] = ch.char2id.get(c) ?? 1
    n += 1
  }
  return ids
}

/** 单条文本 → 128 维单位向量（Float32Array）。 */
export function embedX(text, maxLen) {
  const m = load()
  const ids = encodeText(text, m)
  const len = MAXLEN
  // 1) embedding lookup → (len, DIM)
  const x = new Float32Array(len * DIM)
  for (let i = 0; i < len; i += 1) {
    const id = ids[i]
    const base = id * DIM
    for (let d = 0; d < DIM; d += 1) x[i * DIM + d] = m.emb.data[base + d]
  }
  // 2) conv1d（in=out=128, padding 同尺寸）+ relu
  const conv = (input, w, b, k) => {
    const pad = (k - 1) >> 1
    const out = new Float32Array(len * DIM)
    for (let o = 0; o < DIM; o += 1) {
      for (let pos = 0; pos < len; pos += 1) {
        let sum = b.data[o]
        for (let j = 0; j < k; j += 1) {
          const p = pos + j - pad
          if (p < 0 || p >= len) continue
          for (let i = 0; i < DIM; i += 1) {
            sum += input[p * DIM + i] * w.data[(o * DIM + i) * k + j]
          }
        }
        out[pos * DIM + o] = sum > 0 ? sum : 0
      }
    }
    return out
  }
  let h = conv(x, m.c3w, m.c3b, 3)
  h = conv(h, m.c5w, m.c5b, 5)
  // 3) mean / max 池化（按 mask：id != 0）
  const mean = new Float32Array(DIM)
  const max = new Float32Array(DIM)
  let count = 0
  for (let i = 0; i < len; i += 1) {
    if (ids[i] === 0) continue
    count += 1
    for (let d = 0; d < DIM; d += 1) {
      const v = h[i * DIM + d]
      mean[d] += v
      if (v > max[d]) max[d] = v
    }
  }
  if (count === 0) count = 1
  for (let d = 0; d < DIM; d += 1) mean[d] /= count
  // 4) Linear(256 → 128) + L2 归一化
  const z = new Float32Array(DIM)
  for (let o = 0; o < DIM; o += 1) {
    let sum = m.fcb.data[o]
    for (let i = 0; i < DIM; i += 1) sum += mean[i] * m.fcw.data[o * 2 * DIM + i]
    for (let i = 0; i < DIM; i += 1) sum += max[i] * m.fcw.data[o * 2 * DIM + DIM + i]
    z[o] = sum
  }
  let norm = 0
  for (let d = 0; d < DIM; d += 1) norm += z[d] * z[d]
  norm = Math.sqrt(norm) || 1
  for (let d = 0; d < DIM; d += 1) z[d] /= norm
  return z
}

/** 余弦相似度（两个单位向量点积）。 */
export function cosine(a, b) {
  let s = 0
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i]
  return s
}
