/**
 * 质量门控（概念版）：规则纠错 + CNN 快筛 + 7.5M 精判
 *
 * 设计原则：
 * - 规则只处理"确定性事实"（系统生成的元信息不是知识），不做价值判断
 * - 价值判断交给模型：CNN 快筛，模糊区交 7.5M
 * - 全程记录原始分与来源，便于回溯
 */
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { classify as cnnScore } from './quality.mjs';

// 系统生成的元信息——不是知识，无论模型怎么判都不该被当成记忆内容
const META_RE = /^(会话进度|压缩摘要|压缩事件|诊断摘要|近期主题|压缩后反复|压缩后重注入|压缩预警|近期反复出现的主题)/;

const cache = new Map();      // text hash -> { score, source, raw }
const CACHE_MAX = 4096;

let moe = null;               // { loadModel, classify } 延迟加载
let moeTried = false;
const state = {
  mode: 'cnn',                // cnn（稳定版默认）| moe（规则+7.5M，概念版）| auto（=moe，模型缺失退 cnn）
  dir: '',
  low: 0.3,                   // 模糊区下界
  high: 0.7,                  // 模糊区上界
  avgMs: 0,                   // 7.5M 实测单条耗时
  calls: { cnn: 0, moe: 0, rule: 0, cache: 0 },
};

async function loadMoe() {
  if (moe || moeTried) return moe;
  moeTried = true;
  try {
    const p = state.dir + '/moe-transformer.mjs';
    if (!existsSync(p)) return null;
    const mod = await import('file:///' + p.replace(/\\/g, '/'));
    moe = mod;
  } catch { /* 模型不可用则永远不启用 */ }
  return moe;
}

/** 启动时调用：加载模型 + 跑基准决定模式 */
export async function initQualityGate(opts = {}) {
  state.dir = opts.dir ?? '';
  state.mode = opts.mode ?? 'auto';
  state.low = opts.low ?? 0.3;
  state.high = opts.high ?? 0.7;
  const m = await loadMoe();
  if (!m) { state.mode = 'cnn'; return { mode: 'cnn', reason: 'model-missing' }; }
  if (opts.mode === 'cnn') return { mode: 'cnn' };
  // 基准：用几条代表文本测单条耗时（避免拿空模型算）
  try {
    const t0 = Date.now();
    const probe = [
      '用户偏好：文档不带时间戳，纯报告',
      '记忆系统 M0-M3 已上线，node:sqlite 单库',
      '这些词在最近的对话里出现了 压缩 45 轮',
    ];
    const model = m.loadModel(state.dir);
    for (const t of probe) m.classify(model, t, { pooling: 'mean' });
    state.avgMs = (Date.now() - t0) / probe.length;
    state.model = model;
  } catch {
    state.mode = 'cnn';
    return { mode: 'cnn', reason: 'benchmark-failed' };
  }
  // auto：太慢就降级为 CNN
  // auto：不再因慢而降级（质量优先），仅记录耗时供上层决策
  if (state.mode === 'auto') state.mode = 'moe';
  return { mode: state.mode, avgMs: Math.round(state.avgMs) };
}

function hash(text) {
  return createHash('sha1').update(text).digest('hex').slice(0, 16);
}

/**
 * 判定质量分。
 * @param {string} text 待判文本（title + body 片段）
 * @param {string} [title] 若单独传入标题，用于元信息识别
 * @returns {{score:number, source:string, raw:number|null}}
 */
export function judgeQuality(text, title) {
  const t = String(text ?? '');
  const head = String(title ?? t).trim();
  const k = hash(t);
  const hit = cache.get(k);
  if (hit) { state.calls.cache++; return hit; }

  // CNN 分只作为原始分留档（不参与判定：实测其在低分区不可信）
  let raw = null;
  try { raw = cnnScore(t); } catch { /* ignore */ }
  state.calls.cnn++;

  // 规则纠错：系统生成的元信息不是知识，只降不升
  if (META_RE.test(head)) {
    const r = { score: 0.01, source: 'meta-rule', raw };
    state.calls.rule++;
    cache.set(k, r); trimCache();
    return r;
  }

  // 其余全部交给 7.5M（mode=cnn 时退回 CNN 兼容稳定版）
  let out;
  if (state.mode === 'cnn' || !state.model) {
    out = { score: raw ?? 0.5, source: 'cnn', raw };
  } else {
    out = { score: runMoe(t, raw), source: 'moe', raw };
  }
  cache.set(k, out); trimCache();
  return out;
}

function runMoe(text, fallback) {
  if (!moe || !state.model) return fallback ?? 0.5;
  try {
    state.calls.moe++;
    return moe.classify(state.model, text, { pooling: 'mean', maxLen: 64 }).prob;
  } catch { return fallback ?? 0.5; }
}

function trimCache() {
  if (cache.size <= CACHE_MAX) return;
  const keys = [...cache.keys()].slice(0, Math.floor(CACHE_MAX / 4));
  for (const k of keys) cache.delete(k);
}

export function gateStats() {
  return { ...state, calls: { ...state.calls }, cacheSize: cache.size };
}

export function setGateMode(mode) {
  if (['cnn', 'moe', 'auto'].includes(mode)) state.mode = mode;
  return state.mode;
}
