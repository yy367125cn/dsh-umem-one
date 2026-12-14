// fusion.mjs —— 多路召回融合（RRF / Reciprocal Rank Fusion）
// 依据：SIGIR'09 Cormack 等提出，Elastic 默认 k=60；报告 P1「融合去量纲化」同构适用于 umem。
// 为什么需要：umem 原实现是 baseScore/coverage/importance/titleBoost/LTR 多重可调权重的加权求和，
// 权重量纲会随 embedding 后端、语料长度漂移（报告 2.1 已记录 c108 同类事故）。RRF 只用名次，天然免疫。
export const DEFAULT_K = 60

/** 融合多路有序 id 列表。
 * @param {Array<Array<string|number>>} lists 每路一个有序 id 列表（下标 0 = 最强）
 * @param {number} k 平滑常数，默认 60
 * @returns {Map<string, number>} id -> RRF 分
 */
export function rrf(lists, k = DEFAULT_K) {
  const out = new Map()
  if (!Array.isArray(lists)) return out
  for (const list of lists) {
    if (!Array.isArray(list)) continue
    const seen = new Set()
    for (let i = 0; i < list.length; i += 1) {
      const id = String(list[i])
      if (seen.has(id)) continue // 同一路内重复只计一次
      seen.add(id)
      out.set(id, (out.get(id) ?? 0) + 1 / (k + i + 1))
    }
  }
  return out
}

/** 归一化到 [0,1]（除以最大值），便于与既有分数体系取高/相乘。 */
export function normalizeScores(scores) {
  let max = 0
  for (const v of scores.values()) if (v > max) max = v
  if (max <= 0) return scores
  const out = new Map()
  for (const [key, v] of scores) out.set(key, v / max)
  return out
}
