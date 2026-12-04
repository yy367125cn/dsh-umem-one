// 自学习循环：导出 → 微调 → 回填 → A/B → 切换/回滚
// 用法：node run_cycle.mjs [--force]
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const MODEL = 'M:\\DSH-2.0\\home\\memory\\model';
const BASE = 'M:\\DSH-2.0\\home\\memory\\model-v2-backup';
const WORK = 'M:\\deep seek\\External Cache\\selflearn';
const PY = 'M:\\DSH-2.0\\tools\\python\\python.exe';
const NODE = 'M:\\DSH-2.0\\node\\node.exe';
const PAIRS = WORK + '\\pairs.jsonl';
const FT = WORK + '\\model-finetuned';

function sh(cmd, args, label) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 300000, windowsHide: true });
  if (r.status !== 0) return { ok: false, out: (r.stdout || '') + (r.stderr || '') };
  return { ok: true, out: (r.stdout || '') };
}

async function evalModel() {
  const core = await import('file:///M:/DSH-2.0/home/profiles/web/memory/core.mjs');
  core.openMemoryDb();
  const cases = JSON.parse(readFileSync('M:/deep seek/外接/2026.10.4-关于上下文机制/记忆检索评测集.json', 'utf8')).cases;
  let hit = 0;
  for (const c of cases) {
    const rows = core.searchMemories(c.q, { topK: 3 });
    if (c.expect.some((e) => rows.map((r) => r.id).includes(e))) hit += 1;
  }
  return hit / cases.length;
}

const STATE = 'M:\\DSH-2.0\\home\\memory\\selflearn\\state.json';
function readState() { try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return {}; } }
function writeState(s) { mkdirSync('M:\\DSH-2.0\\home\\memory\\selflearn', { recursive: true }); writeFileSync(STATE, JSON.stringify(s, null, 1), 'utf8'); }

