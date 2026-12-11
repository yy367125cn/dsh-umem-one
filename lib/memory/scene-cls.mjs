// scene-cls.mjs —— 场景分类器 JS 推理（project / chat / you）
// 架构：字符级 CNN（embed 32 -> conv 3/5 -> maxpool -> fc 3）
import fs from 'node:fs'

// 2026-12-11：模型路径自适应（包内 models/ 或 DSH_HOME）
const MODEL_PATH = (() => {
  const cands = [
    path.join(process.env.DSH_HOME || '', 'memory', 'scene-cls.json'),
    path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', 'scene-cls.json'),
    path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '..', 'scene-cls.json'),
  ]
  for (const x of cands) { try { if (fs.existsSync(x)) return x } catch {} }
  return cands[0]
})()
let M = null
const LABELS = ['project', 'chat', 'you']

export function loadSceneModel() {
  if (M) return M
  const raw = JSON.parse(fs.readFileSync(MODEL_PATH, 'utf8'))
  const chars = raw.chars
  const c2i = new Map()
  for (let i = 0; i < chars.length; i++) c2i.set(chars[i], i + 1)
  M = {
    chars, c2i, maxlen: raw.maxlen,
    V: chars.length + 1, D: 32,
    emb: raw['emb.weight'],
    c3w: raw['c3.weight'], c3b: raw['c3.bias'],
    c5w: raw['c5.weight'], c5b: raw['c5.bias'],
    fcw: raw['fc.weight'], fcb: raw['fc.bias'],
  }
  return M
}

function conv1d(x, len, outC, inC, W, B, k) {
  // x: [inC][len] flat; W: [outC][inC][k]; 返回 [outC][len]
  const out = new Float32Array(outC * len)
  const pad = (k - 1) >> 1
  for (let oc = 0; oc < outC; oc++) {
    for (let i = 0; i < len; i++) {
      let s = B[oc]
      for (let ic = 0; ic < inC; ic++) {
        const base = ic * len
        const wbase = (oc * inC + ic) * k
        for (let j = 0; j < k; j++) {
          const xi = i + j - pad
          if (xi < 0 || xi >= len) continue
          s += x[base + xi] * W[wbase + j]
        }
      }
      out[oc * len + i] = s > 0 ? s : 0  // relu
    }
  }
  return out
}

function maxpool(x, len, outC) {
  const out = new Float32Array(outC)
  for (let oc = 0; oc < outC; oc++) {
    let m = -Infinity
    for (let i = 0; i < len; i++) { const v = x[oc * len + i]; if (v > m) m = v }
    out[oc] = m
  }
  return out
}

export function classifyScene(text) {
  const m = loadSceneModel()
  const t = String(text || '').slice(0, m.maxlen)
  const len = m.maxlen
  // embed
  const emb = new Float32Array(m.D * len)
  for (let i = 0; i < len; i++) {
    const c = i < t.length ? t[i] : ''
    const id = m.c2i.get(c) || 0
    for (let d = 0; d < m.D; d++) emb[d * len + i] = m.emb[id * m.D + d]
  }
  // conv3 + conv5
  const a = maxpool(conv1d(emb, len, 64, m.D, m.c3w, m.c3b, 3), len, 64)
  const b = maxpool(conv1d(emb, len, 64, m.D, m.c5w, m.c5b, 5), len, 64)
  // fc
  const feat = new Float32Array(128)
  feat.set(a, 0); feat.set(b, 64)
  const logits = new Float32Array(3)
  for (let o = 0; o < 3; o++) {
    let s = m.fcb[o]
    for (let i = 0; i < 128; i++) s += feat[i] * m.fcw[o * 128 + i]
    logits[o] = s
  }
  // softmax
  const mx = Math.max(...logits)
  let sum = 0
  for (let i = 0; i < 3; i++) { logits[i] = Math.exp(logits[i] - mx); sum += logits[i] }
  const probs = []
  for (let i = 0; i < 3; i++) probs.push(logits[i] / sum)
  let best = 0
  for (let i = 1; i < 3; i++) if (probs[i] > probs[best]) best = i
  return { scene: LABELS[best], confidence: probs[best], probs }
}