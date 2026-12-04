// dsh-memory —— 上下文-记忆一体化 · 记忆层（M1/M2/M3 最小版）
// 作用域：global（跨会话）/ session（当前对话）。
// 注入：systemPrompt.context（短横幅，不进历史）；压缩后重注入；工具自主写入。
const HERE = path.dirname(fileURLToPath(import.meta.url))
import { defineTool } from '@deepseek-ai/dsh-tools'
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, openSync, closeSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { zstdDecompressSync } from 'node:zlib'
import { classify as qualityScore } from './memory/quality.mjs'
import { distillWindow, memoryCurve, archiveStale, saveSnapshot, listSnapshots, loadSnapshot, deleteSnapshot, storeEntities, searchEntities, searchConversations, selflearnConfig, scanConflicts } from './memory/core.mjs'
import { trustWorkspace, loadTrust, isTrusted, openMemoryDb, closeMemoryDb, storeDir, memoryHome, writeMemory, searchMemories, timeline, expandLinks, cutLink, forgetMemory, purgeMemories, promoteMemories, compactionStatus, archivableCount, backupDaily, dreamOnce, upsertDirection, latestDirection, scanCandidates, promoteCandidates, decayCandidates, topicDrift, exportAll, stats } from './memory/core.mjs'

const MAX_RECALL_CHARS = 500
// 五档记忆强度（2026-12-01 用户需求）：off/low/high/max/ultra
const LEVELS = ['off', 'low', 'high', 'max', 'ultra']
const LEVEL_SET = new Set(LEVELS)
const LEVEL_PROFILE = {
  // distillTurns：窗口蒸馏间隔（0=不蒸馏）；showStrength：横幅是否显示鲜活度
  // 写入速度不应是"高级档特权"——默认 high 就给正常速度（4 轮）；档位主要控制召回强度
  // 蒸馏间隔（2026-12-02 调整：更勤，加强记忆）
  off:   { topK: 0, maxChars: 0, auto: false, timeline: false, flash: false, distillTurns: 0, showStrength: false },
  low:   { topK: 2, maxChars: 300, auto: false, timeline: false, flash: false, distillTurns: 6, showStrength: false },
  high:  { topK: 4, maxChars: 500, auto: false, timeline: true, flash: true, distillTurns: 3, showStrength: true },
  max:   { topK: 6, maxChars: 700, auto: true, timeline: true, flash: true, distillTurns: 2, showStrength: true },
  ultra: { topK: 8, maxChars: 900, auto: true, timeline: true, flash: true, distillTurns: 1, showStrength: true },
}
function levelProfile(level) { return LEVEL_PROFILE[level] ?? LEVEL_PROFILE.high }
// 兼容旧 settings：auto = high
function normalizeLevel(v) { return v === 'auto' ? 'high' : (LEVEL_SET.has(v) ? v : 'high') }

function homeDir() {
  if (process.env.DSH_HOME) return process.env.DSH_HOME
  const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
  return path.resolve(here, '..', '..')
}

function settingsFile() {
  return path.join(homeDir(), 'memory', 'settings.json')
}

function loadSettings() {
  try {
    const raw = JSON.parse(readFileSync(settingsFile(), 'utf8'))
    // 保留 store（当前库）——否则 mtime 重载后切库状态丢失
    return { mode: normalizeLevel(raw.mode), sessions: raw.sessions ?? {}, store: raw.store ?? 'default', globalScope: raw.globalScope === true }
  } catch {
    return { mode: 'high', sessions: {} }
  }
}
// ★ 档位设置放在模块级：levelFor() 是模块级函数，必须能读到它。
//   refreshSettings() 按 mtime 重读 —— panel 插件在外部写 settings.json 后，切档即时生效、无需重启。
let settings = { mode: 'high', sessions: {} }
let settingsMtime = -1
function refreshSettings() {
  try {
    const m = statSync(settingsFile()).mtimeMs
    if (m !== settingsMtime) {
      settings = loadSettings()
      settingsMtime = m
    }
  } catch { /* 文件不存在时保持内存值 */ }
}

/** 记忆库 store 管理（存档/换挡）：home/memory/stores/<name>/memory.db */
function listStores() {
  const base = path.join(memoryHome(), 'stores')
  try {
    return readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  } catch { return [] }
}

function currentStore() {
  return settings.store ?? 'default'
}

function openStore(name) {
  const dir = name === 'default' ? memoryHome() : storeDir(name)
  mkdirSync(dir, { recursive: true })
  closeMemoryDb()
  openMemoryDb(path.join(dir, 'memory.db'))
  settings = { ...settings, store: name }
  saveSettings(settings)
  return path.join(dir, 'memory.db')
}

function levelFor(sessionId) {
  refreshSettings()
  const sid = String(sessionId ?? '')
  const over = settings.sessions?.[sid]
  if (over && LEVEL_SET.has(over)) return over
  return settings.mode
}

function saveSettings(s) {
  mkdirSync(path.dirname(settingsFile()), { recursive: true })
  writeFileSync(settingsFile(), JSON.stringify(s, null, 2) + '\n', 'utf8')
}

/** 最近 N 条真人用户消息（跳过注入），用于合并检索 query。 */
function recentUserMessages(agent, n = 3) {
  try {
    const evs = agent.session.snapshotEvents()
    const out = []
    let firstSeq = null
    for (let i = evs.length - 1; i >= 0 && out.length < n; i -= 1) {
      const e = evs[i]
      if (e.type !== 'user/message') continue
      if (e.data?.source?.kind !== 'user') continue
      const text = (e.data?.content ?? []).map((b) => b.text ?? '').join('').trim()
      if (text.length === 0) continue
      out.push(text)
      firstSeq = e.seq
    }
    if (out.length === 0) return null
    return { seq: firstSeq, text: out.reverse().join(' ') }
  } catch { /* 冷会话无快照 */ }
  return null
}

/**
 * 上下文占用比例（混合口径，2026-12-01 修正）：
 *  - 锚：上一轮 assistant/message 的真实 usage（滞后一轮，但准确）；
 *  - 增量：本轮新增的估算（字符/3.5，中文偏低但只看增量误差小）；
 *  - 用户报告：tokenMeter 中文低估 39.2%，纯估算会把 80% 档推到 112% → 永不触发。
 */
const COMPACT_LIMIT = 678464
function contextRatio(agent) {
  try {
    const evs = agent.session.snapshotEvents()
    let lastUsage = 0
    let charsAfter = 0
    let foundUsage = false
    // 从后往前：找到最近一条带 usage 的 assistant/message，累计其后的新增字符
    for (let i = evs.length - 1; i >= 0; i -= 1) {
      const e = evs[i]
      if (!foundUsage && e.type === 'assistant/message') {
        const u = e.data?.usage
        if (u && (u.inputTokens || u.cacheReadTokens)) {
          lastUsage = Number(u.inputTokens ?? 0) + Number(u.cacheReadTokens ?? 0) + Number(u.cacheWriteTokens ?? 0)
          foundUsage = true
          continue
        }
      }
      if (foundUsage) {
        // 这条 usage 之后的新增内容（估算）
        const c = e.data?.content ?? e.data?.message?.content ?? []
        if (Array.isArray(c)) for (const b of c) if (typeof b?.text === 'string') charsAfter += b.text.length
        else if (typeof e.data?.text === 'string') charsAfter += e.data.text.length
      }
    }
    if (!foundUsage) {
      // 从未有真实 usage（首轮）：退化为全量估算（偏高保守）
      let chars = 0
      for (const e of evs) {
        const c = e.data?.content ?? e.data?.message?.content ?? []
        if (Array.isArray(c)) for (const b of c) if (typeof b?.text === 'string') chars += b.text.length
      }
      return Math.min(1, (chars / 3.5) / COMPACT_LIMIT)
    }
    const estimate = lastUsage + charsAfter / 3.5
    return Math.min(1.2, estimate / COMPACT_LIMIT)
  } catch { return 0 }
}

