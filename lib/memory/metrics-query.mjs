// metrics-query.mjs —— 监测指标聚合（后端，给 UI 用）
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'

const DB = () => path.join(process.env.DSH_HOME || (path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '..')), 'memory', 'memory.db')

/** 最近 N 天的汇总 */
export function getMetricsSummary(days = 1) {
  const d = new DatabaseSync(DB(), { readOnly: true })
  try {
    const since = new Date(Date.now() - days * 86400000).toISOString()
    const row = d.prepare(`SELECT
      COUNT(*) AS rounds,
      AVG(injected_count) AS avg_count,
      AVG(injected_chars) AS avg_chars,
      AVG(latency_ms) AS avg_latency,
      MAX(latency_ms) AS max_latency,
      SUM(filtered_count) AS total_filtered,
      SUM(CASE WHEN injected_count = 0 THEN 1 ELSE 0 END) AS empty_rounds
    FROM recall_metrics WHERE ts >= ?`).get(since)
    return {
      rounds: row.rounds || 0,
      avgCount: Math.round(row.avg_count || 0),
      avgChars: Math.round(row.avg_chars || 0),
      avgLatencyMs: Math.round(row.avg_latency || 0),
      maxLatencyMs: row.max_latency || 0,
      totalFiltered: row.total_filtered || 0,
      emptyRounds: row.empty_rounds || 0,
      emptyRate: row.rounds ? Number((row.empty_rounds / row.rounds).toFixed(2)) : 0,
    }
  } catch { return null }
  finally { try { d.close() } catch {} }
}

/** 延迟分布（p50/p90/p95/p99） */
export function getLatencyPercentiles(days = 1) {
  const d = new DatabaseSync(DB(), { readOnly: true })
  try {
    const since = new Date(Date.now() - days * 86400000).toISOString()
    const arr = d.prepare('SELECT latency_ms FROM recall_metrics WHERE ts >= ? AND latency_ms IS NOT NULL ORDER BY latency_ms').all(since).map(r => r.latency_ms)
    if (!arr.length) return null
    const p = (q) => arr[Math.min(arr.length - 1, Math.floor(arr.length * q))]
    return { count: arr.length, p50: p(0.5), p90: p(0.9), p95: p(0.95), p99: p(0.99), max: arr[arr.length - 1] }
  } catch { return null }
  finally { try { d.close() } catch {} }
}

/** 每小时趋势（最近 N 小时） */
export function getHourlyTrend(hours = 24) {
  const d = new DatabaseSync(DB(), { readOnly: true })
  try {
    const since = new Date(Date.now() - hours * 3600000).toISOString()
    return d.prepare(`SELECT substr(ts,1,13) AS hour, COUNT(*) AS rounds,
      ROUND(AVG(injected_count),1) AS avg_count, ROUND(AVG(injected_chars),0) AS avg_chars,
      ROUND(AVG(latency_ms),0) AS avg_latency
    FROM recall_metrics WHERE ts >= ? GROUP BY hour ORDER BY hour DESC`).all(since)
  } catch { return [] }
  finally { try { d.close() } catch {} }
}

/** 全部指标（UI 一次拿全） */
export function getAllMetrics(days = 1) {
  return {
    summary: getMetricsSummary(days),
    latency: getLatencyPercentiles(days),
    hourly: getHourlyTrend(24),
  }
}