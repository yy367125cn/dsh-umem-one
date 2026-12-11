// workspace-summary.mjs —— 跨工作区概况
// 从所有 topic-state-*.json 聚合出「每个工作区在做什么」
import fs from 'node:fs'
import path from 'node:path'

const MEM_DIR = () => path.join(process.env.DSH_HOME || (path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '..')), 'memory')

/** 扫描所有 topic-state 文件，返回按工作区分组的最新话题 */
export function collectWorkspaces() {
  const dir = MEM_DIR()
  let files = []
  try { files = fs.readdirSync(dir).filter((f) => f.startsWith('topic-state-') && f.endsWith('.json')) } catch { return [] }
  const byWs = new Map()  // workspace -> { topic, phase, updatedAt, turn, sid }
  for (const f of files) {
    try {
      const st = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
      if (!st || !st.topic) continue
      const ws = String(st.workspace || '(未知工作区)')
      const ts = st.lastUpdate ? new Date(st.lastUpdate).getTime() : 0
      const prev = byWs.get(ws)
      if (!prev || ts > prev.ts) {
        byWs.set(ws, { workspace: ws, topic: st.topic, phase: st.phase, updatedAt: st.lastUpdate, ts, turn: st.turn || 0, sid: f.replace(/^topic-state-|\.json$/g, '') })
      }
    } catch { /* skip */ }
  }
  return [...byWs.values()].sort((a, b) => b.ts - a.ts)
}

/** 生成注入文本（紧凑）
 *  - 当前工作区排第一（标「当前」）
 *  - 其他工作区只列 topic + 多久前
 */
export function renderWorkspaces(currentWs, maxItems = 5) {
  const list = collectWorkspaces()
  if (!list.length) return ''
  const lines = ['[工作区概况]']
  const cur = String(currentWs || '')
  let shown = 0
  for (const w of list) {
    if (shown >= maxItems) break
    const isCur = cur && w.workspace.startsWith(cur.slice(0, 30))
    const age = w.updatedAt ? fmtAge(w.updatedAt) : '?'
    const name = shortWs(w.workspace)
    lines.push('  ' + (isCur ? '★ ' : '· ') + name + '：' + String(w.topic).slice(0, 30) + '（' + age + '）')
    shown++
  }
  if (list.length > maxItems) lines.push('  ...还有 ' + (list.length - maxItems) + ' 个工作区')
  return lines.length > 1 ? lines.join('\n') : ''
}

function shortWs(ws) {
  const s = String(ws || '')
  const parts = s.split(/[\\/]/).filter(Boolean)
  return parts.length ? parts[parts.length - 1].slice(0, 20) : s.slice(0, 20)
}

function fmtAge(iso) {
  try {
    const ms = Date.now() - new Date(iso).getTime()
    const mins = Math.floor(ms / 60000)
    if (mins < 1) return '刚刚'
    if (mins < 60) return mins + ' 分钟前'
    if (mins < 1440) return Math.floor(mins / 60) + ' 小时前'
    return Math.floor(mins / 1440) + ' 天前'
  } catch { return '?' }
}