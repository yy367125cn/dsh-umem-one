// topic-state.mjs —— 话题状态机（实验性）
// 核心：维护「当前话题/阶段/待办/最近决策」的结构化状态，替代摘要
// 设计原则：状态是结构化的（可验证），不是 LLM 生成的（会编造）
import fs from 'node:fs'
import path from 'node:path'
import { embed as embedText, cosine } from './embed.mjs'

const STATE_FILE = (sessionId) => {
  const dir = path.join(process.env.DSH_HOME || (path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '..')), 'memory')
  const sid = sessionId ? String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) : 'default'
  return path.join(dir, 'topic-state-' + sid + '.json')
}

/** 读取当前状态（不存在则返回空结构） */
export function loadState(sessionId) {
  try {
    const f = STATE_FILE(sessionId)
    if (!fs.existsSync(f)) return emptyState()
    return JSON.parse(fs.readFileSync(f, 'utf8'))
  } catch { return emptyState() }
}

function emptyState() {
  return {
    topic: null,
    phase: null,
    todo: [],
    decisions: [],
    lastUpdate: null,
    turn: 0,
  }
}

/** 保存状态 */
export function saveState(st, sessionId) {
  try {
    const f = STATE_FILE(sessionId)
    fs.mkdirSync(path.dirname(f), { recursive: true })
    st.lastUpdate = new Date().toISOString()
    fs.writeFileSync(f, JSON.stringify(st, null, 2), 'utf8')
    return true
  } catch { return false }
}

/** 更新话题状态（增量合并）
 *  - topic 变了 → 记一条历史
 *  - decisions 追加（最多保留 10 条）
 *  - todo 覆盖（不是追加）
 */
export function updateState(patch, sessionId) {
  const st = loadState(sessionId)
  const prevTopic = st.topic
  // 记录工作区（用于跨工作区汇总）
  if (patch.workspace) st.workspace = String(patch.workspace).slice(0, 200)
  if (patch.topic !== undefined) st.topic = patch.topic
  if (patch.phase !== undefined) st.phase = patch.phase
  if (patch.todo !== undefined) {
    const next = Array.isArray(patch.todo) ? patch.todo.slice(0, 20) : []
    // 【校验】覆盖时检测「静默消失」的待办：旧有新无 → 记入 dropped
    const prev = st.todo || []
    const dropped = prev.filter((x) => !next.some((y) => String(y).trim() === String(x).trim()))
    if (dropped.length) {
      st.droppedTodo = st.droppedTodo || []
      st.droppedTodo.unshift({ items: dropped.slice(0, 5), at: new Date().toISOString() })
      st.droppedTodo = st.droppedTodo.slice(0, 10)
    } else if (next.length >= prev.length) {
      // 没有丢失且数量未减 → 说明模型这次带全了，清掉历史警告
      st.droppedTodo = []
    }
    st.todo = next
  }
  if (patch.decision !== undefined) {
    st.decisions = st.decisions || []
    st.decisions.unshift({
      text: String(patch.decision).slice(0, 200),
      at: new Date().toISOString(),
    })
    st.decisions = st.decisions.slice(0, 10)
  }
  // 记录更新间隔（自适应阈值用）
  if (st.lastUpdate) {
    const gapMin = Math.round((Date.now() - new Date(st.lastUpdate).getTime()) / 60000)
    if (gapMin > 0 && gapMin < 1440) {
      st.intervalHistory = st.intervalHistory || []
      st.intervalHistory.push(gapMin)
      st.intervalHistory = st.intervalHistory.slice(-20)
    }
  }
  st.turn = (st.turn || 0) + 1
  // 话题切换记录
  if (patch.topic !== undefined && prevTopic !== st.topic) {
    st.topicHistory = st.topicHistory || []
    if (prevTopic) st.topicHistory.unshift({ topic: prevTopic, endedAt: new Date().toISOString() })
    st.topicHistory = st.topicHistory.slice(0, 20)
  }
  saveState(st, sessionId)
  return st
}

/** 生成注入文本（紧凑，控制在 200 字内） */
export function renderState(st) {
  if (!st || !st.topic) return ''
  const lines = ['[话题] ' + st.topic]
  if (st.phase) lines.push('  阶段：' + st.phase)
  if (st.todo && st.todo.length) lines.push('  待办：' + st.todo.slice(0, 5).join(' / '))
  // 【校验提示】如果有未说明的待办消失，提醒模型
  if (st.droppedTodo && st.droppedTodo.length) {
    const d = st.droppedTodo[0]
    if (d && d.items && d.items.length) {
      const mins = d.at ? Math.round((Date.now() - new Date(d.at).getTime()) / 60000) : 0
      if (mins < 60) lines.push('  ⚠️ 待办变化：上轮有 ' + d.items.length + ' 项未标注（' + d.items.slice(0, 2).join('/') + '）已不在列表')
    }
  }
  if (st.decisions && st.decisions.length) lines.push('  最近决策：' + st.decisions[0].text)
  if (st.lastUpdate) {
    const ms = Date.now() - new Date(st.lastUpdate).getTime()
    const mins = Math.floor(ms / 60000)
    let ago
    if (mins < 1) ago = '刚刚'
    else if (mins < 60) ago = mins + ' 分钟前'
    else if (mins < 1440) ago = Math.floor(mins / 60) + ' 小时前'
    else ago = Math.floor(mins / 1440) + ' 天前'
    lines.push('  （' + ago + '更新，请自行判断是否还适用）')
  }
  return lines.join('\n')
}

