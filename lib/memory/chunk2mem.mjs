// chunk2mem.mjs —— 右链第二段：chunk → 记忆
// 恢复版（2026-12-08）：从 chunks.db 的 tier 3 提取用户原话，转成 memories
// 去重：chunk_memories 表记录已处理的 chunk_id
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'

const HOME = () => process.env.DSH_HOME || (path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '..'))
const CHUNK_DB = () => path.join(HOME(), 'memory', 'chunks.db')
const MEM_DB = () => path.join(HOME(), 'memory', 'memory.db')

/** 把 tier 3 的 chunk 转成 memories（增量）
 *  opts: { limit, minImportance }
 *  返回 { processed, inserted, skipped }
 */
export function chunk2mem(opts = {}) {
  const limit = Math.max(1, Math.min(5000, opts.limit ?? 500))
  const cdb = new DatabaseSync(CHUNK_DB(), { readOnly: true })
  let mdb
  try { mdb = new DatabaseSync(MEM_DB()) } catch (e) { return { error: String(e) } }
  const out = { processed: 0, inserted: 0, skipped: 0, error: null }
  try {
    // 已处理过的 chunk_id
    const done = new Set(mdb.prepare('SELECT chunk_id FROM chunk_memories').all().map((r) => Number(r.chunk_id)))
    // 候选：tier 3（精选用户原话）
    const rows = cdb.prepare("SELECT id, session_id, seq_start, user_text, tier_reason FROM chunks WHERE tier = 3 ORDER BY id DESC LIMIT ?").all(limit * 3)
    const insMem = mdb.prepare("INSERT INTO memories (session_id, scope, kind, layer, title, body, status, source, importance, created_at, last_used, use_count) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
    const insMap = mdb.prepare('INSERT INTO chunk_memories (chunk_id, session_id, title, body, scene, importance, status, created_at) VALUES (?,?,?,?,?,?,?,?)')
    const now = new Date().toISOString()
    for (const r of rows) {
      if (out.inserted >= limit) break
      out.processed++
      if (done.has(Number(r.id))) { out.skipped++; continue }
      const txt = String(r.user_text || '').trim()
      if (!txt || txt.length < 6) { out.skipped++; continue }
      // 标题 = 前 40 字（原话，不概括）
      const title = txt.slice(0, 40).replace(/\n/g, ' ')
      const body = txt.slice(0, 1000)
      // 去重：同 title 不重复
      const ex = mdb.prepare("SELECT id FROM memories WHERE title=? AND status='active'").get(title)
      if (ex) { out.skipped++; continue }
      try {
        const res = insMem.run(String(r.session_id || ''), 'session', 'memory', 'log', title, body, 'active', 'chunk2mem', 0.65, now, now, 0)
        insMap.run(Number(r.id), String(r.session_id || ''), title, body, 'chat', 0.65, 'active', now)
        out.inserted++
      } catch (e) { out.error = String(e).slice(0, 100) }
    }
  } catch (e) { out.error = String(e).slice(0, 200) }
  finally { try { cdb.close() } catch {} try { mdb.close() } catch {} }
  return out
}

/** 统计：还有多少 tier 3 没转 */
export function chunk2memStats() {
  const cdb = new DatabaseSync(CHUNK_DB(), { readOnly: true })
  const mdb = new DatabaseSync(MEM_DB(), { readOnly: true })
  try {
    const total = cdb.prepare('SELECT COUNT(*) n FROM chunks WHERE tier=3').get().n
    const done = mdb.prepare('SELECT COUNT(*) n FROM chunk_memories').get().n
    return { tier3: total, mapped: done, pending: Math.max(0, total - done) }
  } finally { try { cdb.close() } catch {} try { mdb.close() } catch {} }
}