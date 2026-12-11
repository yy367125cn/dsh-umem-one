// sediment-online.mjs —— 在线两层沉淀（v3 左链）
// 第一层：判删（明显垃圾）
// 第二层：精洗（提取原话/决策/事实）
import fs from 'node:fs'
import path from 'node:path'

const STATE_FILE = (sid) => path.join(process.env.DSH_HOME || (path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '..')), 'memory', 'sediment-state-' + String(sid || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) + '.json')

function loadState(sid) {
  try {
    const f = STATE_FILE(sid)
    if (!fs.existsSync(f)) return { lastSeq: 0 }
    return JSON.parse(fs.readFileSync(f, 'utf8'))
  } catch { return { lastSeq: 0 } }
}

function saveState(sid, st) {
  try {
    const f = STATE_FILE(sid)
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, JSON.stringify(st, null, 2), 'utf8')
  } catch { /* ignore */ }
}

// ── 第一层：判删 ──
const INJECT = /<system-reminder>|Current runtime context|时钟快照|portable_environment_rules|goal_round|The approval policy changed/
const FILLER = /^(欧克|ok|好的|可以|行|嗯|对|是的|没错|收到|明白|了解|哈哈哈*|彳亍|草|6{2,})[\s。！？!?，,~～\-]*$/i

function layer1(text, src) {
  const t = String(text || '').trim()
  if (!t) return { del: true, why: 'empty' }
  if (INJECT.test(t)) return { del: true, why: '注入' }
  if (FILLER.test(t)) return { del: true, why: '纯寒暄' }
  if (t.length < 4) return { del: true, why: '过短' }
  // 重复刷屏
  const parts = t.split(/\s*---\s*/).map((x) => x.trim()).filter(Boolean)
  if (parts.length >= 3) {
    const freq = new Map()
    for (const p of parts) freq.set(p, (freq.get(p) || 0) + 1)
    let mx = 0
    for (const v of freq.values()) mx = Math.max(mx, v)
    if (mx / parts.length >= 0.6) return { del: true, why: '刷屏' }
  }
  return { del: false }
}

// ── 第二层：精洗（提取）──
const SELF = /^(我觉得|我感觉|其实|说实话|我建议|我希望|我担心|我在想|我的目标|我更喜欢|我不太|我以为|我记得|我曾经)/
const DECIDE = /(决定|改成|换成|先不|还是|算了|就这样|同意|反对|可以|试试)/
// 必须有明确分隔符（= 或 :），避免「模型...数字」这种误匹配
const FACT = /(阈值|参数|配置|版本|路径|目录|端口|大小|延迟|速度|命中率|准确率)\s*[=:：]\s*[\d.]+[%KMGMB]*/
const TASK = /(任务|目标|计划|待办|下一步|要做|需要做|先去|先做)/
// 【情感】用户表达情绪/感受/关系的话（发布后「记住人」的核心）
const EMOTION = /(喜欢|讨厌|害怕|舍不得|孤独|陪伴|在乎|难过|开心|感动|想念|温暖|治愈|心疼|不安|委屈|幸福|担心|焦虑|紧张|放松|谢谢|感谢|对不起|抱歉)/

function layer2(text) {
  const t = String(text || '').trim()
  const out = []
  // 【情感】优先级最高——用户表达情绪/感受的话，是「记住人」的核心
  if (EMOTION.test(t) && t.length >= 4) {
    return [{ kind: 'memory', reason: '情感', importance: 0.85, emotion: true }]
  }
  // 原话（自我表达）
  if (SELF.test(t) && t.length >= 8 && t.length <= 300) {
    return [{ kind: 'memory', reason: '原话-自我', importance: 0.75 }]
  }
  // 决策
  if (DECIDE.test(t) && t.length >= 6 && t.length <= 200) {
    out.push({ kind: 'decision', reason: '决策', importance: 0.8 })
  }
  // 事实（带数值）
  if (FACT.test(t)) {
    out.push({ kind: 'memory', reason: '事实', importance: 0.7 })
  }
  // 任务
  if (TASK.test(t) && t.length >= 8) {
    out.push({ kind: 'task', reason: '任务', importance: 0.65 })
  }
  // 去重（同一句只留最高 importance）
  if (out.length > 1) {
    out.sort((a, b) => b.importance - a.importance)
    return [out[0]]
  }
  return out
}

/** 处理一轮对话（在 pre-step 时调用）
 * 返回 { processed, deleted, sedimented }
 */
export function sedimentRound(session, writeMemory) {
  try {
    const sid = String(session?.id ?? '')
    if (!sid) return { processed: 0 }
    const st = loadState(sid)
    const evs = session.snapshotEvents()
    const msgs = []
    for (const e of evs) {
      if (e.type !== 'user/message') continue
      const seq = Number(e.seq ?? 0)
      if (seq <= st.lastSeq) continue
      const src = e.data?.source?.kind ?? null
      if (src && src !== 'user') continue  // 只要真用户消息
      const txt = (e.data?.content ?? []).map((b) => (typeof b === 'string' ? b : (b?.text ?? ''))).join('')
      msgs.push({ seq, text: txt })
    }
    if (!msgs.length) return { processed: 0 }
    let deleted = 0, sedimented = 0
    for (const m of msgs) {
      const l1 = layer1(m.text, 'user')
      if (l1.del) { deleted++; st.lastSeq = Math.max(st.lastSeq, m.seq); continue }
      const l2 = layer2(m.text)
      for (const item of l2) {
        try {
          writeMemory({
            scope: 'session',
            sessionId: sid,
            kind: item.kind,
            // 2026-12-10：标题取「第一行」（另对话反馈：前 24 字会把多段拼在一起）
            title: (() => {
              const first = String(m.text).split('\n').map((x) => x.trim()).find((x) => x.length >= 4) || ''
              return (first || String(m.text).trim()).slice(0, 40)
            })(),
            body: m.text.slice(0, 1000),
            tags: [...new Set(item.emotion ? ['sediment', item.reason, '情感'] : ['sediment', item.reason])],
            importance: item.importance,
            source: 'sediment',
            workspace: String(session?.header?.cwd ?? ''),
          })
          sedimented++
        } catch { /* ignore */ }
      }
      st.lastSeq = Math.max(st.lastSeq, m.seq)
    }
    saveState(sid, st)
    return { processed: msgs.length, deleted, sedimented }
  } catch (e) {
    return { processed: 0, error: String(e).slice(0, 60) }
  }
}