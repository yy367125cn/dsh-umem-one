// tokenize.mjs —— 中文分词（纯 JS，最大匹配 + jieba 词表）
// 词典：home/memory/dict.json（30000 词，来自 jieba）
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DICT_PATH = path.resolve(HERE, '..', '..', '..', 'memory', 'dict.json');
let cached = null;

function load() {
  if (cached) return cached;
  try {
    const raw = JSON.parse(readFileSync(DICT_PATH, 'utf8'));
    const dict = new Map();
    let maxLen = 1;
    for (const [w, f] of Object.entries(raw)) {
      if (!w || w.length < 2) continue;
      dict.set(w, Number(f) || 1);
      if (w.length > maxLen) maxLen = w.length;
    }
    cached = { dict, maxLen: Math.min(6, maxLen) };
  } catch {
    cached = { dict: new Map(), maxLen: 2 };
  }
  return cached;
}

const STOP = new Set([...'的了是在我你他她它个这那和与就都也很可以没有要会能对从到为被把让给而且但还又再才已将正吗呢吧啊嗯哦']);

/** 正向最大匹配分词：返回词数组（保留 2+ 字中文词、数字/字母串）。 */
export function segment(text) {
  const { dict, maxLen } = load();
  const s = String(text).replace(/\s+/g, ' ');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    // 非中文：数字/字母连续段整体收
    if (/[0-9A-Za-z]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9A-Za-z_.-]/.test(s[j])) j += 1;
      out.push(s.slice(i, j));
      i = j;
      continue;
    }
    if (!/[\u4e00-\u9fa5]/.test(ch)) { i += 1; continue; }
    // 最大匹配
    let matched = '';
    for (let n = maxLen; n >= 2; n -= 1) {
      const cand = s.slice(i, i + n);
      if (cand.length === n && dict.has(cand)) { matched = cand; break; }
    }
    if (matched) { out.push(matched); i += matched.length; continue; }
    // 未命中词典（OOV）：跳过虚字再切（避免"的记/忆不"这类跨词碎片）
    while (i < s.length && STOP.has(s[i])) i += 1;
    if (i + 1 < s.length && /[\u4e00-\u9fa5]/.test(s[i + 1]) && !STOP.has(s[i]) && !STOP.has(s[i + 1])) {
      out.push(s.slice(i, i + 2));
      i += 2;
    } else {
      i += 1;
    }
  }
  return out.filter((w) => {
    if (w.length < 2) return false;
    if (/^[0-9]+$/.test(w)) return false;
    if ([...w].every((c) => STOP.has(c))) return false;
    return true;
  });
}
