// xling-embed.mjs —— 256 维跨语言 embedding（中文-英文）
// 架构：emb 256 -> conv3/conv5 -> maxpool -> concat 512 -> fc 256
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
// 模型在 home/memory/model-xling（不是 profiles/web/memory/）
const DIR = path.join(HERE, '..', '..', '..', 'memory')
let M = null

function load() {
  if (M) return M
  const base = path.join(DIR, 'model-xling')
  const mj = JSON.parse(fs.readFileSync(path.join(base, 'model.json'), 'utf8'))
  const chars = JSON.parse(fs.readFileSync(path.join(base, 'chars_real.json'), 'utf8'))
  const buf = fs.readFileSync(path.join(base, 'model.bin'))
  const f32 = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
  const t = {}
  for (const [k, v] of Object.entries(mj.tensors)) {
    const eo = Math.floor(v.offset / 4)
    t[k] = f32.subarray(eo, eo + v.n)
  }
  const c2i = new Map()
  for (let i = 0; i < chars.length; i++) c2i.set(chars[i], i + 1)
  M = { mj, chars, c2i, t }
  return M
}

function conv(x, len, oc, ic, W, B, k) {
  const out = new Float32Array(oc * len)
  const pad = (k - 1) >> 1
  for (let o = 0; o < oc; o++) {
    for (let i = 0; i < len; i++) {
      let s = B[o]
      for (let c = 0; c < ic; c++) {
        const base = c * len, wb = (o * ic + c) * k
        for (let j = 0; j < k; j++) {
          const xi = i + j - pad
          if (xi < 0 || xi >= len) continue
          s += x[base + xi] * W[wb + j]
        }
      }
      out[o * len + i] = s > 0 ? s : 0
    }
  }
  return out
}

function maxpool(x, len, oc) {
  const o = new Float32Array(oc)
  for (let c = 0; c < oc; c++) {
    let mx = -1e9
    for (let i = 0; i < len; i++) { const v = x[c * len + i]; if (v > mx) mx = v }
    o[c] = mx
  }
  return o
}

export function embedX(text) {
  const m = load()
  const { dim, DL } = m.mj
  const len = DL
  const t = String(text || '').slice(0, len)
  const emb = new Float32Array(dim * len)
  for (let i = 0; i < len; i++) {
    const c = i < t.length ? t[i] : ''
    const id = m.c2i.get(c) || 0
    for (let d = 0; d < dim; d++) emb[d * len + i] = m.t['emb.weight'][id * dim + d]
  }
  const a = maxpool(conv(emb, len, dim, dim, m.t['c3.weight'], m.t['c3.bias'], 3), len, dim)
  const b = maxpool(conv(emb, len, dim, dim, m.t['c5.weight'], m.t['c5.bias'], 5), len, dim)
  const feat = new Float32Array(dim * 2)
  feat.set(a, 0); feat.set(b, dim)
  const out = new Float32Array(256)
  const fc = m.t['fc.weight'], fb = m.t['fc.bias']
  for (let o = 0; o < 256; o++) {
    let s = fb[o]
    for (let i = 0; i < dim * 2; i++) s += feat[i] * fc[o * (dim * 2) + i]
    out[o] = s
  }
  return out
}

export function cosineX(a, b) {
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1)
}