/** 状态是否过期（超过 N 分钟没更新） */
/** 过期判断（默认极宽 24 小时——真正的判断交给模型，代码只防「几十年没更新」这种荒唐情况） */
export function isStale(st, mins = 1440) {
  if (!st || !st.lastUpdate) return true
  return Date.now() - new Date(st.lastUpdate).getTime() > mins * 60000
}

/** 自适应阈值：用最近更新间隔的中位数 × 3（会话节奏慢就放宽，快就收紧）
 *  没有历史时返回默认 1440（24h）
 */
export function adaptiveStaleMins(st) {
  if (!st || !st.intervalHistory || st.intervalHistory.length < 2) return 1440
  const arr = [...st.intervalHistory].sort((a, b) => a - b)
  const median = arr[Math.floor(arr.length / 2)]
  return Math.max(30, Math.round(median * 3))
}

/** 获取话题历史（最近 N 个） */
export function getTopicHistory(sessionId, limit = 5) {
  const st = loadState(sessionId)
  return (st.topicHistory || []).slice(0, limit)
}

/** 生成完整渲染（含历史，用于压缩后恢复） */
export function renderFull(sessionId) {
  const st = loadState(sessionId)
  if (!st || !st.topic) return ''
  const lines = [renderState(st)]
  const hist = (st.topicHistory || []).slice(0, 3)
  if (hist.length) {
    lines.push('  之前的话题：')
    for (const h of hist) lines.push('    · ' + String(h.topic).slice(0, 30))
  }
  return lines.join('\n')
}

/** 清空状态（测试用） */
export function clearState(sessionId) {
  try {
    const f = STATE_FILE(sessionId)
    if (fs.existsSync(f)) fs.unlinkSync(f)
    return true
  } catch { return false }
}


/** 话题相似度（字符 2-gram Jaccard，0-1）*/
export function topicSimilarity(a, b) {
  const A = new Set(); for (let i = 0; i + 2 <= String(a).length; i++) A.add(String(a).slice(i, i + 2))
  const B = new Set(); for (let i = 0; i + 2 <= String(b).length; i++) B.add(String(b).slice(i, i + 2))
  if (!A.size || !B.size) return 0
  let hit = 0; for (const x of A) if (B.has(x)) hit++
  return hit / Math.min(A.size, B.size)
}

/** 判断当前 query 是否「偏离」当前话题（滞后检测）
 *  - 低于阈值 → 返回 { lag: true, sim }，提示词用于注入
 *  - 注意：这是启发式，模型自己要有最终判断权
 */
export function detectTopicLag(query, st, threshold = 0.1) {
  if (!st || !st.topic) return { lag: false, reason: 'no-topic' }
  const raw = String(query || '')
  // 过滤系统消息（goal_round / 时钟快照 / 环境横幅 / 注入段）
  if (/^\s*\[?\s*(goal_round|goal|system|时钟快照|memory\])/i.test(raw)) return { lag: false, reason: 'system-msg' }
  if (raw.includes('当前工作区') || raw.includes('portable_environment_rules')) return { lag: false, reason: 'system-msg' }
  const q = raw.slice(0, 100)
  if (q.length < 6) return { lag: false, reason: 'too-short' }
  // 和 topic + phase + todo 都比一遍，取最高
  const texts = [st.topic, st.phase, ...(st.todo || []), ...(st.decisions || []).map((d) => d.text)].filter(Boolean)
  let best = 0
  for (const t of texts) best = Math.max(best, topicSimilarity(q, t))
  if (best < threshold) return { lag: true, sim: Number(best.toFixed(3)), prevTopic: st.topic }
  return { lag: false, sim: Number(best.toFixed(3)) }
}


/** 滞后检测（embedding 版，语义相似度）
 *  依赖 ../embed.mjs 的 128 维模型
 *  - cosine < threshold → lag（话题可能已切换）
 *  - 失败时返回 lag: false（fail-open，宁可漏报不误报）
 */
export function detectTopicLagByEmbedding(query, st, threshold = 0.25) {
  if (!st || !st.topic) return { lag: false, reason: 'no-topic' }
  const raw = String(query || '')
  // 过滤系统消息
  if (/^\s*\[?\s*(goal_round|goal|system|时钟快照|memory\])/i.test(raw)) return { lag: false, reason: 'system-msg' }
  if (raw.includes('当前工作区') || raw.includes('portable_environment_rules')) return { lag: false, reason: 'system-msg' }
  const q = raw.slice(0, 150)
  if (q.length < 6) return { lag: false, reason: 'too-short' }
  try {
    const embed = embedText
    const topicText = [st.topic, st.phase, ...(st.todo || [])].filter(Boolean).join(' ')
    if (!topicText) return { lag: false, reason: 'no-topic-text' }
    const qv = embed(q)
    const tv = embed(topicText)
    const cos = cosine(qv, tv)
    return { lag: cos < threshold, sim: Number(cos.toFixed(3)), prevTopic: st.topic }
  } catch (e) {
    return { lag: false, reason: 'embed-fail: ' + String(e).slice(0, 40) }
  }
}