function clip(s, n) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n) + '…' : t
}

/** 写入关键词：命中时提示模型“这轮可能值得记下来”，不强制写。 */
const WRITE_KEYWORDS = ['记住', '以后', '别再', '偏好', '约定', '决定', '不要', '必须', '下次', '提醒我']

function hitWriteKeyword(text) {
  const t = String(text ?? '')
  return WRITE_KEYWORDS.some((k) => t.includes(k))
}

/** 把“今天/昨天/刚才/上次/最近 N 天”解析成时间范围（本地时区）。 */
function parseTimeRange(text, now = new Date()) {
  const t = String(text ?? '')
  const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
  if (t.includes('今天') || t.includes('今日')) return { since: startOfDay(now).toISOString(), until: null, label: '今天' }
  if (t.includes('昨天') || t.includes('昨日')) {
    const s = startOfDay(now); s.setDate(s.getDate() - 1)
    const u = new Date(s); u.setDate(u.getDate() + 1)
    return { since: s.toISOString(), until: u.toISOString(), label: '昨天' }
  }
  if (t.includes('刚才') || t.includes('刚刚')) return { since: new Date(now.getTime() - 2 * 3600e3).toISOString(), until: null, label: '刚才' }
  if (t.includes('上次') || t.includes('上一次')) return { since: new Date(now.getTime() - 7 * 86400000).toISOString(), until: null, label: '上次' }
  const mm = t.match(/最近\s*(\d+)\s*(天|小时|周)/)
  if (mm) {
    const n = Number(mm[1]); const unit = mm[2]
    const ms = unit === '小时' ? 3600e3 : unit === '周' ? 7 * 86400000 : 86400000
    return { since: new Date(now.getTime() - n * ms).toISOString(), until: null, label: '最近' + n + unit }
  }
  return null
}

const textOut = () => ({
  schema: { type: 'string' },
  render(_args, value) {
    return [{ type: 'text', text: String(value) }]
  },
})

/** 压缩存档：把被替换区间的原文节选写到 memory/archives，供事后回查。 */
/** 从会话账本文件（磁盘 zstd 帧）读指定 seq 区间的事件（压缩后快照已被替换，快照里读不到）。 */
function readLedgerEvents(session, range) {
  try {
    const root = path.join(homeDir(), 'sessions')
    let dir = ''
    const walk = (d, depth) => {
      if (dir || depth > 3) return
      let entries = []
      try { entries = readdirSync(d, { withFileTypes: true }) } catch { return }
      for (const e of entries) {
        if (!e.isDirectory()) continue
        const p = path.join(d, e.name)
        if (e.name === String(session.id)) { dir = p; return }
        walk(p, depth + 1)
        if (dir) return
      }
    }
    walk(root, 0)
    if (!dir) return []
    const file = path.join(dir, 'session.v4.jsonl.zstd')
    if (!existsSync(file)) return []
    const buf = readFileSync(file)
    const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
    const offs = []
    let at = 0
    for (;;) {
      const k = buf.indexOf(magic, at)
      if (k < 0) break
      offs.push(k)
      at = k + 4
    }
    const out = []
    for (let n = 0; n < offs.length; n += 1) {
      const s = offs[n]
      const e = n + 1 < offs.length ? offs[n + 1] : buf.length
      let t = ''
      try { t = zstdDecompressSync(buf.subarray(s, e)).toString('utf8') } catch { continue }
      for (const line of t.split('\n')) {
        if (!line.trim()) continue
        try {
          const ev = JSON.parse(line)
          if (typeof ev.seq === 'number' && ev.seq >= range.start && ev.seq <= range.end) out.push(ev)
        } catch { /* ignore */ }
      }
    }
    return out
  } catch (e) {
    return []
  }
}

function archiveCompactedRange(session, range, summaryText) {
  try {
    let evs = session.snapshotEvents()
    const inRange = (e) => typeof e.seq === 'number' && e.seq >= range.start && e.seq <= range.end
    if (!evs.some(inRange)) evs = readLedgerEvents(session, range) // 压缩后快照已替换，退回账本文件
    const lines = []
    for (const e of evs) {
      if (typeof e.seq !== 'number' || e.seq < range.start || e.seq > range.end) continue
      const t = e.type
      let body = ''
      if (t === 'user/message' || t === 'assistant/message') {
        const c = e.data?.content ?? e.data?.message?.content ?? []
        body = c.map((b) => b.text ?? (b.type ? '[' + b.type + ']' : '')).join(' ')
      } else if (t === 'tool/result') {
        body = (e.data?.message?.content ?? []).map((b) => b.text ?? '').join(' ')
      } else if (t === 'tool/call') {
        body = (e.data?.name ?? '') + ' ' + String(e.data?.arguments ?? '')
      }
      if (!body) continue
      lines.push('- [' + e.seq + '] ' + t + ': ' + String(body).replace(/\s+/g, ' ').slice(0, 280))
      if (lines.length >= 300) break
    }
    const dir = path.join(homeDir(), 'memory', 'archives')
    mkdirSync(dir, { recursive: true })
    const file = path.join(dir, String(session.id) + '-' + range.start + '-' + range.end + '.md')
    const head = '# 压缩存档 ' + new Date().toISOString() + '\n\n' +
      '来源: ' + String(session.id) + ' · seq ' + range.start + '-' + range.end + '\n\n' +
      '## 压缩摘要\n' + String(summaryText || '').slice(0, 8000) + '\n\n## 原文节选（' + lines.length + ' 条）\n'
    writeFileSync(file, head + lines.join('\n') + '\n', 'utf8')
    return file
  } catch (e) {
    return ''
  }
}

