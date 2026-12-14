// sediment-online.mjs —— 在线两层沉淀（v3 左链）
// 第一层：判删（明显垃圾）
// 第二层：精洗（提取原话/决策/事实）
import fs from 'node:fs'
import path from 'node:path'
import { classify, pickTitle, triage } from './classify.mjs'
import { addPending } from './core.mjs'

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
// 2026-12-14：规则收敛到 classify.mjs（流程图⑥「分类器 + 标题选择」），这里只做 kind 映射。
// 原 SELF/DECIDE/FACT/TASK/EMOTION 五条规则已并入 classify 的 RULES（含 self 类型）。
const KIND_BY_TYPE = { preference: 'rule', decision: 'decision', task: 'task', fact: 'memory', project: 'memory', self: 'memory', emotion: 'memory' }

function layer2(text) {
  const t = String(text || '').trim()
  if (!t) return []
  const c = classify(t)
  if (!c) return []
  if (c.type === 'emotion') return [{ kind: 'memory', reason: '情感', importance: c.importance, emotion: true }]
  return [{ kind: KIND_BY_TYPE[c.type] || 'memory', reason: c.type, importance: c.importance }]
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
      // 2026-12-14：三档分流（流程图⑥ 待提取区）——
      // triage 判 drop 直接跳过；pending 落 pending_memories 等二次确认；write 才进正式库。
      const tr = (() => { try { return triage(m.text) } catch { return { write: true, type: 'memory' } } })()
      if (tr.drop) { m.text && (st.lastSeq = Math.max(st.lastSeq, m.seq)); continue }
      const l2 = tr.pending
        ? []
        : layer2(m.text)
      if (tr.pending) {
        try {
          addPending({
            sessionId: sid,
            title: pickTitle(m.text, 40),
            body: m.text.slice(0, 1000),
            type: tr.type,
            layer: tr.layer,
            importance: tr.importance,
            score: tr.score,
          })
          sedimented++
        } catch { /* ignore */ }
        st.lastSeq = Math.max(st.lastSeq, m.seq)
        continue
      }
      for (const item of l2) {
        try {
          writeMemory({
            scope: 'session',
            sessionId: sid,
            kind: item.kind,
            // 2026-12-10：标题取「第一行」（另对话反馈：前 24 字会把多段拼在一起）
            title: pickTitle(m.text, 40),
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