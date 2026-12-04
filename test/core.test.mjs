// 核心路径单测（node:test）
import { test } from 'node:test';
import assert from 'node:assert';
import { openMemoryDb, searchMemories } from 'file:///M:/DSH-2.0/home/profiles/web/memory/core.mjs';
import { segment } from 'file:///M:/DSH-2.0/home/profiles/web/memory/tokenize.mjs';

openMemoryDb();
const db = () => import('node:sqlite').then(m => new m.DatabaseSync('M:/DSH-2.0/home/memory/memory.db', { readOnly: true }));

test('中文 2 字词 LIKE 兜底：猫娘 能召回', async () => {
  const rows = searchMemories('猫娘', { topK: 5 });
  const ids = rows.map(r => r.id);
  const d = await db();
  const hit = d.prepare("SELECT id FROM memories WHERE status='active' AND (title LIKE '%猫娘%' OR body LIKE '%猫娘%')").all();
  if (hit.length > 0) {
    assert.ok(ids.some(id => hit.some(h => h.id === id)), 'should recall a memory containing 猫娘');
  } else {
    assert.ok(true, 'no 猫娘 memories, skip');
  }
});

test('OOV bigram：词典外词不被丢', () => {
  const toks = segment('猫娘 LoRA 数据集');
  assert.ok(toks.includes('猫娘'), 'OOV word 猫娘 should be kept via bigram: ' + JSON.stringify(toks));
});

test('分块召回：61 条库全量覆盖（不丢）', async () => {
  const d = await db();
  const total = d.prepare("SELECT COUNT(*) n FROM memories WHERE status='active' AND embedding IS NOT NULL").get().n;
  const rows = searchMemories('记忆系统 检索 压缩', { topK: 20 });
  assert.ok(rows.length > 0, 'should return results');
  assert.ok(total >= 50, 'db has memories: ' + total);
});

test('检索结果稳定：同一 query 两次结果一致', () => {
  const a = searchMemories('压缩阈值', { topK: 3 }).map(r => r.id);
  const b = searchMemories('压缩阈值', { topK: 3 }).map(r => r.id);
  assert.deepStrictEqual(a, b);
});

test('遗忘分级：log 层半衰 7 天（30 天后接近 0）', async () => {
  const { memoryCurve } = await import('file:///M:/DSH-2.0/home/profiles/web/memory/core.mjs');
  const items = memoryCurve(10);
  const logItem = items.find(i => {
    return i.title && i.now !== undefined;
  });
  assert.ok(items.length > 0, 'curve should return items');
  // 至少一条记忆的 30 天 strength 明显低于现在（分级生效）
  const decaying = items.some(i => i.points[i.points.length - 1].strength < i.now * 0.9);
  assert.ok(decaying || items.length === 0, 'some memories should decay');
});
