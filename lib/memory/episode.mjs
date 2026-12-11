// episode.mjs —— 对话叙事层（v3 缺的那层）
// 核心：从结构化数据聚合「这个对话经历过什么」，不靠 LLM 编造
// 数据源：topic-state（topicHistory + decisions）+ memories 的 session 记忆
import fs from 'node:fs'
import path from 'node:path'

const MEM = () => path.join(process.env.DSH_HOME || (path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '..')), 'memory')
const EPISODE_FILE = (sid) => path.join(MEM(), 'episode-' + String(sid || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) + '.json')

/** 读取 episode（不存在返回 null） */
export function loadEpisode(sessionId) {
  try {
    const f = EPISODE_FILE(sessionId)
    if (!fs.existsSync(f)) return null
    return JSON.parse(fs.readFileSync(f, 'utf8'))
  } catch { return null }
}

/** 保存 episode */
export function saveEpisode(sessionId, ep) {
  try {
    const f = EPISODE_FILE(sessionId)
    fs.mkdirSync(path.dirname(f), { recursive: true })
    ep.updatedAt = new Date().toISOString()
    fs.writeFileSync(f, JSON.stringify(ep, null, 2), 'utf8')
    return true
  } catch { return false }
}

/** 从 topic-state + session 记忆生成 episode
 *  - topics: 从 topicHistory（话题切换记录）
 *  - decisions: 从 topic-state 的 decisions
 *  - 时间跨度: 从 firstSeen
 */
export function buildEpisode(sessionId, topicState, memories) {
  const now = new Date().toISOString()
  const ep = loadEpisode(sessionId) || {
    sessionId,
    startedAt: null,
    topics: [],
    decisions: [],
    outcomes: [],
    rounds: 0,
  }
  // 1) 话题历史
  if (topicState && topicState.topic) {
    const cur = { topic: String(topicState.topic).slice(0, 60), from: topicState.lastUpdate || now, to: null }
    if (!ep.topics.length) {
      ep.topics.push(cur)
      ep.startedAt = cur.from
    } else {
      const last = ep.topics[ep.topics.length - 1]
      if (last.topic !== cur.topic) {
        // 话题变了：结束上一个，开新的
        last.to = cur.from
        ep.topics.push(cur)
      }
    }
    ep.topics = ep.topics.slice(-20)
  }
  // 2) 决策（合并去重）
  if (topicState && Array.isArray(topicState.decisions)) {
    const seen = new Set(ep.decisions.map((d) => String(d.text).slice(0, 40)))
    for (const d of topicState.decisions) {
      const key = String(d.text).slice(0, 40)
      if (seen.has(key)) continue
      seen.add(key)
      ep.decisions.push({ text: String(d.text).slice(0, 120), at: d.at })
    }
    ep.decisions = ep.decisions.slice(-15)
  }
  // 3) 轮次
  ep.rounds = Math.max(ep.rounds || 0, topicState?.turn || 0)
  ep.updatedAt = now
  return ep
}

/** 渲染 episode（给注入用，紧凑）
 *  格式：
 *  [episode] 本对话经历（3 个话题，1 天）
 *    ① 话题A（12-07 23:00 → 01:00）
 *    ② 话题B（01:00 → 现在）
 *    最近决策：...
 */
export function renderEpisode(ep, maxTopics = 4) {
  if (!ep || !ep.topics || !ep.topics.length) return ''
  const lines = []
  const span = ep.startedAt ? fmtSpan(ep.startedAt) : '?'
  lines.push('[episode] 本对话经历（' + ep.topics.length + ' 个话题，' + span + '）')
  const shown = ep.topics.slice(-maxTopics)
  for (let i = 0; i < shown.length; i++) {
    const t = shown[i]
    const from = fmtTime(t.from)
    const to = t.to ? fmtTime(t.to) : '现在'
    lines.push('  ' + (i + 1) + '. ' + String(t.topic).slice(0, 40) + '（' + from + ' → ' + to + '）')
  }
  if (ep.topics.length > maxTopics) lines.push('  （还有 ' + (ep.topics.length - maxTopics) + ' 个早期话题）')
  if (ep.decisions && ep.decisions.length) {
    lines.push('  最近决策：' + String(ep.decisions[ep.decisions.length - 1].text).slice(0, 60))
  }
  return lines.join('\n')
}

function fmtTime(iso) {
  try {
    const d = new Date(iso)
    return (d.getMonth() + 1) + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
  } catch { return '?' }
}

function fmtSpan(iso) {
  try {
    const ms = Date.now() - new Date(iso).getTime()
    const hrs = Math.floor(ms / 3600000)
    if (hrs < 1) return Math.floor(ms / 60000) + ' 分钟'
    if (hrs < 24) return hrs + ' 小时'
    return Math.floor(hrs / 24) + ' 天'
  } catch { return '?' }
}
/** 渲染 worklog 类 episode（常驻，紧凑） */
export function renderWorklog(ep, maxStages = 6) {
  if (!ep || !ep.stages || !ep.stages.length) return ''
  const lines = ['[project] 本对话工作履历（' + (ep.rounds || 0) + ' 轮，' + ep.stages.length + ' 个阶段）']
  const shown = ep.stages.slice(-maxStages)
  for (const s of shown) lines.push('  · 轮 ' + s.from + '-' + s.to + '：' + String(s.title).slice(0, 70))
  if (ep.stages.length > maxStages) lines.push('  （还有 ' + (ep.stages.length - maxStages) + ' 个早期阶段）')
  if (ep.current) lines.push('  当前：' + String(ep.current).slice(0, 60))
  if (ep.next) lines.push('  下一步：' + String(ep.next).slice(0, 60))
  return lines.join('\n')
}