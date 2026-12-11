// sec.mjs —— 右链第五段：二次备选区（SEC）+ 回写 L3
// 图：FINE（精选池）→ SEC（二次备选）→ L3（记忆）
// 判据：tier_reason 反映复洗强度（pool-promoted 最可信）
// 回写：把 SEC 的 chunk 对应的 memories importance 提高
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'

const HOME = () => process.env.DSH_HOME || (path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '..'))
const CHUNK_DB = () => path.join(HOME(), 'memory', 'chunks.db')
const MEM_DB = () => path.join(HOME(), 'memory', 'memory.db')

// 复洗强度 → importance 权重
const WEIGHT = {
  'pool-promoted': 0.85,   // 经过备洗池复洗 → 最可信
  'quality-high': 0.7,     // quality 高分
  'recovered-ok': 0.6,     // 抢救回来的（低分但有人味）
}

/** 构建 SEC（二次备选）：tier 3 里复洗过的，标记并回写 importance
 *  返回 { scanned, marked, rewrote }
 */
export function buildSec(opts = {}) {
  const limit = Number(opts.limit ?? 2000)
  const cdb = new DatabaseSync(CHUNK_DB())
  const mdb = new DatabaseSync(MEM_DB())
  const out = { scanned: 0, marked: 0, rewrote: 0, error: null }
  try {
    // 1) 找出 tier 3 里复洗过的（pool-promoted / recovered-ok）
    const rows = cdb.prepare("SELECT id, tier_reason, user_text FROM chunks WHERE tier=3 AND tier_reason IN ('pool-promoted','recovered-ok','quality-high') ORDER BY id DESC LIMIT ?").all(limit)
    // 2) 标记（加 sec 后缀）
    const mark = cdb.prepare("UPDATE chunks SET tier_reason = ? WHERE id = ? AND tier_reason NOT LIKE '%+sec'" )
    // 3) 回写：找对应 memories（通过 chunk_memories 映射）
    const findMem = mdb.prepare("SELECT id, importance FROM memories WHERE title = ? AND source='chunk2mem' AND status='active'")
    const updImp = mdb.prepare("UPDATE memories SET importance = ? WHERE id = ?")
    for (const r of rows) {
      out.scanned++
      const reason = String(r.tier_reason || '')
      if (reason.endsWith('+sec')) continue
      // 标记
      try { mark.run(reason + '+sec', r.id); out.marked++ } catch {}
      // 回写 importance
      const w = WEIGHT[reason] ?? 0.65
      const title = String(r.user_text || '').slice(0, 40).replace(/\n/g, ' ')
      if (!title) continue
      const m = findMem.get(title)
      if (m && Number(m.importance) < w) {
        try { updImp.run(w, m.id); out.rewrote++ } catch {}
      }
    }
  } catch (e) { out.error = String(e).slice(0, 200) }
  finally { try { cdb.close() } catch {} try { mdb.close() } catch {} }
  return out
}

/** 统计 */
export function secStats() {
  const cdb = new DatabaseSync(CHUNK_DB(), { readOnly: true })
  const mdb = new DatabaseSync(MEM_DB(), { readOnly: true })
  try {
    const sec = cdb.prepare("SELECT COUNT(*) n FROM chunks WHERE tier=3 AND tier_reason LIKE '%+sec'").get().n
    const tier3 = cdb.prepare('SELECT COUNT(*) n FROM chunks WHERE tier=3').get().n
    const impDist = mdb.prepare("SELECT ROUND(importance,1) i, COUNT(*) n FROM memories WHERE source='chunk2mem' AND status='active' GROUP BY i ORDER BY i DESC LIMIT 5").all()
    return { tier3, sec, pending: tier3 - sec, importanceDist: impDist }
  } finally { try { cdb.close() } catch {} try { mdb.close() } catch {} }
}