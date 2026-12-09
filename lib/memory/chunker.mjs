// chunker.mjs —— 账本切块器（阶段 1）
// 目标：把账本切成 chunk，独立存储，不依赖账本存活
// 规则：20 条消息 或 4000 字，先到为准；保留用户消息原文
import fs from 'node:fs'
import path from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/** 解析多帧 zstd 账本，返回消息数组 */
export function readLedger(file) {
  const buf = fs.readFileSync(file)
  const offs = []
  let at = 0
  for (;;) {
    const k = buf.indexOf(MAGIC, at)
    if (k < 0) break
    offs.push(k)
    at = k + 4
  }
  const msgs = []
  for (let i = 0; i < offs.length; i++) {
    const s = offs[i]
    const e = i + 1 < offs.length ? offs[i + 1] : buf.length
    let txt = ''
    try { txt = zstdDecompressSync(buf.subarray(s, e)).toString('utf8') } catch { continue }
    for (const line of txt.split('\n')) {
      if (!line.includes('message')) continue
      try {
        const j = JSON.parse(line)
        const role = j.data?.message?.role ?? j.data?.role
        if (role !== 'user' && role !== 'assistant') continue
        const content = j.data?.content ?? j.data?.message?.content ?? []
        let body = ''
        if (Array.isArray(content)) body = content.map((b) => (typeof b === 'string' ? b : (b?.text ?? ''))).join(' ').trim()
        else if (typeof content === 'string') body = content.trim()
        if (!body) continue
        if (body.includes('Current runtime context') || body.includes('时钟快照')) continue
        const src = j.data?.source?.kind ?? j.data?.message?.source?.kind ?? null
        msgs.push({ seq: Number(j.seq ?? 0), time: Number(j.time ?? 0), role, text: body, src })
      } catch { /* skip */ }
    }
  }
  msgs.sort((a, b) => a.seq - b.seq || a.time - b.time)
  return msgs
}

/** 切块：每 MAX_MSGS 条消息 或 MAX_CHARS 字，先到为准 */
export function makeChunks(msgs, opts = {}) {
  const MAX_MSGS = opts.maxMsgs ?? 20
  const MAX_CHARS = opts.maxChars ?? 4000
  const chunks = []
  let cur = []
  let chars = 0
  const flush = () => {
    if (cur.length === 0) return
    const userMsgs = cur.filter((m) => m.role === 'user' && (m.src === 'user' || m.src === null))
    const raw = cur.map((m) => '[' + m.role + '] ' + m.text).join('\n')
    chunks.push({
      seq_start: cur[0].seq,
      seq_end: cur[cur.length - 1].seq,
      time_start: cur[0].time,
      time_end: cur[cur.length - 1].time,
      msg_count: cur.length,
      user_count: userMsgs.length,
      user_ratio: Number((userMsgs.length / cur.length).toFixed(3)),
      chars: raw.length,
      user_text: userMsgs.map((m) => m.text).join('\n---\n').slice(0, 2000),
      raw_text: raw,
    })
    cur = []
    chars = 0
  }
  for (const m of msgs) {
    const add = m.text.length + 10
    if (cur.length >= MAX_MSGS || (chars + add > MAX_CHARS && cur.length > 0)) flush()
    cur.push(m)
    chars += add
  }
  flush()
  return chunks
}

/** 处理一个会话：切块并写到 chunks/<session>.jsonl */
export function processSession(ledgerFile, outDir, sessionId) {
  const msgs = readLedger(ledgerFile)
  if (msgs.length === 0) return { sessionId, msgs: 0, chunks: 0 }
  const chunks = makeChunks(msgs)
  fs.mkdirSync(outDir, { recursive: true })
  const out = path.join(outDir, sessionId + '.jsonl')
  fs.writeFileSync(out, chunks.map((c) => JSON.stringify(c)).join('\n'), 'utf8')
  return { sessionId, msgs: msgs.length, chunks: chunks.length, out }
}