export default {
  name: 'dsh-memory',
  inject: ['tools', 'systemPrompt', 'commands'],

  apply(ctx) {
    settings = loadSettings()
    try { settingsMtime = statSync(settingsFile()).mtimeMs } catch { settingsMtime = -1 }
    openMemoryDb()
    // 恢复上次使用的记忆库（存档/换挡）
    try {
      const st = settings.store ?? 'default'
      if (st !== 'default') openStore(st)
    } catch (e) { ctx.logger?.warn?.('memory store restore failed: ' + String(e)) }
    // 启动自愈：模型文件损坏（缺失/空）→ 从 model-good 恢复；都没有 → fail-open（检索退回词面）
    try {
      const memHome = path.join(homeDir(), 'memory')
      const modelDir = path.join(memHome, 'model')
      const goodDir = path.join(memHome, 'model-good')
      const need = ['model.bin', 'model.json', 'chars_real.json']
      const ok = need.every((f) => { try { return statSync(path.join(modelDir, f)).size > 0 } catch { return false } })
      if (!ok) {
        const goodOk = need.every((f) => { try { return statSync(path.join(goodDir, f)).size > 0 } catch { return false } })
        if (goodOk) {
          mkdirSync(modelDir, { recursive: true })
          for (const f of need) writeFileSync(path.join(modelDir, f), readFileSync(path.join(goodDir, f)))
          ctx.logger?.warn?.('memory model restored from model-good')
        } else {
          ctx.logger?.warn?.('memory model missing and no good backup; falling back to lexical')
        }
      }
    } catch { /* ignore */ }
    // 启动时做一次每日备份（每天最多一份，保留 7 天）
    try { backupDaily() } catch (e) { ctx.logger?.warn?.('memory backup failed: ' + String(e)) }

    /** agentId -> { key, text }：同一条用户消息只检索一次 */
    const recallCache = new Map()
    /** sessionId -> { at, note }：压缩后待重注入 */
    const pending = new Map()
    /** agentId -> { at, count, top }：最近一次召回（供 /memory status 显示） */
    const lastRecall = new Map()
    /** agentId -> 已提示过的用户消息 seq（关键词提示每条只出一次） */
    const hintedSeq = new Map()
    /** sessionId -> Set<记忆 id>：本会话已注入过的记忆（meow 的会话级去重；压缩后清空重注入） */
    const injectedIds = new Map()
    /** agentId -> 窗口轮次计数（每 6 轮蒸馏一次） */
    const windowCount = new Map()
    /** sessionId -> 待确认候选（中分候选，cue 到下一轮） */
    const pendingCue = new Map()
    /** agentId -> 轮次计数（每 5 轮自动写一条进度记忆，解决"记忆增长慢"） */
    const turnCount = new Map()

    function buildRecall(agent) {
  try { maybeSelflearn() } catch { /* ignore */ }
      const sessionId = agent?.session?.id
      if (!sessionId) return ''
      // 档位：会话覆盖优先（五档 off/low/high/max/ultra）
      const mode = levelFor(sessionId)
      const lv = levelProfile(mode)
      if (mode === 'off' || lv.topK <= 0) return ''

      const pendingNote = pending.get(sessionId)
      if (pendingNote !== undefined) {
        // note 注入 3 轮（原来 1 轮；压缩后用户可能第 N 轮才问）
        if (pendingNote && typeof pendingNote === 'object' && typeof pendingNote.remaining === 'number') {
          // 重注入持久化（2026-12-02）：记录"第 N 轮重注入"（可验证）
          try {
            writeMemory({
              scope: 'session', sessionId, kind: 'pointer', layer: 'log',
              title: '压缩后重注入 #' + (4 - pendingNote.remaining),
              body: '压缩后第 ' + (4 - pendingNote.remaining) + ' 轮重注入（剩余 ' + (pendingNote.remaining - 1) + ' 轮）。',
              importance: 0.3, tags: ['compaction', 'reinject'], source: 'model',
            })
          } catch { /* ignore */ }
          if (pendingNote.remaining <= 1) pending.delete(sessionId)
          else pendingNote.remaining -= 1
          return pendingNote.text
        }
        pending.delete(sessionId)
        return pendingNote
      }

      // 实体提取（Zep 式：路径/数字/日期/专名）——"我之前说过X"可回溯
      try {
        const msgForEnt = recentUserMessages(agent, 1)
        if (msgForEnt && msgForEnt.text) storeEntities(msgForEnt.text, String(agent?.session?.id ?? ''), Number(msgForEnt.seq ?? 0))
      } catch { /* ignore */ }
      // 只用最后一条用户消息（不拼接历史——拼接会让 query 混杂多话题，检索模糊）
      const msg = recentUserMessages(agent, 1)
      if (!msg) return ''
      // 合并后的 query 仍然太短（无检索价值）就不召回
      if ([...msg.text.replace(/\s+/g, '')].length < 6) return ''
      const key = String(msg.seq) + ':' + mode
      const cached = recallCache.get(agent.id)
      if (cached && cached.key === key) return cached.text

      let rows = []
      try {
        const tk = lv.topK
        const g = searchMemories(msg.text, { topK: tk, scope: 'global' })
        const s = searchMemories(msg.text, { topK: tk, scope: 'session', sessionId })
        const merged = new Map()
        for (const row of [...g, ...s]) if (!merged.has(row.id)) merged.set(row.id, row)
        rows = [...merged.values()].sort((a, b) => b.effectiveScore - a.effectiveScore).slice(0, tk)
      } catch (error) {
        ctx.logger?.warn?.('memory recall failed: ' + String(error))
      }

      let text = ''
      // 会话级注入去重（学 meow）：已经注入过的记忆不再重复注入（省 token）；压缩后会清空。
      try {
        const seen = injectedIds.get(sessionId) ?? new Set()
        const fresh = rows.filter((r) => !seen.has(r.id))
        rows = fresh.length === 0 && rows.length > 0 ? [] : fresh
        for (const r of rows) seen.add(r.id)
        injectedIds.set(sessionId, seen)
        if (seen.size > 200) { seen.clear(); injectedIds.set(sessionId, seen) }
      } catch { /* ignore */ }
      // 窗口候选 cue（融合方案：中分候选交给模型裁决）
      try {
        const cue = pendingCue.get(sessionId)
        if (cue && cue.length > 0) {
          pendingCue.delete(sessionId)
          let ctext = '\n[memory] 窗口候选（系统提案，你可改写后 memory_write 或忽略）：\n'
          for (const cd of cue) ctext += '· ' + String(cd.text).slice(0, 60) + '（分 ' + cd.score.toFixed(2) + '）\n'
          text += ctext
        }
      } catch { /* ignore */ }
      // 关键词提示：同一消息只提示一次（辅助入口，模型自行判断是否写；low 以下不提示）
      if (lv.flash && hintedSeq.get(agent.id) !== msg.seq && hitWriteKeyword(msg.text)) {
        hintedSeq.set(agent.id, msg.seq)
        text += '[memory] 这轮用户提到了偏好/约定/决定类内容；若值得跨轮保留，用 memory_write 记下（先 memory_search 去重）。\n'
      }
      // 话题偏离检测（学 meow）：与最近会话记忆相似度过低 → 提示"疑似新话题"（low 以下不提示）
      if (lv.flash && [...msg.text.replace(/\s+/g, "")].length >= 8) {
        try {
          const drift = topicDrift(msg.text, sessionId)
          if (drift.isNewTopic) {
            text += '[memory] 疑似新话题（与最近记忆最高相似度 ' + drift.maxSim + '）；不必硬套旧记忆，可新建话题记忆。\n'
          }
        } catch { /* ignore */ }
      }
      // 时间线：用户问“昨天/今天/刚才”时附一条时间线摘要
      const tr = lv.timeline ? parseTimeRange(msg.text) : null
      if (tr) {
        try {
          const items = timeline({ since: tr.since, until: tr.until ?? undefined, sessionId: mode === 'global' ? undefined : sessionId, limit: 5 })
          if (items.length > 0) {
            text += '[memory] 时间线（' + tr.label + '，' + items.length + ' 条）：\n' +
              items.map((x) => '· ' + clip(x.title, 36) + ' @' + new Date(x.createdAt).toLocaleString('zh-CN', { hour12: false })).join('\n') + '\n'
          }
        } catch { /* ignore */ }
      }
      // 当前方向：读最近一条工作方向记忆（≤200 字符），每会话一次
      try {
        const dir = latestDirection()
        if (dir && !recallCache.has(agent.id + ':direction')) {
          recallCache.set(agent.id + ':direction', { key: 'done', text: '' })
          text += '[memory] 当前方向：' + clip(String(dir.body).split('\n').slice(1).join(' / '), 180) + '\n'
        }
      } catch { /* ignore */ }
      // 首次进入本会话：先注入一条 global profile（用户画像），每会话一次
      if (!recallCache.has(agent.id + ':profile')) {
        recallCache.set(agent.id + ':profile', { key: 'done', text: '' })
        try {
          const prof = searchMemories('用户画像 profile tone preferences quirks working_style', { topK: 1, scope: 'global' })
          const p = prof.find((x) => x.kind === 'profile')
          if (p) text += '[memory] 用户画像：' + clip(p.body, 180) + '\n'
        } catch { /* ignore */ }
      }
      if (rows.length > 0) {
        const lines = rows.map((m) => {
          const hint = m.nextHint ? ' | 下次: ' + clip(m.nextHint, 40) : ''
          return '· [' + m.scope + '][' + m.kind + '] ' + clip(m.title, 40) + ' — ' + clip(m.body, 70) + hint
        })
        // 联想：沿命中记忆的 links 扩展一跳（主动提醒，不等用户查）
        try {
          const assoc = expandLinks(rows.map((r) => r.id), 2)
          for (const a of assoc) lines.push('· [联想] ' + clip(a.title, 40) + ' — ' + clip(a.body, 50))
        } catch { /* ignore */ }
        text = '[memory] 相关记忆(' + rows.length + ')\n' + lines.join('\n') + '\n需要细节用 memory_search 查；不要凭摘要臆造。'
        if (text.length > MAX_RECALL_CHARS) text = text.slice(0, MAX_RECALL_CHARS - 1) + '…'
      }
      // 模型主控：每轮给一句记忆状态 + 自检提示（在相关记忆覆盖之后加，避免被覆盖）
      if (lv.flash) {
        try {
          const mine = timeline({ sessionId, limit: 3 })
          const total = stats().total ?? 0
          let hint = '\n[memory] 记忆状态：全局 ' + total + ' 条'
          if (mine.length > 0) {
            hint += '；本会话已写 ' + mine.length + ' 条（最近：' + mine.slice(0, 2).map((x) => '#' + x.id + ' ' + clip(x.title, 14)).join('、') + '）'
          }
          hint += '。若本轮有可复用的结论/决策/偏好，先写 scope=session（对话内）；只有真正跨会话通用的才用 scope=global（提升机制会复制，别直接 global）。'
          text += hint
        } catch { /* ignore */ }
      }
      // 观测：横幅末尾附注入统计（必须在 text 组装完之后；同时落盘给 UI 读）
      try {
        if (text.length > 0) {
          text += '\n[memory] 本次注入 ' + text.length + ' 字符 / ' + rows.length + ' 条记忆（档位 ' + mode + '）'
        }
        writeFileSync(path.join(homeDir(), 'memory', 'last-inject.json'), JSON.stringify({
          at: new Date().toISOString(),
          chars: text.length,
          count: rows.length,
          mode,
          sessionId,
          items: rows.map((r) => ({ id: r.id, title: String(r.title || '').slice(0, 48), layer: String(r.layer || '') })),
        }), 'utf8')
      } catch { /* ignore */ }
      recallCache.set(agent.id, { key, text })
      if (rows.length > 0) lastRecall.set(agent.id, { at: new Date().toISOString(), count: rows.length, top: rows.map((r) => '#' + r.id).join(',') })
      return text
    }

    // ---- 注入：短横幅，不进历史 ----
    // 自学习独立触发（启动时 + 每轮检查，5 分钟节流；不依赖 dream 的 3 小时）
    let lastSelflearnCheck = 0
    const maybeSelflearn = () => {
      try {
        // 确保日志文件存在（UI 可读；即使未触发）
        try {
          const logDir0 = path.join(homeDir(), 'memory', 'selflearn')
          mkdirSync(logDir0, { recursive: true })
          const lf = path.join(logDir0, 'last-run.log')
          if (!existsSync(lf)) writeFileSync(lf, '# self-learn log (empty until first run)\n', 'utf8')
        } catch { /* ignore */ }
        if (Date.now() - lastSelflearnCheck < 5 * 60e3) return
        lastSelflearnCheck = Date.now()
        const slCfg = selflearnConfig()
        if (!slCfg.enabled) return
        const stFile = path.join(homeDir(), 'memory', 'selflearn', 'state.json')
        let st = {}
        try { st = JSON.parse(readFileSync(stFile, 'utf8')) } catch { /* ignore */ }
        const d = openMemoryDb()
        const cnt = Number(d.prepare('SELECT COUNT(*) n FROM recall_log').get().n)
        if (cnt - Number(st.lastLogCount ?? 0) < slCfg.interval) return
        // 防重复（lock 文件 5 分钟内有效）
        const lockFile = path.join(homeDir(), 'memory', 'selflearn', 'running.lock')
        try {
          if (existsSync(lockFile)) {
            const lmt = statSync(lockFile).mtimeMs
            if (Date.now() - lmt < 5 * 60e3) return
          }
        } catch { /* ignore */ }
        let logFd = null
        try {
          const logDir = path.join(homeDir(), 'memory', 'selflearn')
          mkdirSync(logDir, { recursive: true })
          logFd = openSync(path.join(logDir, 'last-run.log'), 'a')
        } catch { /* ignore */ }
        spawn(process.execPath, [path.join(HERE, '..', 'selflearn', 'run_cycle.mjs')], {
          detached: true,
          stdio: logFd !== null ? ['ignore', logFd, logFd] : 'ignore',
          windowsHide: true,
        }).unref()
        try { writeFileSync(path.join(homeDir(), 'memory', 'selflearn', 'running.lock'), String(Date.now()), 'utf8') } catch { /* ignore */ }
        ctx.logger?.info?.('memory self-learn triggered (startup/idle) at ' + cnt + ' logs')
      } catch { /* ignore */ }
    }


    ctx.systemPrompt.context({
      name: 'memory:recall',
      order: 140,
      text: (context) => buildRecall(context?.agent),
    })

    // 捕获 compaction/summary 事件（summary 文本比 checkpoint 可靠）
    const compactionSummaries = new Map()
    ctx.on('session/event', (session, event) => {
      if (event?.type !== 'compaction/summary') return
      try {
        const cid = String(event.data?.compactionId ?? '')
        const txt = (event.data?.summary ?? []).map((b) => b?.text ?? '').join('')
        if (cid && txt) compactionSummaries.set(cid, txt)
      } catch { /* ignore */ }
    })

    // 压缩自检：记录压缩前最近 query 的召回快照，压缩后对比
    const recallSnap = new Map() // sessionId -> [{q, ids}]
    ctx.on('session/event', (session, event) => {
      if (event?.type === 'compaction/start') {
        try {
          const d = openMemoryDb()
          const recent = d.prepare("SELECT query FROM recall_log ORDER BY id DESC LIMIT 5").all()
          const snap = []
          for (const r of recent) {
            const rows = searchMemories(String(r.query ?? ''), { topK: 3 })
            snap.push({ q: String(r.query ?? '').slice(0, 40), ids: rows.map((x) => Number(x.id)) })
          }
          recallSnap.set(String(session.id), snap)
        } catch { /* ignore */ }
      }
      if (event?.type === 'compaction/end') {
        try {
          const before = recallSnap.get(String(session.id))
          if (!before || before.length === 0) return
          let kept = 0
          for (const item of before) {
            const rows = searchMemories(item.q, { topK: 3 })
            const ids = rows.map((x) => Number(x.id))
            if (item.ids.some((id) => ids.includes(id))) kept += 1
          }
          recallSnap.delete(String(session.id))
          ctx.logger?.info?.('memory compaction self-check: recall kept ' + kept + '/' + before.length)
        } catch { /* ignore */ }
      }
    })

    // ---- 压缩后重注入 ----
    ctx.on('session/event', (session, event) => {
      if (event?.type !== 'compaction/end') return
      try {
        let range = event.data?.range ?? event.data?.shadowedRange
        const at = new Date().toLocaleString('zh-CN', { hour12: false })
        let note = '[memory] 本会话在 ' + at +
          ' 压缩过一次' + (range ? '（seq ' + range.start + '-' + range.end + '）' : '') +
          '。摘要与细节已存入记忆；细节可用 memory_search 按 source_ref 回查，不要臆造。'
        // 精简（2026-12-02）：不附记忆清单（每轮横幅已显示），只留压缩事实
        pending.set(session.id, { text: note, remaining: 3 })
        // 同时写入记忆（pointer）——压缩后第 N 轮也能搜到（note 只注入 3 轮）
        try { writeMemory({ scope: 'session', sessionId: session.id, kind: 'pointer', title: '压缩事件 ' + at, body: note, importance: 0.6, source: 'compaction', sourceRef: 'compaction#' + String(event.data?.compactionId ?? ''), tags: ['compaction', 'pointer'] }) } catch { /* ignore */ }
        injectedIds.delete(sessionId)
        recallCache.delete(session.id)

        // 压缩沉淀：把最近的 checkpoint 摘要写入会话记忆（零 LLM）
        let summaryText = ''
        // 优先用捕获的 summary 事件（reliable）
        try { summaryText = compactionSummaries.get(String(event.data?.compactionId ?? '')) ?? '' } catch { /* ignore */ }
        try {
          if (!summaryText) {
            const evs = session.snapshotEvents()
          for (let i = evs.length - 1; i >= 0; i -= 1) {
            const e = evs[i]
            if (e.type === 'user/message' && e.data?.source?.kind === 'compact-checkpoint') {
              summaryText = (e.data?.content ?? []).map((b) => b.text ?? '').join('')
              // 区间在 checkpoint 的 surfaceOp 上（compaction/end 的 data 只有 compactionId/turn）
              if (e.surfaceOp?.op === 'replace') {
                range = { start: e.surfaceOp.startSeq, end: e.surfaceOp.endSeq }
              }
              break
            }
          }
          }
        } catch { /* ignore */ }
        if (summaryText.trim().length > 0) {
          // 先把区间原文存档，再把记忆指向存档（压缩后可回查）
          let archive = ''
          if (range) archive = archiveCompactedRange(session, range, summaryText)
          writeMemory({
            scope: 'session',
            sessionId: session.id,
            kind: 'summary',
            title: '压缩摘要 ' + at,
            body: summaryText.slice(0, 8000),
            importance: 0.7,
            source: 'compaction',
            sourceRef: archive || (String(session.id) + (range ? '#seq' + range.start + '-' + range.end : '')),
            tags: ['compaction', 'summary'],
          })
        }
      } catch (e) { ctx.logger?.warn?.('memory compaction sink failed: ' + String(e)) }
    })

    // ---- dream 整理：每 3 小时最多一次（合并重复 + 报告可归档）----
    let lastDream = 0
    // ---- 全局提升：每轮最多一次，把会话内高价值记忆复制到 global ----
    const promoteAt = new Map()
    ctx.on('agent/pre-step', async ({ agent }, next) => {
      try {
        // 机制 1：压缩预警 + 预沉淀（上下文将满时提前记忆化）
        try {
          const ratio = contextRatio(agent)
          if (ratio > 0.8) {
            logWarning(String(agent?.session?.id ?? ''), 80)
            // 强制蒸馏（不等窗口）
            // 蒸馏输入 = 助手消息 + 用户消息（之前只蒸馏助手，用户的高频内容漏了）
            const ra = recentAssistantMessages(agent, 4)
            const ru = recentUserMessages(agent, 4)
            const texts = []
            if (ra && String(ra.text).length >= 20) texts.push(String(ra.text))
            if (ru && String(ru.text).length >= 20) texts.push(String(ru.text))
            if (texts.length > 0) distillWindow(texts, String(agent?.session?.id ?? ''))
          } else if (ratio > 0.6) {
            logWarning(String(agent?.session?.id ?? ''), 60)
            // 预压缩固化（B）：预警同时把最近内容蒸馏落盘（先存后压）
            try {
              const ra2 = recentAssistantMessages(agent, 6)
              const ru2 = recentUserMessages(agent, 6)
              const tx = []
              if (ra2 && String(ra2.text).length >= 20) tx.push(String(ra2.text))
              if (ru2 && String(ru2.text).length >= 20) tx.push(String(ru2.text))
              if (tx.length > 0) distillWindow(tx, String(agent?.session?.id ?? ''), { maxPick: 2 })
            } catch { /* ignore */ }
            // 明确口径：ratio 的分母是压缩阈值（678464），不是 1M 窗口
            pendingCue.set(String(agent?.session?.id ?? ''), [{ text: '上下文已达压缩阈值的 ' + Math.round(ratio * 100) + '%（超阈值即触发压缩），精华已自动预存；也可手动 memory_write 补充', score: 1 }])
          }
        } catch { /* ignore */ }
        // 压缩前预警持久化（2026-12-02）：预警触发时写记忆（可验证三战略）
    const warningLogged = new Map() // sessionId -> Set(level)
    const logWarning = (sid, pct) => {
      try {
        const key = String(sid)
        let s = warningLogged.get(key)
        if (!s) { s = new Set(); warningLogged.set(key, s) }
        if (s.has(pct)) return
        s.add(pct)
        writeMemory({
          scope: 'session', sessionId: key, kind: 'pointer', layer: 'log',
          title: '压缩预警 ' + pct + '%（上下文已达阈值 ' + pct + '%）',
          body: '上下文用量达到压缩阈值的 ' + pct + '%（超 100% 触发压缩）。已触发预沉淀。',
          importance: 0.4, tags: ['compaction', 'warning'], source: 'model',
        })
      } catch { /* ignore */ }
    }

    // 每轮：从最近用户消息提取候选（自动提炼管线，计划书 §19）
        const um = recentUserMessages(agent, 1)
        if (um) scanCandidates(um.text)
        // 窗口蒸馏（融合方案：每 6 轮 → 三重门 → 高分直写 / 中分 cue）
        try {
          const sid2 = String(agent?.session?.id ?? '')
          const wn = (windowCount.get(sid2) ?? 0) + 1
          windowCount.set(sid2, wn)
          const dt = lv.distillTurns ?? 0
          if (dt > 0 && wn % dt === 0) {
            // 蒸馏输入 = 助手 + 用户消息（用户的内容也要沉淀）
            const ra6 = recentAssistantMessages(agent, 6)
            const ru6 = recentUserMessages(agent, 6)
            try { ctx.logger?.info?.('memory distill input: ra=' + (ra6 ? String(ra6.text).length : 0) + ' ru=' + (ru6 ? String(ru6.text).length : 0) + ' wn=' + wn) } catch { /* ignore */ }
            const texts6 = []
            if (ra6 && String(ra6.text).length >= 20) texts6.push(String(ra6.text))
            if (ru6 && String(ru6.text).length >= 20) texts6.push(String(ru6.text))
            if (texts6.length > 0) {
              const res = distillWindow(texts6, sid2)
              try { ctx.logger?.info?.('memory distill: picked ' + (res.picked?.length ?? 0) + ' written ' + (res.written?.length ?? 0) + ' (wn=' + wn + ')') } catch { /* ignore */ }
              if (res.picked && res.picked.length > 0) {
                const mid = res.picked.filter((p) => p.score >= 0.35 && p.score < 0.55)
                if (mid.length > 0) pendingCue.set(sid2, mid.slice(0, 2))
              }
            }
          }
        } catch { /* ignore */ }
        maybeSelflearn()
        if (Date.now() - lastDream > 3 * 3600e3) {
          lastDream = Date.now()
          const r = dreamOnce()
          try { upsertDirection() } catch { /* ignore */ }
          // 概念版 P0·免疫：冲突检测（dream 时扫描）
          try { scanConflicts(100) } catch { /* ignore */ }
          // 自动沉淀已恢复：候选碎片由质量分类器把关（body<0.6 丢弃，见 promoteCandidates）
          try { promoteCandidates(String(agent?.session?.id ?? '')) } catch { /* ignore */ }
          try { decayCandidates() } catch { /* ignore */ }
          try { archiveStale() } catch { /* ignore */ }
          if (r.merged > 0) ctx.logger?.info?.('memory dream: merged ' + r.merged + ' duplicates; archivable ' + r.archivable)
          // 活跃会话沉淀（异步，不阻塞 dream）
          distillSessions().then((ds) => {
            if (ds.written > 0) ctx.logger?.info?.('memory sessions distilled: ' + ds.written + ' from ' + ds.distilled + ' sessions')
          }).catch(() => {})
        }
        const sid = agent?.session?.id
        if (sid) {
          const last = promoteAt.get(sid) ?? 0
          if (Date.now() - last > 60000) {
            promoteAt.set(sid, Date.now())
            promoteMemories({ sessionId: sid })
          }
        }
      } catch (e) { ctx.logger?.warn?.('memory promote failed: ' + String(e)) }
      return next()
    })

    // ---- 工具：模型自主写入 / 检索 / 遗忘 ----
    ctx.tools.register(defineTool({
      name: 'memory_write',
      description:
        '把值得跨轮保留的内容写入记忆库。scope=session 记当前对话（工作内容/细节/工况/任务态），scope=global 记跨会话的用户偏好/画像/长期事实。' +
        '写入前先 memory_search 去重；next_hint 写“下次继续时先做什么”。',
      parameters: {
        title: { type: 'string', description: '一句话标题（去重依据）', required: true },
        body: { type: 'string', description: '正文：场景/结论/细节/工况', required: true },
        scope: { type: 'string', enum: ['session', 'global'], description: 'session=当前对话，global=跨会话；默认 session' },
        kind: { type: 'string', enum: ['memory', 'decision', 'task', 'summary', 'pointer', 'profile', 'rule'], description: '记忆类型（rule=用户约定的规则/偏好，进 rules 层）' },
        importance: { type: 'number', description: '0-1，默认 0.5' },
        tags: { type: 'array', items: { type: 'string' }, description: '标签' },
        next_hint: { type: 'string', description: '下次继续时的提醒（可选）' },
        source_ref: { type: 'string', description: '指针：sessionId#seq 或文件路径（可选）' },
      },
      output: textOut(),
      isConcurrencySafe() { return false },
      execute(args, exec) {
        let scope = args.scope === 'global' ? 'global' : 'session'
        // 路由（2026-12-03）：global 只放白名单类型（目标/偏好/承诺/长期决策）
        // 白名单（2026-12-03 收紧）：只 decision/profile 进 global；pointer/task/summary/memory 是会话级
        const kind = String(args.kind ?? 'memory')
        const imp = Number(args.importance ?? 0.5)
        let rerouted = false
        // 路由（2026-12-03）：profile 直接 global；decision 需 importance>=0.8（长期决策）；
        // 其余（pointer/task/summary/memory）一律 session
        if (scope === 'global') {
          if (kind === 'profile' || kind === 'rule') { /* ok：画像/规则跨会话 */ }
          else if (kind === 'decision' && imp >= 0.8) { /* ok */ }
          else { scope = 'session'; rerouted = true }
        }
        const sessionId = scope === 'session' ? String(exec?.agent?.session?.id ?? '') : ''
        const res = writeMemory({
          scope,
          sessionId,
          kind: String(args.kind ?? 'memory'),
          title: String(args.title ?? ''),
          body: String(args.body ?? ''),
          tags: Array.isArray(args.tags) ? args.tags : [],
          importance: Number(args.importance ?? 0.5),
          source: 'model',
          nextHint: String(args.next_hint ?? ''),
          sourceRef: String(args.source_ref ?? ''),
          workspace: String(exec?.agent?.session?.header?.cwd ?? ''),
        })
        return (res.updated ? '已更新记忆 #' : '已写入记忆 #') + res.id + '（' + scope + '）'
      },
    }))

    ctx.tools.register(defineTool({
      name: 'memory_search',
      description: '检索记忆库：global + 当前对话两路，按相似度×重要度×遗忘衰减排序。',
      parameters: {
        query: { type: 'string', description: '查询词或问题描述', required: true },
        scope: { type: 'string', enum: ['auto', 'global', 'session'], description: '默认 auto' },
        top_k: { type: 'number', description: '返回条数，默认 5' },
        include_conversations: { type: 'boolean', description: '是否并入对话检索（未沉淀的"上次聊过"），默认 false' },
      },
      output: textOut(),
      isConcurrencySafe() { return true },
      execute(args, exec) {
        const topK = Math.min(Math.max(Number(args.top_k) || 5, 1), 20)
        const sessionId = String(exec?.agent?.session?.id ?? '')
        const scope = args.scope ?? 'auto'
        let rows
        if (scope === 'global') rows = searchMemories(String(args.query ?? ''), { topK, scope: 'global' })
        else if (scope === 'session') rows = searchMemories(String(args.query ?? ''), { topK, scope: 'session', sessionId })
        else {
          const g = searchMemories(String(args.query ?? ''), { topK, scope: 'global' })
          const s = searchMemories(String(args.query ?? ''), { topK, scope: 'session', sessionId })
          rows = [...g, ...s].sort((a, b) => b.effectiveScore - a.effectiveScore).slice(0, topK)
        }
        // 并入对话检索（MaxSim，未沉淀的"上次聊过"）
        let convNote = ''
        if (args.include_conversations !== false) {
          try {
            const conv = searchConversations(String(args.query ?? ''), { topK: 3 })
            if (conv.length > 0) {
              convNote = '\n— 对话检索（未沉淀）—\n' + conv.map((c) => '  [' + String(c.session).slice(0, 14) + '] ' + String(c.text).slice(0, 80) + ' (score ' + c.score + ')').join('\n')
            }
          } catch { /* ignore */ }
        }
        if (rows.length === 0) return convNote ? convNote.slice(1) : '(没有匹配的记忆)'
        return rows.map((m) =>
          '#' + m.id + ' [' + m.scope + '/' + m.kind + '] ' + m.title +
          (m.nextHint ? '\n  下次: ' + m.nextHint : '') +
          '\n  ' + clip(m.body, 160) +
          '\n  imp=' + m.importance + ' score=' + m.effectiveScore +
          (m.links && m.links.length ? ' related=' + m.links.map((x) => '#' + x).join(',') : '') +
          (m.sourceRef ? ' src=' + m.sourceRef : '')
        ).join('\n') + convNote
      },
    }))

    ctx.tools.register(defineTool({
      name: 'memory_timeline',
      description: '按时间范围列记忆（“昨天/今天/最近3天做了什么”）。since/until 为 ISO 时间或省略；默认最近 24 小时。',
      parameters: {
        since: { type: 'string', description: '起始时间 ISO（可选）' },
        until: { type: 'string', description: '结束时间 ISO（可选）' },
        scope: { type: 'string', enum: ['global', 'session'], description: '默认两者都查' },
        limit: { type: 'number', description: '返回条数，默认 10' },
      },
      output: textOut(),
      isConcurrencySafe() { return true },
      execute(args, exec) {
        const sessionId = String(exec?.agent?.session?.id ?? '')
        const since = args.since ? String(args.since) : new Date(Date.now() - 86400000).toISOString()
        const opts = { since, until: args.until ? String(args.until) : undefined, scope: args.scope, limit: Math.min(Math.max(Number(args.limit) || 10, 1), 30) }
        if (opts.scope === 'session') opts.sessionId = sessionId
        const rows = timeline(opts)
        if (rows.length === 0) return '(该时间段没有记忆)'
        return rows.map((m) => '#' + m.id + ' [' + m.scope + '/' + m.kind + '] ' + new Date(m.createdAt).toLocaleString('zh-CN', { hour12: false }) + ' ' + m.title).join('\n')
      },
    }))

    ctx.tools.register(defineTool({
      name: 'memory_forget',
      description: '软删除一条记忆（status=superseded，可追溯）。',
      parameters: { id: { type: 'number', description: '记忆 id', required: true } },
      output: textOut(),
      isConcurrencySafe() { return false },
      execute(args) {
        const r = forgetMemory(Number(args.id))
        return '已遗忘记忆 #' + r.id
      },
    }))

    // ---- /memory 命令 ----
    ctx.commands.register({
      name: 'memory',
      description: '记忆系统：查看状态 / 切换档位（off|low|high|max|ultra [global|session]）/ 写入 / 遗忘 / 导出',
      input: { hint: '[off|low|high|max|ultra] [global|session] | status | write <text> | forget <id> | export' },
      async handler(invocation) {
        const raw = String(invocation.rawInput ?? '').trim()
        const parts = raw.split(/\s+/).filter(Boolean)
        const sub = (parts[0] ?? 'status').toLowerCase()
        if (LEVEL_SET.has(sub)) {
          const target = (parts[1] ?? 'global').toLowerCase() === 'session' ? 'session' : 'global'
          if (target === 'session') {
            const sid = String(invocation.agent?.session?.id ?? '')
            settings = { ...settings, sessions: { ...(settings.sessions ?? {}), [sid]: sub } }
          } else {
            settings = { ...settings, mode: sub }
          }
          saveSettings(settings)
          return { kind: 'success', text: '记忆档位已切换为 ' + sub + '（' + target + '）' }
        }
        if (sub === 'global') {
          const on = (parts[1] ?? '').toLowerCase() === 'on'
          settings = { ...settings, globalScope: on }
          try { saveSettings(settings) } catch { /* ignore */ }
          return { kind: 'success', text: '全局覆盖：' + (on ? '开（侧边栏调档对所有会话生效）' : '关（只改默认，已设置的会话不动）') }
        }
        if (sub === 'write') {
          const body = parts.slice(1).join(' ').trim()
          if (!body) return { kind: 'error', text: '用法：/memory write <内容>' }
          const scope = invocation.agent?.session?.id ? 'session' : 'global'
          const res = writeMemory({
            scope,
            sessionId: scope === 'session' ? String(invocation.agent?.session?.id ?? '') : '',
            kind: 'memory',
            title: body.slice(0, 40),
            body,
            importance: 0.6,
            source: 'user',
          })
          return { kind: 'success', text: '已写入 #' + res.id + '（' + scope + '）' }
        }
        if (sub === 'forget') {
          const id = Number(parts[1])
          if (!Number.isFinite(id)) return { kind: 'error', text: '用法：/memory forget <id>' }
          forgetMemory(id)
          return { kind: 'success', text: '已遗忘 #' + id }
        }
        if (sub === 'purge') {
          const arg = String(parts[1] ?? '')
          let opts = {}
          if (arg === '--source') opts = { sourcePrefix: String(parts[2] ?? '') }
          else if (arg === '--older-than') opts = { olderThanDays: Number(parts[2]) }
          else if (arg === '--session') opts = { sessionId: String(parts[2] ?? '') }
          else return { kind: 'error', text: '用法：/memory purge --source <前缀> | --older-than <天数> | --session <id>' }
          const r = purgeMemories(opts)
          return { kind: 'success', text: '已软删除 ' + r.forgotten + ' 条（可追溯）' }
        }
        if (sub === 'correct') {
          const fromId = Number(parts[1])
          const toId = Number(parts[2])
          if (!Number.isFinite(fromId) || !Number.isFinite(toId)) return { kind: 'error', text: '用法：/memory correct <fromId> <toId>' }
          const r = cutLink(fromId, toId)
          return { kind: 'success', text: r.cut ? '已剪断联想边 #' + fromId + ' → #' + toId + '（剩余 ' + r.remaining.length + ' 条）' : '未找到 #' + fromId }
        }
        if (sub === 'curve') {
          try {
            const items = memoryCurve(Number(parts[1] ?? 10))
            const lines = items.map((it) => {
              const pts = it.points.map((p) => p.strength.toFixed(2)).join(' → ')
              return '#' + it.id + ' ' + String(it.title).slice(0, 24) + '\n   现在 ' + it.now.toFixed(2) + ' | ' + pts
            })
            return { kind: 'success', text: '遗忘曲线（30 天，每 5 天一点）：\n' + lines.join('\n') }
          } catch (e) {
            return { kind: 'error', text: '曲线失败：' + String(e) }
          }
        }
        if (sub === 'trust') {
          const ws = parts.slice(1).join(' ').trim() || String(invocation.agent?.session?.workspace ?? process.cwd())
          try {
            const h = trustWorkspace(ws)
            return { kind: 'success', text: '已信任工作区：' + ws + '（' + h + '）' }
          } catch (e) {
            return { kind: 'error', text: '登记失败：' + String(e) }
          }
        }
        if (sub === 'store') {
          const action = (parts[1] ?? 'list').toLowerCase()
          const name = parts[2]
          if (action === 'list') {
            const items = listStores()
            const cur = currentStore()
            return { kind: 'success', text: '记忆库：' + (items.length ? items.map((x) => (x === cur ? '*' + x : x)).join(', ') : '(无，只有默认库)') + '（当前：' + cur + '）' }
          }
          if (action === 'new' && name) {
            const p = openStore(String(name))
            return { kind: 'success', text: '已新建并切换到记忆库 ' + name + '：' + p }
          }
          if (action === 'switch' && name) {
            if (String(name) !== 'default' && !listStores().includes(String(name))) {
              return { kind: 'error', text: '记忆库不存在：' + name + '（用 /memory store new ' + name + ' 新建）' }
            }
            const p = openStore(String(name))
            return { kind: 'success', text: '已切换记忆库 ' + name + '：' + p }
          }
          return { kind: 'error', text: '用法：/memory store [list|new <name>|switch <name>]' }
        }
        if (sub === 'snapshot') {
          const action = (parts[1] ?? 'list').toLowerCase()
          const name = parts[2]
          if (action === 'list') {
            const items = listSnapshots()
            return { kind: 'success', text: '存档（' + items.length + ' 个）：\n' + (items.length ? items.map((x) => '· ' + x.name + ' — ' + x.total + ' 条 / ' + x.sizeKB + 'KB / ' + String(x.createdAt).slice(0, 19)).join('\n') : '(无，用 /memory snapshot save <name> 创建)') }
          }
          if (action === 'save' && name) {
            try {
              const meta = saveSnapshot(String(name))
              return { kind: 'success', text: '已存档：' + meta.name + '（' + meta.total + ' 条）' }
            } catch (e) { return { kind: 'error', text: '存档失败：' + String(e) } }
          }
          if (action === 'load' && name) {
            try {
              const r = loadSnapshot(String(name))
              return { kind: 'success', text: '已从存档恢复：' + r.name + '（恢复前已自动备份当前库）' }
            } catch (e) { return { kind: 'error', text: '恢复失败：' + String(e) } }
          }
          if (action === 'delete' && name) {
            try { deleteSnapshot(String(name)); return { kind: 'success', text: '已删除存档：' + name } }
            catch (e) { return { kind: 'error', text: '删除失败：' + String(e) } }
          }
          return { kind: 'error', text: '用法：/memory snapshot [list|save <name>|load <name>|delete <name>]' }
        }
        // ---- 自然语言命令（B：LLM 路由；A：规则保底）----
        if (sub && !/^(off|low|high|max|ultra|status|write|forget|purge|correct|curve|trust|store|snapshot|export|preview|timeline|help)$/.test(sub)) {
          const reqText = parts.join(' ').trim()
          // A：规则保底
          const rule = (t) => {
            if (/存档|保存.*档|快照|snapshot|save/i.test(t)) {
              const name = t.match(/存档\s*[：:]?\s*(\S+)/)?.[1] ?? t.match(/保存.*?为\s*(\S+)/)?.[1]
              if (!name) return { action: 'snapshot-save-missing' }
              try { const meta = saveSnapshot(name); return { action: 'done', text: '已存档：' + meta.name + '（' + meta.total + ' 条）' } } catch (e) { return { action: 'error', text: String(e) } }
            }
            if (/恢复|还原|加载.*档|load/i.test(t)) {
              const name = t.match(/恢复\s*[：:]?\s*(\S+)/)?.[1] ?? t.match(/存档\s*(\S+)/)?.[1]
              if (!name) return { action: 'snapshot-load-missing' }
              try { loadSnapshot(name); return { action: 'done', text: '已恢复存档：' + name } } catch (e) { return { action: 'error', text: String(e) } }
            }
            if (/切.*库|换.*库|切换.*store|switch/i.test(t)) {
              const name = t.match(/(?:切到|换到|切换到)\s*(\S+)/)?.[1]
              if (!name) return { action: 'store-missing' }
              try { openStore(String(name)); return { action: 'done', text: '已切换记忆库：' + name } } catch (e) { return { action: 'error', text: String(e) } }
            }
            if (/列出|列表|查看.*档|有哪些/i.test(t)) {
              const items = listSnapshots()
              return { action: 'done', text: '存档（' + items.length + '）：' + (items.length ? items.map(x => x.name + '(' + x.total + ')').join(', ') : '无') }
            }
            return null
          }
          const r1 = rule(reqText)
          if (r1) {
            if (r1.action === 'done') return { kind: 'success', text: r1.text }
            if (r1.action === 'error') return { kind: 'error', text: r1.text }
            if (r1.action === 'snapshot-save-missing') return { kind: 'error', text: '要存档的话告诉我名字，比如：/memory 存档实验一' }
            if (r1.action === 'snapshot-load-missing') return { kind: 'error', text: '要恢复哪个存档？比如：/memory 恢复实验一' }
            if (r1.action === 'store-missing') return { kind: 'error', text: '切到哪个库？比如：/memory 切到实验库' }
          }
          // B：LLM 路由（失败/未知时）
          try {
            const prompt = '你是记忆系统的命令路由器。用户说：' + JSON.stringify(reqText) + '\n' +
              '可用操作：snapshot-save(name) / snapshot-load(name) / store-switch(name) / snapshot-list / status / write(text)。\n' +
              '只输出一行 JSON：{"action":"...","name":"...","text":"..."}，不确定输出 {"action":"unknown"}'
            let out = ''
            for await (const ch of ctx.llm.stream({ provider: 'deepseek-official', model: 'deepseek-flash', messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }], maxTokens: 200 })) {
              if (ch.type === 'text-delta') out += ch.text
              if (ch.type === 'finish') break
            }
            const jm = out.match(/\{[\s\S]*\}/)
            if (jm) {
              const j = JSON.parse(jm[0])
              if (j.action === 'snapshot-save' && j.name) { saveSnapshot(j.name); return { kind: 'success', text: '已存档：' + j.name } }
              if (j.action === 'snapshot-load' && j.name) { loadSnapshot(j.name); return { kind: 'success', text: '已恢复：' + j.name } }
              if (j.action === 'store-switch' && j.name) { openStore(String(j.name)); return { kind: 'success', text: '已切换库：' + j.name } }
              if (j.action === 'snapshot-list') { const items = listSnapshots(); return { kind: 'success', text: '存档（' + items.length + '）：' + items.map(x => x.name).join(', ') } }
              if (j.action === 'status') { return { kind: 'success', text: '记忆系统：档位=' + settings.mode + '；' + stats().total + ' 条' } }
              if (j.action === 'write' && j.text) { writeMemory({ scope: 'session', kind: 'memory', importance: 0.6, title: String(j.text).slice(0, 40), body: String(j.text) }); return { kind: 'success', text: '已写入记忆' } }
            }
            return { kind: 'error', text: '没听懂：「' + reqText + '」。可用：存档<名> / 恢复<名> / 切到<库> / 列出存档' }
          } catch (e) {
            return { kind: 'error', text: '命令理解失败（' + String(e).slice(0, 60) + '）。可用：存档<名> / 恢复<名> / 切到<库>' }
          }
        }
        if (sub === 'export') {
          try {
            const all = exportAll()
            const dir = path.join(homeDir(), 'memory', 'exports')
            mkdirSync(dir, { recursive: true })
            const stamp = new Date().toISOString().replace(/[:.]/g, '-')
            const file = path.join(dir, 'memory-export-' + stamp + '.json')
            writeFileSync(file, JSON.stringify({ exportedAt: new Date().toISOString(), count: all.length, items: all }, null, 1), 'utf8')
            return { kind: 'success', text: '已导出 ' + all.length + ' 条到 ' + file }
          } catch (e) {
            return { kind: 'error', text: '导出失败：' + String(e) }
          }
        }
        const s = stats()
        const recall = lastRecall.get(invocation.agent?.id ?? '')
        let compactInfo = ''
        try {
          const cs = compactionStatus(String(invocation.agent?.session?.id ?? ''))
          if (cs.count > 0) compactInfo = '压缩记录：' + cs.count + ' 次（最近 ' + cs.lastAt + '）'
        } catch { /* ignore */ }
        return {
          kind: 'success',
          text: [
            '记忆系统：档位=' + settings.mode,
            ...(compactInfo ? [compactInfo] : []),
            '库：' + s.dbPath,
            '有效记忆 ' + s.total + ' 条；会话记忆覆盖 ' + s.sessions + ' 个会话',
            '分布：' + s.byScope.map((x) => x.scope + '=' + x.n).join(' / '),
            '层：' + (s.byLayer ?? []).map((x) => x.layer + '=' + x.n).join(' / '),
            '可归档：' + archivableCount() + ' 条（180 天未用且 importance<0.3）',
            recall ? '最近召回：' + recall.count + ' 条（' + recall.top + '）于 ' + recall.at.slice(11, 19) : '最近召回：无',
          ].join('\n'),
        }
      },
    })
  },
}
