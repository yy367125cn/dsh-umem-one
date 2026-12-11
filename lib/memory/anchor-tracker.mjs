// anchor-tracker.mjs —— 锚点追踪（工具调用 → 已验证事实）
// 核心：模型每读/写/搜一个文件，就记一条锚点（不靠模型自觉，靠事件）
import fs from 'node:fs'
import path from 'node:path'

const STATE_FILE = (sid) => path.join(process.env.DSH_HOME || (path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '..')), 'memory', 'anchors-' + String(sid || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) + '.json')

const FILE_TOOLS = new Set(['read', 'write', 'edit', 'glob', 'grep'])

/** 从 tool/call 事件提取锚点（返回 null = 不是文件类操作） */
export function extractAnchor(event) {
  // 支持两种事件：
  // - tool/call（直接调用，run_code 之外）
  // - tool/ptc-dispatch（run_code 内部调 tools.xxx）
  if (!event) return null
  const t = String(event.type || '')
  if (t !== 'tool/call' && t !== 'tool/ptc-dispatch') return null
  // 兼容两种结构：{name, arguments} 或 {data: {name, arguments}}
  const d = event.data || event
  const name = String(d.name || event.name || '')
  if (!FILE_TOOLS.has(name)) return null
  const args = d.arguments || event.arguments || {}
  const fp = String(args.file_path || args.path || args.pattern || '')
  if (!fp) return null
  // glob 的 pattern 不是路径
  const kind = name === 'glob' ? 'pattern' : 'path'
  return {
    kind,
    tool: name,
    value: fp.slice(0, 300),
    at: new Date().toISOString(),
  }
}

/** 追加锚点（最多保留 30 条，按时间倒序） */
export function addAnchor(sid, anchor) {
  if (!anchor) return
  try {
    const f = STATE_FILE(sid)
    let st = { anchors: [] }
    try { st = JSON.parse(fs.readFileSync(f, 'utf8')) } catch { /* 首次 */ }
    st.anchors = st.anchors || []
    // 去重（同 value + kind 的更新而不是重复）
    st.anchors = st.anchors.filter((a) => !(a.kind === anchor.kind && a.value === anchor.value))
    st.anchors.unshift(anchor)
    st.anchors = st.anchors.slice(0, 30)
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, JSON.stringify(st, null, 2), 'utf8')
  } catch { /* ignore */ }
}

/** 读锚点（最新 N 条） */
export function getAnchors(sid, limit = 8) {
  try {
    const f = STATE_FILE(sid)
    if (!fs.existsSync(f)) return []
    const st = JSON.parse(fs.readFileSync(f, 'utf8'))
    return (st.anchors || []).slice(0, limit)
  } catch { return [] }
}

/** 渲染锚点注入文本（紧凑） */
export function renderAnchors(sid, limit = 6) {
  const arr = getAnchors(sid, limit)
  if (!arr.length) return ''
  const lines = ['[锚点] 最近验证过的（清单外的路径/文件必须先查，禁止按名字猜）']
  for (const a of arr) {
    const short = String(a.value).split(/[\\/]/).pop() || a.value
    lines.push('  · ' + a.tool + ': ' + String(short).slice(0, 50) + '（' + fmtAge(a.at) + '）')
  }
  return lines.join('\n')
}

function fmtAge(iso) {
  try {
    const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
    if (mins < 1) return '刚刚'
    if (mins < 60) return mins + ' 分钟前'
    if (mins < 1440) return Math.floor(mins / 60) + ' 小时前'
    return Math.floor(mins / 1440) + ' 天前'
  } catch { return '?' }
}