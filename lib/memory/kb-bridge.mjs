// kb-bridge.mjs —— 经验知识库（Experience KB）联动接口（2026-12-15 预留，全 fail-open）
// KB 是独立服务：FastAPI + SQLite FTS5，默认 http://127.0.0.1:8000（与 profile/kb-tools.mjs 同一套 API）
//   POST /experiences/match { query, top_k, domain? } -> [{ id, title, content, domain, type, tags, score }]
//   GET  /experiences/search?q=&domain=&type=&limit=
//   GET  /experiences/:id
// 环境变量：UMEM_KB=0 关闭；UMEM_KB_BASE 或 KB_API_BASE 覆盖地址；UMEM_KB_TIMEOUT_MS 超时（默认 400ms）
const BASE = () => process.env.UMEM_KB_BASE || process.env.KB_API_BASE || 'http://127.0.0.1:8000'
const enabled = () => process.env.UMEM_KB !== '0'

function withTimeout(ms) {
  const ctrl = new AbortController()
  const t = setTimeout(() => { try { ctrl.abort() } catch { /* ignore */ } }, ms)
  return { signal: ctrl.signal, done: () => clearTimeout(t) }
}

/** 语义/字面匹配经验（POST /experiences/match）；失败/超时返回 [] */
export async function kbSearch(query, opts = {}) {
  if (!enabled()) return []
  const q = String(query ?? '').trim()
  if (!q) return []
  const topK = Math.min(Math.max(Number(opts.topK) || 3, 1), 10)
  const { signal, done } = withTimeout(Number(opts.timeoutMs) || Number(process.env.UMEM_KB_TIMEOUT_MS) || 400)
  try {
    const payload = { query: q, top_k: topK }
    if (opts.domain) payload.domain = String(opts.domain)
    const res = await fetch(BASE() + '/experiences/match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(payload),
      signal,
    })
    if (!res.ok) return []
    const items = await res.json()
    if (!Array.isArray(items)) return []
    return items.slice(0, topK).map((it) => ({
      id: it.id, title: it.title, domain: it.domain, type: it.type,
      tags: it.tags || [], score: it.score ?? null,
      content: it.content && typeof it.content === 'object' ? (it.content['正文'] || JSON.stringify(it.content).slice(0, 300)) : String(it.content || '').slice(0, 300),
    }))
  } catch { return [] } finally { try { done() } catch { /* ignore */ } }
}

/** 关键词搜索（GET /experiences/search） */
export async function kbSearchKeyword(query, opts = {}) {
  if (!enabled()) return []
  const q = String(query ?? '').trim()
  if (!q) return []
  const topK = Math.min(Math.max(Number(opts.topK) || 5, 1), 20)
  const { signal, done } = withTimeout(Number(opts.timeoutMs) || Number(process.env.UMEM_KB_TIMEOUT_MS) || 400)
  try {
    const sp = new URLSearchParams({ q })
    if (opts.domain) sp.set('domain', String(opts.domain))
    if (opts.type) sp.set('type', String(opts.type))
    sp.set('limit', String(topK))
    const res = await fetch(BASE() + '/experiences/search?' + sp.toString(), { signal })
    if (!res.ok) return []
    const items = await res.json()
    return Array.isArray(items) ? items.slice(0, topK) : []
  } catch { return [] } finally { try { done() } catch { /* ignore */ } }
}

/** 按 id 读一条经验（完整正文） */
export async function kbGet(id, opts = {}) {
  if (!enabled()) return null
  const { signal, done } = withTimeout(Number(opts.timeoutMs) || Number(process.env.UMEM_KB_TIMEOUT_MS) || 400)
  try {
    const res = await fetch(BASE() + '/experiences/' + Number(id) + '?follow=true&track=false', { signal })
    if (!res.ok) return null
    return await res.json()
  } catch { return null } finally { try { done() } catch { /* ignore */ } }
}

/** 服务是否可达（面板/调试用；不做强校验） */
export async function kbPing(opts = {}) {
  const { signal, done } = withTimeout(Number(opts.timeoutMs) || 300)
  try {
    const res = await fetch(BASE() + '/experiences/search?q=ping&limit=1', { signal })
    return res.ok
  } catch { return false } finally { try { done() } catch { /* ignore */ } }
}
