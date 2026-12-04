// 质量分类器训练数据导出：记忆库好样本 + 候选碎片负样本
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const DB = 'M:\\DSH-2.0\\home\\memory\\memory.db';
const out = process.argv[2] || 'M:\\deep seek\\External Cache\\selflearn\\quality_data.jsonl';
const db = new DatabaseSync(DB, { readOnly: true });

const rows = [];
// 正样本：真实记忆（title + body 前 60 字）
for (const m of db.prepare("SELECT id, title, body FROM memories WHERE status='active'").all()) {
  const text = (String(m.title || '') + ' ' + String(m.body || '')).slice(0, 60).trim();
  if (text.length >= 8) rows.push({ text, label: 1, src: 'memory#' + m.id });
}
// 负样本：候选碎片（未 promote）
for (const c of db.prepare('SELECT term FROM candidates WHERE promoted=0 LIMIT 300').all()) {
  const t = String(c.term || '').trim();
  if (t.length >= 2 && t.length <= 12) rows.push({ text: t, label: 0, src: 'fragment' });
}
// 负样本：闲聊/空泛（硬编码）
const smalltalk = ['ok 好的', '收到', '随便聊聊', '哈哈', '嗯嗯', '在吗', '今天天气不错', '哈哈哈哈哈', '行吧', '好家伙', '不知道', '没了', '还行'];
for (const t of smalltalk) rows.push({ text: t, label: 0, src: 'smalltalk' });
// 负样本：截断/错位（正样本切片）
const all = rows.filter((r) => r.label === 1);
for (const r of all.slice(0, 30)) {
  const cut = r.text.slice(0, Math.max(3, Math.floor(r.text.length / 3)));
  if (cut.length >= 3) rows.push({ text: cut, label: 0, src: 'truncated' });
  const off = r.text.slice(2, 8);
  if (off.length >= 3) rows.push({ text: off, label: 0, src: 'offset' });
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
const pos = rows.filter((r) => r.label === 1).length;
console.log('rows:', rows.length, '| pos:', pos, '| neg:', rows.length - pos, '| out:', out);
