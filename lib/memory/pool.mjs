// pool.mjs —— 右链第三段：备洗池（tier 2 → 提升/删除）
// 恢复版（2026-12-08）：按 v3 的「复洗闭环」处理 tier 2
// 判据：quality 分 + 人工信号词 + 长度
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { classify as qualityScore } from './quality.mjs'

const HOME = () => process.env.DSH_HOME || (path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '..'))
const CHUNK_DB = () => path.join(HOME(), 'memory', 'chunks.db')

/** 处理备洗池（tier 2）
 *  - 高分（>= promoteAt）→ 升 tier 3（精选）
 *  - 低分 → 降 tier 1（删除）
 *  - 中间 → 留在 tier 2（等下次）
 *  返回 { processed, promoted, demoted, kept }
 */
export function processPool(opts = {}) {
  const limit = Math.max(1, Math.min(2000, opts.limit ?? 200))
  const promoteAt = Number(opts.promoteAt ?? 0.6)
  const demoteAt = Number(opts.demoteAt ?? 0.3)
  const db = new DatabaseSync(CHUNK_DB())
  const out = { processed: 0, promoted: 0, demoted: 0, kept: 0, error: null }
  try {
    const rows = db.prepare("SELECT id, user_text, raw_tail, user_ratio FROM chunks WHERE tier = 2 ORDER BY id DESC LIMIT ?").all(limit)
    const up = db.prepare("UPDATE chunks SET tier = ?, tier_reason = ? WHERE id = ?")
    for (const r of rows) {
      out.processed++
      const txt = String(r.user_text || '').trim()
      if (!txt) { up.run(1, 'pool-junk', r.id); out.demoted++; continue }
      // quality 打分（规则版，零成本）
      let q = 0
      try {
        const res = qualityScore(txt)
        q = Number(res?.score ?? res ?? 0.5)
        if (q > 1) q = q / 100
        if (!Number.isFinite(q)) q = 0.5
      } catch { q = 0.5 }
      if (q >= promoteAt) { up.run(3, 'pool-promoted', r.id); out.promoted++ }
      else if (q < demoteAt) { up.run(1, 'pool-junk', r.id); out.demoted++ }
      else { out.kept++ }
    }
  } catch (e) { out.error = String(e).slice(0, 200) }
  finally { try { db.close() } catch {} }
  return out
}

/** 统计 */
export function poolStats() {
  const db = new DatabaseSync(CHUNK_DB(), { readOnly: true })
  try {
    const t2 = db.prepare('SELECT COUNT(*) n FROM chunks WHERE tier=2').get().n
    const promoted = db.prepare("SELECT COUNT(*) n FROM chunks WHERE tier_reason='pool-promoted'").get().n
    const junk = db.prepare("SELECT COUNT(*) n FROM chunks WHERE tier_reason='pool-junk'").get().n
    return { tier2: t2, promoted, junk }
  } finally { try { db.close() } catch {} }
}