async function main() {
  const force = process.argv.includes('--force');
  mkdirSync(WORK, { recursive: true });
  const state = readState();
  // 1) 导出训练对
  const ex = sh(NODE, ['M:/DSH-2.0/home/profiles/web/memory/selflearn/export_pairs.mjs'], 'export');
  if (!ex.ok) { console.log('export failed:', ex.out.slice(0, 300)); return; }
  console.log(ex.out.trim());
  // 2) 当前基线
  const baseRate = await evalModel();
  console.log('baseline hit@3:', (baseRate * 100).toFixed(0) + '%');
  // 3) 微调
  if (!existsSync(BASE + '\\model.bin')) { console.log('missing v2 backup, abort'); return; }
  const ft = sh(PY, ['M:/DSH-2.0/home/profiles/web/memory/selflearn/finetune.py', PAIRS, BASE, FT], 'finetune');
  if (!ft.ok) { console.log('finetune failed:', ft.out.slice(0, 300)); return; }
  console.log(ft.out.split('\n').filter((l) => l.includes('epoch') || l.includes('exported')).slice(-3).join('\n'));
  // 4) 装新模型 + 回填 + 评测
  const bak = WORK + '\\model-before-cycle';
  mkdirSync(bak, { recursive: true });
  for (const f of ['model.bin', 'model.json', 'chars_real.json']) {
    if (existsSync(MODEL + '\\' + f)) copyFileSync(MODEL + '\\' + f, bak + '\\' + f);
  }
  // 原子安装：先写临时目录 → 校验 → rename 替换（中断只会留下临时目录，不动当前模型）
  const TMP = MODEL + '.tmp';
  const install = () => {
    try { rmSync(TMP, { recursive: true, force: true }) } catch { /* ignore */ }
    mkdirSync(TMP, { recursive: true });
    for (const [a, b] of [['model.bin', 'model.bin'], ['model.json', 'model.json'], ['chars.json', 'chars_real.json']]) {
      copyFileSync(FT + '\\' + a, TMP + '\\' + b);
    }
    // 校验：文件齐全且非空
    for (const f of ['model.bin', 'model.json', 'chars_real.json']) {
      const p = TMP + '\\' + f;
      if (!existsSync(p) || readFileSync(p).length === 0) throw new Error('install verify failed: ' + f);
    }
    // 原子替换：旧 model 移到 bak（rename），tmp 移到 model（rename）
    try { rmSync(MODEL + '.old', { recursive: true, force: true }) } catch { /* ignore */ }
    try { renameSync(MODEL, MODEL + '.old') } catch { /* ignore */ }
    renameSync(TMP, MODEL);
    try { rmSync(MODEL + '.old', { recursive: true, force: true }) } catch { /* ignore */ }
  };
  const restore = () => {
    // 同样原子：从 bak 复制到 tmp → rename
    try { rmSync(TMP, { recursive: true, force: true }) } catch { /* ignore */ }
    mkdirSync(TMP, { recursive: true });
    for (const f of ['model.bin', 'model.json', 'chars_real.json']) {
      if (existsSync(bak + '\\' + f)) copyFileSync(bak + '\\' + f, TMP + '\\' + f);
    }
    for (const f of ['model.bin', 'model.json', 'chars_real.json']) {
      const p = TMP + '\\' + f;
      if (!existsSync(p) || readFileSync(p).length === 0) throw new Error('restore verify failed: ' + f);
    }
    try { rmSync(MODEL + '.old', { recursive: true, force: true }) } catch { /* ignore */ }
    try { renameSync(MODEL, MODEL + '.old') } catch { /* ignore */ }
    renameSync(TMP, MODEL);
    try { rmSync(MODEL + '.old', { recursive: true, force: true }) } catch { /* ignore */ }
  };
  install();
  const core = await import('file:///M:/DSH-2.0/home/profiles/web/memory/core.mjs');
  const db = (await import('node:sqlite')).DatabaseSync;
  const conn = new db('M:\\DSH-2.0\\home\\memory\\memory.db');
  conn.prepare("UPDATE memories SET embedding=NULL WHERE status='active'").run();
  conn.close();
  core.backfillEmbeddings();
  const newRate = await evalModel();
  console.log('new hit@3:', (newRate * 100).toFixed(0) + '%');
  // 记录本轮（供"每新增 N 条触发一次"的阈值判断）
  try {
    const conn3 = new db('M:\\DSH-2.0\\home\\memory\\memory.db', { readOnly: true });
    const cnt = conn3.prepare('SELECT COUNT(*) n FROM recall_log').get().n;
    conn3.close();
    writeState({ ...state, lastCycleAt: new Date().toISOString(), lastLogCount: cnt, lastNewRate: newRate, lastBaseRate: baseRate });
  } catch { /* ignore */ }
  // 5) A/B 门控
  if (newRate >= baseRate || force) {
    // 快照为"最后已知好模型"（最终兜底）
    try {
      const GOOD = MODEL + '-good';
      try { rmSync(GOOD, { recursive: true, force: true }) } catch { /* ignore */ }
      mkdirSync(GOOD, { recursive: true });
      for (const f of ['model.bin', 'model.json', 'chars_real.json']) {
        if (existsSync(MODEL + '\\' + f)) copyFileSync(MODEL + '\\' + f, GOOD + '\\' + f);
      }
    } catch { /* ignore */ }
    // 记录历史（UI 展示自学习效果）
    try {
      const hf = MEMORY_HOME + '/selflearn/history.json';
      let h = []; try { h = JSON.parse(readFileSync(hf, 'utf8')); } catch { /* new */ }
      h.push({ at: new Date().toISOString(), baseRate: baseRate, newRate: newRate, accepted: true });
      mkdirSync(MEMORY_HOME + '/selflearn', { recursive: true });
      writeFileSync(hf, JSON.stringify(h.slice(-100), null, 1), 'utf8');
    } catch { /* ignore */ }
    console.log('ACCEPT (>= baseline)');
  } else {
    restore();
    const conn2 = new db('M:\\DSH-2.0\\home\\memory\\memory.db');
    conn2.prepare("UPDATE memories SET embedding=NULL WHERE status='active'").run();
    conn2.close();
    core.backfillEmbeddings();
    try {
      const hf = MEMORY_HOME + '/selflearn/history.json';
      let h = []; try { h = JSON.parse(readFileSync(hf, 'utf8')); } catch { /* new */ }
      h.push({ at: new Date().toISOString(), baseRate: baseRate, newRate: newRate, accepted: false });
      writeFileSync(hf, JSON.stringify(h.slice(-100), null, 1), 'utf8');
    } catch { /* ignore */ }
    console.log('REJECT (regressed), restored baseline');
  }
}

main().catch((e) => { console.log('cycle error:', String(e).slice(0, 300)); });
