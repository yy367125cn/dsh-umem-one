// 自学习数据导出：记忆库 + 召回日志 → 训练对（JSONL）
// 用法：node export_pairs.mjs [out]
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const DB = 'M:\\DSH-2.0\\home\\memory\\memory.db';
const out = process.argv[2] || 'M:\\deep seek\\External Cache\\selflearn\\pairs.jsonl';
const db = new DatabaseSync(DB, { readOnly: true });

// 文档池：活跃记忆（title + body）
const docs = db.prepare("SELECT id, title, body FROM memories WHERE status='active'").all();
const byId = new Map(docs.map((d) => [Number(d.id), d]));

// 正样本 1：召回日志里"命中且非测试"的查询 → 命中 id 的文档
const logs = db.prepare('SELECT query, hit_ids, created_at FROM recall_log ORDER BY id DESC LIMIT 2000').all();
const pairs = [];
const seen = new Set();
for (const r of logs) {
  const q = String(r.query || '').trim();
  if (q.length < 6 || q.length > 120) continue;
  if (/测试|test/i.test(q)) continue;
  let ids = [];
  try { ids = JSON.parse(r.hit_ids || '[]'); } catch { continue; }
  for (const id of ids) {
    const doc = byId.get(Number(id));
    if (!doc) continue;
    const pos = (String(doc.title || '') + ' ' + String(doc.body || '')).slice(0, 400).trim();
    if (pos.length < 10) continue;
    const key = q + '||' + id;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({ query: q, positive: pos, docId: Number(id), source: 'recall_log' });
  }
}
// 正样本 2：文档标题当查询（弱监督，兜底）
for (const d of docs) {
  const q = String(d.title || '').trim();
  if (q.length < 4) continue;
  const key = q + '||' + d.id;
  if (seen.has(key)) continue;
  seen.add(key);
  pairs.push({ query: q, positive: (q + ' ' + String(d.body || '')).slice(0, 400), docId: Number(d.id), source: 'title' });
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, pairs.map((p) => JSON.stringify(p)).join('\n') + '\n', 'utf8');
console.log('docs:', docs.length, '| pairs:', pairs.length, '| out:', out);
const bySrc = {};
for (const p of pairs) bySrc[p.source] = (bySrc[p.source] || 0) + 1;
console.log('by source:', JSON.stringify(bySrc));
