// auto_ingest.mjs —— 右链自动链（2026-12-08 恢复版）
// 账本 → chunker 切块 → 入库 → prescreen 分档 → pool → chunk2mem
// 增量：跳过已入库的 seq 范围
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { processSession } from './chunker.mjs'
import { classify } from './prescreen.mjs'
import { processPool } from './pool.mjs'
import { chunk2mem } from './chunk2mem.mjs'
import { buildSec } from './sec.mjs'
import { embed as embedText } from './embed.mjs'
import { embedX } from './embed-xling.mjs'

/** 2026-12-14 补：chunks.db 建表（原包全缺 CREATE TABLE，真机 chunks.db 从未存在 → 原话通道空转）
 *  表 + FTS(trigram) + 触发器 + 两列向量（embedding 中文 / embedding_xling 跨语言） */
function ensureChunksSchema(db) {
  try {
    db.exec("CREATE TABLE IF NOT EXISTS chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL DEFAULT '', seq_start INTEGER NOT NULL DEFAULT 0, seq_end INTEGER NOT NULL DEFAULT 0, user_text TEXT NOT NULL DEFAULT '', raw_tail TEXT NOT NULL DEFAULT '', user_ratio REAL NOT NULL DEFAULT 0, tier INTEGER NOT NULL DEFAULT 0, tier_reason TEXT NOT NULL DEFAULT '', embedding BLOB, embedding_xling BLOB)")
    const cols = new Set(db.prepare('PRAGMA table_info(chunks)').all().map((r) => r.name))
    if (!cols.has('embedding')) db.exec('ALTER TABLE chunks ADD COLUMN embedding BLOB')
    if (!cols.has('embedding_xling')) db.exec('ALTER TABLE chunks ADD COLUMN embedding_xling BLOB')
    db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(user_text, raw_tail, content='chunks', content_rowid='id', tokenize='trigram')")
    db.exec("CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN INSERT INTO chunks_fts(rowid, user_text, raw_tail) VALUES (new.id, new.user_text, new.raw_tail); END")
    db.exec("CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN INSERT INTO chunks_fts(chunks_fts, rowid, user_text, raw_tail) VALUES ('delete', old.id, old.user_text, old.raw_tail); END")
    db.exec("CREATE TRIGGER IF NOT EXISTS chunks_au AFTER UPDATE ON chunks WHEN OLD.user_text IS NOT NEW.user_text OR OLD.raw_tail IS NOT NEW.raw_tail BEGIN INSERT INTO chunks_fts(chunks_fts, rowid, user_text, raw_tail) VALUES ('delete', old.id, old.user_text, old.raw_tail); INSERT INTO chunks_fts(rowid, user_text, raw_tail) VALUES (new.id, new.user_text, new.raw_tail); END")
  } catch { /* ignore */ }
}

function isEnoughEnglish(text) {
  let letters = 0, cjk = 0
  for (const ch of String(text || '')) {
    if (/[a-zA-Z]/.test(ch)) letters += 1
    else if (/[\u4e00-\u9fa5]/.test(ch)) cjk += 1
  }
  return letters > cjk && letters >= 2
}

const HOME = () => process.env.DSH_HOME || (path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '..'))
const SESSIONS = () => path.join(HOME(), 'sessions')
const CHUNKS_DIR = () => path.join(HOME(), 'memory', 'chunks')
const CHUNK_DB = () => path.join(HOME(), 'memory', 'chunks.db')

/** 找所有账本文件 */
export function findLedgers() {
  const out = []
  const walk = (dir, depth) => {
    if (depth > 2) return
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p, depth + 1)
      else if (e.name.endsWith('.jsonl.zstd')) out.push(p)
    }
  }
  walk(SESSIONS(), 0)
  return out
}

/** 入库：jsonl → chunks.db（带 prescreen 分档） */
export function ingestJsonl(jsonlPath, sessionId) {
  const db = new DatabaseSync(CHUNK_DB())
  const out = { sessionId, read: 0, inserted: 0, skipped: 0, error: null }
  try {
    ensureChunksSchema(db)
    const lines = fs.readFileSync(jsonlPath, 'utf8').split('\n').filter(Boolean)
    out.read = lines.length
    // 已入库的 seq（粗判：同 session 的最大 seq）
    const maxRow = db.prepare('SELECT MAX(seq_end) mx FROM chunks WHERE session_id=?').get(sessionId)
    const maxSeq = Number(maxRow?.mx || 0)
    const ins = db.prepare('INSERT INTO chunks (session_id, seq_start, seq_end, user_text, raw_tail, user_ratio, tier, tier_reason) VALUES (?,?,?,?,?,?,?,?)')
    const upd = db.prepare('UPDATE chunks SET embedding=?, embedding_xling=? WHERE id=?')
    for (const ln of lines) {
      const c = JSON.parse(ln)
      if (Number(c.seq_start) <= maxSeq) { out.skipped++; continue }
      const cls = classify(c)
      const r = ins.run(sessionId, Number(c.seq_start), Number(c.seq_end), String(c.user_text || ''), String(c.raw_text || ''), Number(c.user_ratio || 0), Number(cls.tier ?? 0), String(cls.reason || 'rule'))
      // 2026-12-14：给 chunk 写向量（原本谁都不写 chunks.embedding，searchChunks 的向量重排空转）
      try {
        const id = Number(r.lastInsertRowid)
        const txt = (String(c.user_text || '') + ' ' + String(c.raw_text || '')).slice(0, 300)
        let emb = null, embX = null
        try { const v = embedText(txt); emb = Buffer.from(v.buffer, v.byteOffset, v.byteLength) } catch { /* ignore */ }
        try { if (isEnoughEnglish(txt)) { const v = embedX(txt, 160); embX = Buffer.from(v.buffer, v.byteOffset, v.byteLength) } } catch { /* ignore */ }
        if (emb || embX) upd.run(emb, embX, id)
      } catch { /* ignore */ }
      out.inserted++
    }
  } catch (e) { out.error = String(e).slice(0, 200) }
  finally { try { db.close() } catch {} }
  return out
}

/** 跑一次完整链 */
export function runIngest(opts = {}) {
  const limit = Number(opts.limit ?? 20)
  const ledgers = findLedgers()
  const result = { ledgers: ledgers.length, sessions: 0, chunks: 0, inserted: 0, pool: null, c2m: null, errors: [] }
  for (const lp of ledgers.slice(0, limit)) {
    const sid = path.basename(path.dirname(lp))
    try {
      // 1) 切块
      const r = processSession(lp, CHUNKS_DIR(), sid)
      if (!r.chunks) continue
      result.sessions++
      result.chunks += r.chunks
      // 2) 入库
      const ing = ingestJsonl(r.out, sid)
      result.inserted += ing.inserted || 0
      if (ing.error) result.errors.push(sid.slice(0, 20) + ': ' + ing.error)
    } catch (e) { result.errors.push(sid.slice(0, 20) + ': ' + String(e).slice(0, 80)) }
  }
  // 3) pool 处理
  try { result.pool = processPool({ limit: 200 }) } catch (e) { result.errors.push('pool: ' + String(e).slice(0, 80)) }
  // 4) chunk2mem
  try { result.c2m = chunk2mem({ limit: 200 }) } catch (e) { result.errors.push('c2m: ' + String(e).slice(0, 80)) }
  // 5) SEC（二次备选 + 回写 L3）
  try { result.sec = buildSec({ limit: 500 }) } catch (e) { result.errors.push('sec: ' + String(e).slice(0, 80)) }
  return result
}