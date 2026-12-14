// dsh-memory · core —— 存储 + 检索（M0）
// 单库（home/memory/memory.db），scope = global | session。
// 检索：FTS5 trigram 精确/子串 + LIKE 兜底；排序 = 相似度 × 重要度 × 遗忘衰减。
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import path from "node:path";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { zstdDecompressSync } from "node:zlib";
import { embed as embedTextRaw } from "./embed.mjs";
import { embedX } from "./embed-xling.mjs";
import { classify as qualityScore } from "./quality.mjs";
import { judgeQuality } from "./quality-gate.mjs";
import { segment } from "./tokenize.mjs";
import { encodeTokens, maxsim } from "./maxsim.mjs";
import { isWordScore } from "./word.mjs";
import { rrf, normalizeScores } from "./fusion.mjs";

// 2026-12-14：query embedding 缓存（expandQuery 与主向量路会对同一 query 各编码一次，实测 14ms/次）
const embedCache = new Map()
function embedText(s) {
  const k = String(s)
  const hit = embedCache.get(k)
  if (hit) return hit
  const v = embedTextRaw(s)
  if (embedCache.size > 200) embedCache.clear()
  embedCache.set(k, v)
  return v
}

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS memories (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  scope         TEXT NOT NULL DEFAULT 'global',
  session_id    TEXT NOT NULL DEFAULT '',
  workspace     TEXT NOT NULL DEFAULT '',
  kind          TEXT NOT NULL DEFAULT 'memory',
  layer         TEXT NOT NULL DEFAULT 'project', -- profile | project | task | log | fact | rules
  title         TEXT NOT NULL,
  body          TEXT NOT NULL DEFAULT '',
  tags          TEXT NOT NULL DEFAULT '[]',
  importance    REAL NOT NULL DEFAULT 0.5,
  embedding     BLOB,
  source        TEXT NOT NULL DEFAULT 'model',  -- user | model | promotion | import | compaction
  links         TEXT NOT NULL DEFAULT '[]',      -- JSON 数组：相关记忆 id（轻量图）
  source_ref    TEXT NOT NULL DEFAULT '',
  next_hint     TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'active',
  created_at    TEXT NOT NULL,
  last_used     TEXT NOT NULL DEFAULT '',
  use_count     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_mem_scope ON memories(scope, session_id);
CREATE INDEX IF NOT EXISTS idx_mem_kind  ON memories(kind);
CREATE INDEX IF NOT EXISTS idx_mem_status ON memories(status);

CREATE TABLE IF NOT EXISTS candidates (
  term       TEXT PRIMARY KEY,
  rounds     INTEGER NOT NULL DEFAULT 1,
  count      INTEGER NOT NULL DEFAULT 1,
  score      REAL NOT NULL DEFAULT 0,
  first_seen TEXT NOT NULL,
  last_seen  TEXT NOT NULL,
  promoted   INTEGER NOT NULL DEFAULT 0
);
-- 2026-12-14：待提取区（流程图⑥）。中分候选先落这里，重复出现或被确认后再提升，
-- 避免"一次性闲聊"直接进 memories 污染召回。
CREATE TABLE IF NOT EXISTS pending_memories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL DEFAULT '',
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  type       TEXT NOT NULL DEFAULT '',
  layer      TEXT NOT NULL DEFAULT 'project',
  importance REAL NOT NULL DEFAULT 0.5,
  score      REAL NOT NULL DEFAULT 0,
  hits       INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_seen  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pending_session ON pending_memories(session_id);

CREATE TABLE IF NOT EXISTS entities (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  entity     TEXT NOT NULL,
  value      TEXT NOT NULL,
  session_id TEXT NOT NULL DEFAULT '',
  round      INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_entity ON entities(entity);
CREATE TABLE IF NOT EXISTS recall_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  query      TEXT NOT NULL,
  hit_ids    TEXT NOT NULL DEFAULT '[]',
  scope      TEXT NOT NULL DEFAULT '',
  session_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recall_created ON recall_log(created_at);

CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
  title, body, tags, content='memories', content_rowid='id', tokenize='trigram'
);
CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
  INSERT INTO memories_fts(rowid, title, body, tags) VALUES (new.id, new.title, new.body, new.tags);
END;
CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, title, body, tags) VALUES ('delete', old.id, old.title, old.body, old.tags);
END;
CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories
WHEN OLD.title IS NOT NEW.title OR OLD.body IS NOT NEW.body OR OLD.tags IS NOT NEW.tags
BEGIN
  INSERT INTO memories_fts(memories_fts, rowid, title, body, tags) VALUES ('delete', old.id, old.title, old.body, old.tags);
  INSERT INTO memories_fts(rowid, title, body, tags) VALUES (new.id, new.title, new.body, new.tags);
END;

-- 2026-12-14：bigram 索引（借鉴 c108 的写入侧预分词）
-- 动机：memories_fts 用 trigram，2 字中文查询词无法 MATCH，只能 LIKE 全表兜底（每次查询扫一遍）。
-- 做法：写入时把 title+body 转成 bigram 串存进 memories_bigram，fts5 索引由触发器同步。
CREATE TABLE IF NOT EXISTS memories_bigram (
  id      INTEGER PRIMARY KEY,
  bigrams TEXT NOT NULL DEFAULT ''
);
CREATE VIRTUAL TABLE IF NOT EXISTS memories_bigram_fts USING fts5(
  bigrams, content='memories_bigram', content_rowid='id', tokenize='unicode61'
);
CREATE TRIGGER IF NOT EXISTS memories_bigram_ai AFTER INSERT ON memories_bigram BEGIN
  INSERT INTO memories_bigram_fts(rowid, bigrams) VALUES (new.id, new.bigrams);
END;
CREATE TRIGGER IF NOT EXISTS memories_bigram_ad AFTER DELETE ON memories_bigram BEGIN
  INSERT INTO memories_bigram_fts(memories_bigram_fts, rowid, bigrams) VALUES ('delete', old.id, old.bigrams);
END;
CREATE TRIGGER IF NOT EXISTS memories_bigram_au AFTER UPDATE ON memories_bigram BEGIN
  INSERT INTO memories_bigram_fts(memories_bigram_fts, rowid, bigrams) VALUES ('delete', old.id, old.bigrams);
  INSERT INTO memories_bigram_fts(rowid, bigrams) VALUES (new.id, new.bigrams);
END;
`;

let db = null;
let dbPath = null;

/** 解析 home 目录：优先 DSH_HOME，其次按插件位置推导。 */
export function resolveHome() {
  if (process.env.DSH_HOME && process.env.DSH_HOME.length > 0) return process.env.DSH_HOME;
  const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  return path.resolve(here, "..", "..", "..");
}

/** 打开（必要时初始化）记忆库。 */
export function openMemoryDb(customPath) {
  if (db !== null) return db;
  const home = resolveHome();
  const base = path.join(home, "memory");
  mkdirSync(base, { recursive: true });
  dbPath = customPath ?? path.join(base, "memory.db");
  db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);
  // 轻量迁移：旧库补 source 列
  try {
    const cols = new Set(db.prepare("PRAGMA table_info(memories)").all().map((r) => r.name));
    if (!cols.has("source")) db.exec("ALTER TABLE memories ADD COLUMN source TEXT NOT NULL DEFAULT 'model'");
    if (!cols.has("links")) db.exec("ALTER TABLE memories ADD COLUMN links TEXT NOT NULL DEFAULT '[]'");
    if (!cols.has("layer")) db.exec("ALTER TABLE memories ADD COLUMN layer TEXT NOT NULL DEFAULT 'project'");
    if (!cols.has("embedding")) db.exec("ALTER TABLE memories ADD COLUMN embedding BLOB");
    // 2026-12-14：跨语言列（英文查询走 embedding_xling；此前只查不建不写，英文向量路恒 fail-open）
    if (!cols.has("embedding_xling")) db.exec("ALTER TABLE memories ADD COLUMN embedding_xling BLOB");
  } catch { /* ignore */ }
  // 2026-12-14 C：xling 回填改后台 worker（不阻塞 open）；不再在 open 时同步算
  try { xlingKick() } catch { /* ignore */ }
  // 2026-12-14：bigram 索引自动回填（幂等增量；老库首次打开时补齐，最多 2000 条/次）
  try {
    const miss = Number(db.prepare("SELECT count(*) AS n FROM memories m LEFT JOIN memories_bigram b ON b.id=m.id WHERE m.status='active' AND b.id IS NULL").get().n)
    if (miss > 0) {
      const rows = db.prepare("SELECT m.id, m.title, m.body FROM memories m LEFT JOIN memories_bigram b ON b.id=m.id WHERE m.status='active' AND b.id IS NULL LIMIT 2000").all()
      const ins = db.prepare("INSERT OR REPLACE INTO memories_bigram(id, bigrams) VALUES (?,?)")
      for (const r of rows) { try { ins.run(Number(r.id), bigramsOf(String(r.title ?? "") + " " + String(r.body ?? "").slice(0, 800))) } catch { /* ignore */ } }
    }
  } catch { /* ignore */ }
  return db;
}

export function dbFile() {
  openMemoryDb();
  return dbPath;
}

/** 关闭当前库并清空句柄（切库 / 测试用）。 */
export function closeMemoryDb() {
  try { if (db !== null) db.close(); } catch { /* ignore */ }
  db = null;
  dbPath = "";
}

/** 记忆库根目录（home/memory）。 */
export function memoryHome() {
  return path.join(resolveHome(), "memory");
}

/** 存档目录（home/memory/snapshots）。 */
export function snapshotDir() {
  return path.join(memoryHome(), "snapshots");
}

/** 保存当前记忆库为存档（命名快照，可回滚）。 */
export function saveSnapshot(name) {
  const d = openMemoryDb();
  const safe = String(name || "").replace(/[^\w\u4e00-\u9fa5-]/g, "_").slice(0, 40) || ("snap_" + Date.now());
  const dir = snapshotDir();
  mkdirSync(dir, { recursive: true });
  const target = path.join(dir, safe + ".db");
  // 用 SQLite backup API（VACUUM INTO 兼容；这里用文件复制 + WAL checkpoint）
  try { d.exec("PRAGMA wal_checkpoint(FULL)"); } catch { /* ignore */ }
  const src = path.join(memoryHome(), "memory.db");
  copyFileSync(src, target);
  // 元数据
  const metaPath = path.join(dir, safe + ".json");
  const meta = { name: safe, createdAt: nowIso(), total: Number(d.prepare("SELECT COUNT(*) n FROM memories WHERE status='active'").get().n) };
  writeFileSync(metaPath, JSON.stringify(meta, null, 1), "utf8");
  return meta;
}

/** 列出所有存档。 */
export function listSnapshots() {
  const dir = snapshotDir();
  if (!existsSync(dir)) return [];
  const out = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".db")) continue;
    const name = f.slice(0, -3);
    let meta = { name, createdAt: "", total: 0 };
    try { meta = JSON.parse(readFileSync(path.join(dir, name + ".json"), "utf8")); } catch { /* ignore */ }
    out.push({ ...meta, sizeKB: Math.round(statSync(path.join(dir, f)).size / 1024) });
  }
  return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** 删除存档（只允许删 snapshots 目录内的 .db/.json；拒绝路径穿越）。 */
export function deleteSnapshot(name) {
  const dir = snapshotDir();
  const safe = String(name || "").replace(/[^\w\u4e00-\u9fa5-]/g, "_").slice(0, 40);
  if (!safe) throw new Error("存档名无效");
  const db = path.join(dir, safe + ".db");
  const meta = path.join(dir, safe + ".json");
  // 安全检查：解析后的路径必须仍在 snapshots 目录内
  const norm = path.normalize(db);
  if (!norm.startsWith(path.normalize(dir + path.sep))) throw new Error("拒绝：路径越界");
  if (!existsSync(db)) throw new Error("存档不存在: " + safe);
  rmSync(db, { force: true });
  try { rmSync(meta, { force: true }); } catch { /* ignore */ }
  return { name: safe, deleted: true };
}

/** 从存档恢复（覆盖当前库；恢复前自动备份一份以防误操作）。 */
export function loadSnapshot(name) {
  const dir = snapshotDir();
  const safe = String(name || "").replace(/[^\w\u4e00-\u9fa5-]/g, "_").slice(0, 40);
  const src = path.join(dir, safe + ".db");
  if (!existsSync(src)) throw new Error("存档不存在: " + safe);
  // 自动备份当前
  try { saveSnapshot("_auto-before-load-" + Date.now()); } catch { /* ignore */ }
  closeMemoryDb();
  const dst = path.join(memoryHome(), "memory.db");
  copyFileSync(src, dst);
  try { rmSync(dst + "-wal", { force: true }); rmSync(dst + "-shm", { force: true }); } catch { /* ignore */ }
  openMemoryDb();
  return { name: safe, restored: true };
}

/** 记忆库 store 目录（home/memory/stores/<name>）。 */
export function storeDir(name) {
  return path.join(memoryHome(), "stores", String(name));
}

function nowIso() {
  return new Date().toISOString();
}

const KINDS = new Set(["memory", "decision", "task", "summary", "pointer", "profile", "rule"]);

function clamp01(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.5;
}

/** 遗忘曲线：半衰期默认 30 天。 */
export function decayFactor(lastUsed, halfLifeDays = 30) {
  if (!lastUsed) return 1;
  const t = Date.parse(lastUsed);
  if (!Number.isFinite(t)) return 1;
  const days = Math.max(0, (Date.now() - t) / 86400000);
  return Math.pow(0.5, days / Math.max(1e-6, halfLifeDays));
}

/** 字符 bigram 集合（覆盖率用）。 */
export function bigramSet(text) {
  const t = String(text || "").toLowerCase().replace(/\s+/g, "");
  const out = new Set();
  for (let i = 0; i < Math.max(1, t.length - 1); i++) out.add(t.slice(i, i + 2));
  if (t.length === 1) out.add(t);
  return out;
}

/** 字符 bigram 相似度（去重用）。 */
export function bigramSimilarity(a, b) {
  const grams = (s) => {
    const t = String(s || "").toLowerCase().replace(/\s+/g, "");
    const out = new Map();
    for (let i = 0; i < Math.max(1, t.length - 1); i++) {
      const g = t.slice(i, i + 2);
      out.set(g, (out.get(g) ?? 0) + 1);
    }
    return out;
  };
  const ga = grams(a), gb = grams(b);
  if (ga.size === 0 || gb.size === 0) return 0;
  let dot = 0, na = 0, nb = 0;
  for (const [, v] of ga) na += v * v;
  for (const [, v] of gb) nb += v * v;
  for (const [g, v] of ga) if (gb.has(g)) dot += v * gb.get(g);
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

/** 轻量建边：新记忆与同 scope/session 下最相似的 3 条建立双向 links（相似度 >= 0.4）。 */
function linkSimilar(newId, text, scope, sessionId) {
  const d = openMemoryDb();
  const rows = d.prepare(
    "SELECT id, title, body, links FROM memories WHERE status='active' AND scope=? AND session_id=? AND id != ? ORDER BY id DESC LIMIT 100"
  ).all(scope, sessionId, newId);
  const scored = [];
  for (const r of rows) {
    const sim = bigramSimilarity(String(text), String(r.title) + " " + String(r.body));
    if (sim >= 0.4) scored.push({ id: Number(r.id), sim, links: r.links });
  }
  scored.sort((a, b) => b.sim - a.sim);
  const top = scored.slice(0, 3);
  if (top.length === 0) return;
  const mine = top.map((x) => x.id);
  d.prepare("UPDATE memories SET links=? WHERE id=?").run(JSON.stringify(mine), newId);
  for (const t of top) {
    const arr = JSON.parse(t.links || "[]");
    if (!arr.includes(newId)) arr.push(newId);
    d.prepare("UPDATE memories SET links=? WHERE id=?").run(JSON.stringify(arr.slice(-8)), t.id);
  }
}

/** 计算一条记忆的向量（失败返回 null，检索层 fail-open）。 */
function embedMemory(title, body) {
  try {
    const vec = embedText(String(title) + " " + String(body).slice(0, 400));
    return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
  } catch { return null; }
}

// —— 2026-12-14 C：xling 向量后台回填（worker_threads，不阻塞主线程）——
let xlingWorker = null
let xlingBusy = 0
let xlingKickScheduled = false
function xlingEnsureWorker() {
  if (xlingWorker) return xlingWorker
  try {
    const url = new URL('./xling-worker.mjs', import.meta.url)
    xlingWorker = new Worker(url)
    xlingWorker.on('message', (msg) => {
      xlingBusy = Math.max(0, xlingBusy - 1)
      if (msg && msg.id != null && msg.vec) {
        try { if (db) db.prepare('UPDATE memories SET embedding_xling=? WHERE id=?').run(Buffer.from(new Float32Array(msg.vec).buffer), msg.id) } catch { /* ignore */ }
      }
      if (xlingBusy === 0) xlingKick()
    })
    xlingWorker.on('error', () => { try { xlingWorker.terminate() } catch {} xlingWorker = null; xlingBusy = 0 })
  } catch { xlingWorker = null }
  return xlingWorker
}
function xlingKick() {
  if (xlingKickScheduled) return
  xlingKickScheduled = true
  const run = () => {
    xlingKickScheduled = false
    if (xlingBusy > 0 || !db) return
    try {
      const rows = db.prepare("SELECT id, title, body FROM memories WHERE status='active' AND embedding_xling IS NULL LIMIT 32").all()
      if (!rows.length) return
      const w = xlingEnsureWorker()
      if (!w) return
      for (const r of rows) {
        xlingBusy += 1
        w.postMessage({ id: r.id, text: (String(r.title || '') + ' ' + String(r.body || '')).slice(0, 400) })
      }
    } catch { /* ignore */ }
  }
  try { if (typeof setImmediate === 'function') setImmediate(run); else run() } catch { run() }
}

/** 跨语言（xling 256 维）向量：英文查询走这一列。失败返回 null（fail-open）。 */
function embedMemoryXling(title, body) {
  try {
    const vec = embedX(String(title) + " " + String(body).slice(0, 400), 160);
    return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
  } catch { return null; }
}

// ---------------- bigram 索引（c108 借鉴） ----------------
/** 文本 → bigram 串。中文按 2 字滑窗，英文/数字按词保留（>=2 字符），去重降体积。 */
export function bigramsOf(text) {
  const s = String(text ?? "")
  const out = []
  const cjkSegs = s.match(/[\u4e00-\u9fa5]+/g) || []
  for (const seg of cjkSegs) {
    for (let i = 0; i + 1 < seg.length; i += 1) out.push(seg.slice(i, i + 2))
  }
  const ascii = s.toLowerCase().match(/[a-z0-9_]+/g) || []
  for (const w of ascii) if (w.length >= 2) out.push(w)
  return [...new Set(out)].join(" ")
}

/** 回填缺 bigram 的活跃记忆（幂等，增量）。返回 { total, done }。 */
export function backfillBigram() {
  const d = openMemoryDb()
  let rows = []
  try {
    rows = d.prepare("SELECT m.id, m.title, m.body FROM memories m LEFT JOIN memories_bigram b ON b.id=m.id WHERE m.status='active' AND b.id IS NULL").all()
  } catch { return { total: 0, done: 0 } }
  let done = 0
  const ins = d.prepare("INSERT OR REPLACE INTO memories_bigram(id, bigrams) VALUES (?,?)")
  for (const r of rows) {
    try { ins.run(Number(r.id), bigramsOf(String(r.title ?? "") + " " + String(r.body ?? "").slice(0, 800))); done += 1 } catch { /* ignore */ }
  }
  return { total: rows.length, done }
}

/** 回填：给缺 embedding_xling 的活跃记忆补算跨语言向量（幂等增量，最多 200 条/次）。 */
export function backfillXling(limit = 200) {
  const d = openMemoryDb()
  let rows = []
  try {
    rows = d.prepare("SELECT id, title, body FROM memories WHERE status='active' AND embedding_xling IS NULL LIMIT ?").all(Number(limit) || 200)
  } catch { return { total: 0, done: 0 } }
  let done = 0
  const upd = d.prepare("UPDATE memories SET embedding_xling=? WHERE id=?")
  for (const r of rows) {
    try { const buf = embedMemoryXling(r.title, r.body); if (buf) { upd.run(buf, r.id); done += 1 } } catch { /* ignore */ }
  }
  return { total: rows.length, done }
}

/** 回填：给所有缺 embedding 的活跃记忆补算向量。 */
export function backfillEmbeddings() {
  const d = openMemoryDb();
  const rows = d.prepare("SELECT id, title, body FROM memories WHERE status='active' AND embedding IS NULL").all();
  let done = 0;
  for (const r of rows) {
    const buf = embedMemory(r.title, r.body);
    if (buf) { d.prepare("UPDATE memories SET embedding=? WHERE id=?").run(buf, r.id); done += 1; }
  }
  return { total: rows.length, done };
}

// ---------------- 信任门（学 meow：注册表放 home，工作区库不可信） ----------------
function trustFile() {
  return path.join(resolveHome(), "memory", "trusted.json");
}

function hashWorkspace(p) {
  return createHash("sha256").update(String(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()).digest("hex").slice(0, 32);
}

/** 读取信任的工作区哈希表；fail-open（文件不可读 → 返回 null 表示门未启用）。 */
export function loadTrust() {
  try {
    const raw = JSON.parse(readFileSync(trustFile(), "utf8"));
    return { workspaces: Array.isArray(raw.workspaces) ? raw.workspaces : [] };
  } catch { return null; }
}

/** 登记工作区为可信。 */
export function trustWorkspace(workspace) {
  const t = loadTrust() ?? { workspaces: [] };
  const h = hashWorkspace(workspace);
  if (!t.workspaces.includes(h)) t.workspaces.push(h);
  writeFileSync(trustFile(), JSON.stringify({ ...t, updatedAt: nowIso() }, null, 1), "utf8");
  return h;
}

/** 工作区是否可信（门未启用 → 一律可信 fail-open）。 */
export function isTrusted(workspace) {
  const t = loadTrust();
  if (t === null) return true; // 门未启用
  const ws = String(workspace ?? "").trim();
  if (!ws) return true; // 空 = 本机（distill/compaction 自动写入），非外部内容
  const h = hashWorkspace(ws);
  return t.workspaces.includes(h);
}

/** 同步一条记忆的 bigram 索引（幂等；bigramsOf 声明提升，可前向引用）。 */
function syncBigram(d, id, title, body) {
  try {
    d.prepare("INSERT OR REPLACE INTO memories_bigram(id, bigrams) VALUES (?,?)")
      .run(Number(id), bigramsOf(String(title ?? "") + " " + String(body ?? "").slice(0, 800)))
  } catch { /* ignore */ }
}

/** 写入一条记忆；相似度 > 0.9 时更新旧条并返回 {updated:true}。 */
export function writeMemory(record) {
  const d = openMemoryDb();
  const scope = record.scope === "session" ? "session" : "global";
  const sessionId = scope === "session" ? String(record.sessionId ?? "") : "";
  // 【校验】2026-12-08：session scope 必须有 sessionId（否则会产生「无主记忆」，一直参与召回）
  if (scope === "session" && !sessionId) {
    throw new Error("writeMemory: session scope requires sessionId (batch import must pass it)")
  }
  const title = String(record.title ?? "").trim();
  if (!title) throw new Error("memory_write: title is required");
  const kind = KINDS.has(String(record.kind)) ? String(record.kind) : "memory";
  // 2026-12-08 修：decision 原先映射到 "fact"（把决策当成数值事实），不合理
const LAYER_BY_KIND = { profile: "profile", task: "task", decision: "project", summary: "log", pointer: "project", memory: "project", rule: "rules" };
  const layer = String(record.layer ?? LAYER_BY_KIND[kind] ?? "project");
  // 压缩摘要需要完整保留（八段式常超 4000 字符），其余记忆维持 4000
  const bodyLimit = kind === "summary" ? 8000 : 4000;
  const body = String(record.body ?? "").slice(0, bodyLimit);
  const tagsArr = Array.isArray(record.tags) ? record.tags.map(String) : [];
  const trusted = isTrusted(record.workspace ?? "");
  if (!trusted) tagsArr.push("untrusted");
  const tags = JSON.stringify(tagsArr);
  // 未信任工作区写入的记忆：importance 压到 30%（污染隔离，不拒绝——历史遗留内容仍可查）
  const importance = clamp01((record.importance ?? 0.5) * (trusted ? 1 : 0.3));
  const source = String(record.source ?? "model");
  const sourceRef = String(record.sourceRef ?? "");
  const nextHint = String(record.nextHint ?? "");
  const workspace = String(record.workspace ?? "");

  // 主题摘要类（"近期主题：A、B、C"）：同会话当天只留一条，命中则更新（不产垃圾）
  if (/^近期主题/.test(title)) {
    try {
      const nowD = new Date();
      const localMidnight = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate());
      const prev = d.prepare(
        "SELECT id FROM memories WHERE status='active' AND scope=? AND session_id=? AND title LIKE '近期主题%' AND created_at >= ? ORDER BY id DESC LIMIT 1"
      ).get(scope, sessionId, localMidnight.toISOString());
      if (prev) {
        d.prepare(
          "UPDATE memories SET title=?, body=?, tags=?, importance=MAX(importance,?), next_hint=?, last_used=?, use_count=use_count+1 WHERE id=?"
        ).run(title, body, tags, importance, nextHint, nowIso(), Number(prev.id));
        syncBigram(d, prev.id, title, body);
        return { id: Number(prev.id), updated: true, quality: null, merged: 'topic' };
      }
    } catch { /* ignore */ }
  }

  // 去重：同 scope 内找最近 20 条同类，比较 title+body 相似度
  const candidates = d.prepare(
    "SELECT id, title, body FROM memories WHERE status='active' AND scope=? AND session_id=? ORDER BY id DESC LIMIT 20"
  ).all(scope, sessionId);
  for (const c of candidates) {
    // 合并阈值 0.94 → 0.78（学小鲸鱼：写入前查重 ≥0.78 → 更新不新建；防复读机节点）
    if (bigramSimilarity(title + body, String(c.title) + String(c.body)) > 0.78) {
      d.prepare(
        "UPDATE memories SET title=?, body=?, tags=?, kind=?, importance=MAX(importance,?), next_hint=?, source_ref=?, last_used=?, use_count=use_count+1 WHERE id=?"
      ).run(title, body, tags, kind, importance, nextHint, sourceRef, nowIso(), c.id);
      syncBigram(d, c.id, title, body);
      try { linkSimilar(Number(c.id), title + " " + body, scope, sessionId); } catch { /* ignore */ }
      return { id: Number(c.id), updated: true, quality: null };
    }
  }

  // 【状态 upsert】2026-12-09：状态类记忆（同一 key 只有一份真的）写入前 supersede 旧版本
  // 理由：之前「当前工作方向」6 条并存，注入时 4 条重复（另一个对话的反馈）
  try {
    const stateKeyMatch = /^(当前工作方向|项目状态|当前阶段|state:)/.exec(title)
    if (stateKeyMatch) {
      d.prepare("UPDATE memories SET status='superseded' WHERE title LIKE ? AND status='active' AND title != ?").run(stateKeyMatch[1] + '%', title)
    }
  } catch { /* ignore */ }
  const info = d.prepare(
    "INSERT INTO memories (scope, session_id, workspace, kind, layer, title, body, tags, importance, embedding, embedding_xling, source, source_ref, next_hint, created_at, last_used) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
  ).run(scope, sessionId, workspace, kind, layer, title, body, tags, importance, embedMemory(title, body), null /* 2026-12-14 C：xling 改后台回填，写入不阻塞 */, source, sourceRef, nextHint, nowIso(), nowIso());
  try { xlingKick() } catch { /* ignore */ }
  const newId = Number(info.lastInsertRowid);
  syncBigram(d, newId, title, body);
  try { linkSimilar(newId, title + " " + body, scope, sessionId); } catch { /* ignore */ }
  // 质量分（门控：规则纠错 + CNN 快筛 + 7.5M 精判；不拒绝写入，只作参考）
  let quality = null;
  let qSource = null;
  let qRaw = null;
  try {
    const q = judgeQuality(String(title) + " " + String(body).slice(0, 48), String(title));
    quality = q.score; qSource = q.source; qRaw = q.raw;
  } catch {
    try { quality = qualityScore(String(title) + " " + String(body).slice(0, 48)); qSource = "cnn"; } catch { /* ignore */ }
  }
  // quality / 原始分 / 来源 落库（列不存在时静默跳过）
  if (quality !== null) {
    try {
      d.prepare("UPDATE memories SET quality=?, quality_raw=?, quality_source=? WHERE id=?")
        .run(Number(quality), qRaw === null ? null : Number(qRaw), qSource, newId);
    } catch {
      try { d.prepare("UPDATE memories SET quality=? WHERE id=?").run(Number(quality), newId); } catch { /* column missing */ }
    }
  }
  // 概念版 P0·元认知：confidence = quality × 来源权重（user > model > compaction）
  try {
    const SRC_W = { model: 1.0, compaction: 0.9, promotion: 0.9, merge: 0.95 };
    const conf = Math.max(0, Math.min(1, (quality ?? 0.5) * (SRC_W[source] ?? 0.8)));
    d.prepare("UPDATE memories SET confidence=? WHERE id=?").run(conf, newId);
  } catch { /* column missing */ }
  // 每日配额计数：所有新增记忆都记一笔（更新已有条目不计）
  let quota = null
  try {
    const q = dailyQuota(30)
    q.consume()
    const used = q.used + 1
    quota = { used, limit: q.limit, exceeded: used > q.limit }
  } catch { /* ignore */ }
  return { id: newId, updated: false, quality, quota };
}

function rowToMemory(r) {
  return {
    id: Number(r.id), scope: r.scope, sessionId: r.session_id, workspace: r.workspace,
    kind: r.kind, layer: r.layer, title: r.title, body: r.body, tags: JSON.parse(r.tags || "[]"),
    importance: Number(r.importance), source: r.source, links: JSON.parse(r.links || '[]'), sourceRef: r.source_ref, nextHint: r.next_hint,
    status: r.status, createdAt: r.created_at, lastUsed: r.last_used,
    useCount: Number(r.use_count), effectiveScore: Number(r.effective_score ?? 0)
  };
}

/** 联想扩展：沿命中的 links 取邻居（去重、最多 limit 条）。 */
export function expandLinks(ids, limit = 2) {
  const d = openMemoryDb();
  const out = [];
  const seen = new Set(ids);
  for (const id of ids) {
    const row = d.prepare("SELECT links FROM memories WHERE id=? AND status='active'").get(id);
    const links = JSON.parse(row?.links || "[]");
    for (const lid of links) {
      if (seen.has(lid)) continue;
      seen.add(lid);
      const m = d.prepare("SELECT * FROM memories WHERE id=? AND status='active'").get(lid);
      if (m) out.push(rowToMemory(m));
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** 子纠正：剪掉 from→to 的联想边，并记一条反馈（供自学习）。 */
export function cutLink(fromId, toId, note = '') {
  const d = openMemoryDb();
  const row = d.prepare("SELECT links FROM memories WHERE id=? AND status='active'").get(fromId);
  if (!row) return { cut: false };
  const links = JSON.parse(row.links || "[]").filter((x) => Number(x) !== Number(toId));
  d.prepare("UPDATE memories SET links=? WHERE id=?").run(JSON.stringify(links), fromId);
  d.prepare("INSERT INTO recall_log (query, hit_ids, scope, session_id, created_at) VALUES (?,?,?,?,?)")
    .run('correct:' + fromId + '->' + toId + (note ? ' ' + note : ''), JSON.stringify([fromId, toId]), 'feedback', '', nowIso());
  return { cut: true, remaining: links };
}

// ---------------- 自动记忆提炼（计划书 §19）：候选 → 打分 → 沉淀 ----------------
const STOP_BIGRAMS = new Set([
  "的的", "了的", "是我", "我是", "我们", "你们", "他们", "这个", "那个", "这些", "那些",
  "可以", "没有", "什么", "怎么", "如何", "为什么", "因为", "所以", "如果", "然后",
  "还是", "或者", "而且", "但是", "就是", "一个", "一些", "东西", "事情", "时候", "地方",
  "问题", "现在", "今天", "明天", "昨天", "已经", "正在", "将要", "需要", "应该", "可能",
  "觉得", "知道", "看到", "听到", "进行", "通过", "根据", "按照", "关于", "对于",
  "一下", "一样", "这样", "那样", "有点", "不过", "其实", "真的", "非常", "特别",
  // 2026-12-01 扩充：疑问/口语/英文通用词不应当候选
  "哪些", "哪个", "多少", "几个", "哪个", "什么", "怎么样", "好不好", "对不对",
  "好的", "收到", "谢谢", "嗯嗯", "哈哈", "嘻嘻", "ok", "OK", "okay",
  "query", "test", "hello", "null", "undefined", "true", "false",
  "东西", "这个", "那个", "一些", "一点", "一下", "然后", "但是", "而且",
]);
const EXPLICIT_CUE_RE = /记住|我叫|以后|别再|必须|截止|约定|偏好|不要|下次|提醒我|我喜欢|我习惯|不加|别加|不用加|别用|不使用|不要写|不要放|保持|统一|风格|格式/;
const FACT_LIKE_RE = /[0-9]{1,4}|[一二三四五六七八九十百千万]|年|月|日|号|点|版本|端口|路径|地址/;

/** 词表命中（词表优先，避免模型误杀低频词）。 */
let dictCache = null;
function DICT_HAS(word) {
  try {
    if (!dictCache) {
      const p = path.join(resolveHome(), "memory", "dict.json");
      const raw = JSON.parse(readFileSync(p, "utf8"));
      dictCache = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : new Set(raw);
    }
    return dictCache instanceof Set ? dictCache.has(word) : Object.hasOwn(dictCache, word);
  } catch { return false; }
}

/** 实体提取：只收有指代价值的东西。
 *  旧版把路径按空格切碎、数字日期当实体、英文单词全收，累积了 5977 条垃圾。
 *  现在：路径整体匹配、数字日期不收、英文只收驼峰/全大写、长度 3-60。 */
const ENTITY_PATTERNS = [
  /[A-Z]:\\\\[^\n\r"'\u0060]{2,60}/g,
  /\b[A-Z][A-Za-z0-9]{2,20}\b/g,
  /\b[A-Z]{2,}\b/g,
];
const ENTITY_STOP = new Set(['External', 'Report', 'Users', 'Pictures', 'Screenshots', 'User', 'Temp', 'Windows', 'Program', 'AppData', 'Local', 'Roaming']);
export function extractEntities(text) {
  const out = [];
  for (const re of ENTITY_PATTERNS) {
    const ms = String(text).match(re);
    if (ms) for (const m of ms.slice(0, 6)) {
      const v = m.trim();
      if (v.length < 3 || v.length > 60) continue;
      if (/^\d+$/.test(v)) continue;
      if (ENTITY_STOP.has(v)) continue;
      out.push(v);
    }
  }
  return [...new Set(out)].slice(0, 6);
}

/** 存实体（每轮调用，轻量）。 */
export function storeEntities(text, sessionId, round = 0) {
  const d = openMemoryDb();
  const ents = extractEntities(text);
  const now = nowIso();
  for (const e of ents) {
    d.prepare("INSERT INTO entities (entity, value, session_id, round, created_at) VALUES (?,?,?,?,?)").run(e, String(text).slice(0, 200), String(sessionId ?? ""), Number(round), now);
  }
  return ents.length;
}

/** 实体检索：我以前说过 X → 找 entity 匹配 → 返回来源会话/轮次。 */
export function searchEntities(term, limit = 10) {
  const d = openMemoryDb();
  const q = String(term ?? "").trim();
  if (!q) return [];
  return d.prepare("SELECT entity, value, session_id, round, created_at FROM entities WHERE entity LIKE ? OR value LIKE ? ORDER BY id DESC LIMIT ?").all("%" + q + "%", "%" + q + "%", Number(limit) || 10);
}

/** 对话检索（MaxSim，token 级）：未沉淀的对话内容 → 找"上次聊过"。 */
export function searchConversations(query, opts = {}) {
  const dbg = { scanned: 0, msgs: 0, scored: 0 };
  const days = Math.min(9, Math.max(1, Number(opts.days ?? sessionsDays())));
  const topK = Math.max(1, Math.min(20, Number(opts.topK ?? 5)));
  const base = path.join(resolveHome(), "sessions");
  const cutoff = Date.now() - days * 86400000;
  // 同步（工具 execute 不支持 async）
  const rd = readdirSync, st = statSync, rf = readFileSync;
  const zd = zstdDecompressSync;
  const qv = encodeTokens(String(query ?? ""));
  if (!qv || !qv.vec || qv.len === 0) return [];
  const hits = [];
  let dirs = [];
  try { dirs = rd(base); } catch { return []; }
  for (const ws of dirs) {
    const wsDir = path.join(base, ws);
    let sessDirs = [];
    try { sessDirs = rd(wsDir).filter((d) => d.startsWith("session-")); } catch { continue; }
    for (const sd of sessDirs) {
      const sdir = path.join(wsDir, sd);
      // 用账本文件 mtime（目录 mtime 不随写入更新）
      let mtime = 0;
      try { mtime = st(path.join(sdir, "session.v4.jsonl.zstd")).mtimeMs; } catch { continue; }
      if (mtime < cutoff) continue;
      dbg.scanned += 1;
      try {
        const zbuf = rf(path.join(sdir, "session.v4.jsonl.zstd"));
        const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
        const offs = [];
        let at = 0;
        for (;;) { const k = zbuf.indexOf(magic, at); if (k < 0) break; offs.push(k); at = k + 4; }
        const msgs = [];
        for (let i = Math.max(0, offs.length - 10); i < offs.length; i += 1) {
          const s = offs[i], e = i + 1 < offs.length ? offs[i + 1] : zbuf.length;
          let t = '';
          try { t = zd(zbuf.subarray(s, e)).toString("utf8"); } catch { continue; }
          for (const line of t.split("\n")) {
            if (!line.includes("message")) continue;
            try {
              const j = JSON.parse(line);
              // 只取 user/assistant 的自然语言（跳过 tool/result/system——工具输出会稀释检索）
              if (j.type === "tool/result" || j.type === "tool/call") continue;
              const role = j.data?.message?.role ?? j.data?.role;
              if (role && role !== "user" && role !== "assistant") continue;
              const content = j.data?.content ?? j.data?.message?.content ?? [];
              const txt = Array.isArray(content) ? content.map((b) => b?.text ?? "").join(" ") : "";
              if (txt.length > 30) msgs.push(txt.slice(0, 600));
            } catch { /* ignore */ }
          }
        }
        dbg.msgs += msgs.length;
        for (const m of msgs) {
          let dv = null;
          try { dv = encodeTokens(m); } catch { continue; }
          dbg.scored += 1;
          if (!dv || !dv.vec) continue;
          const s2 = maxsim(qv, dv);
          if (s2 > 0.35) hits.push({ session: sd, text: m.slice(0, 200), score: Math.round(s2 * 1000) / 1000 });
        }
      } catch { /* ignore */ }
    }
  }
  hits.sort((a, b) => b.score - a.score);
  if (opts.debug) console.log('conv debug:', JSON.stringify(dbg));
  return hits.slice(0, topK);
}

/** 活跃会话沉淀（A）：扫描最近 N 天修改的会话账本 → 提取消息 → 蒸馏。 */
export async function distillSessions(opts = {}) {
  const days = Math.min(9, Math.max(1, Number(opts.days ?? sessionsDays())));
  const base = path.join(resolveHome(), "sessions");
  const cutoff = Date.now() - days * 86400000;
  const { readdirSync: rd, statSync: st, readFileSync: rf } = await import("node:fs");
  const { zstdDecompressSync: zd } = await import("node:zlib");
  const out = { scanned: 0, distilled: 0, written: 0, sessions: [] };
  let dirs = [];
  try { dirs = rd(base); } catch { return out; }
  for (const ws of dirs) {
    const wsDir = path.join(base, ws);
    let sessDirs = [];
    try { sessDirs = rd(wsDir).filter((d) => d.startsWith("session-")); } catch { continue; }
    for (const sd of sessDirs) {
      const sdir = path.join(wsDir, sd);
      let mtime = 0;
      try { mtime = st(sdir).mtimeMs; } catch { continue; }
      if (mtime < cutoff) continue;
      out.scanned += 1;
      // 读账本最后几帧
      try {
        const zbuf = rf(path.join(sdir, "session.v4.jsonl.zstd"));
        const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
        const offs = [];
        let at = 0;
        for (;;) { const k = zbuf.indexOf(magic, at); if (k < 0) break; offs.push(k); at = k + 4; }
        const texts = [];
        for (let i = Math.max(0, offs.length - 6); i < offs.length; i += 1) {
          const s = offs[i], e = i + 1 < offs.length ? offs[i + 1] : zbuf.length;
          let t = '';
          try { t = zd(zbuf.subarray(s, e)).toString("utf8"); } catch { continue; }
          for (const line of t.split("\n")) {
            if (!line.includes("message")) continue;
            try {
              const j = JSON.parse(line);
              const content = j.data?.content ?? j.data?.message?.content ?? [];
              const txt = Array.isArray(content) ? content.map((b) => b?.text ?? "").join(" ") : "";
              if (txt.length > 30) texts.push(txt);
            } catch { /* ignore */ }
          }
        }
        if (texts.length === 0) continue;
        out.distilled += 1;
        // 只取最近 60 条消息（全历史拼接会超长导致拆句异常）
        const recentMsgs = texts.slice(-60).map((t) => String(t).slice(0, 300));
        const r = distillWindow(recentMsgs.join("\n"), sd, { maxPick: 5 });
        out.written += (r.written ?? []).length;
        out.sessions.push({ session: sd.slice(0, 20), written: (r.written ?? []).length });
      } catch { /* ignore */ }
    }
  }
  return out;
}

/** 活跃会话沉淀：扫描最近 N 天（1-9，UI 拖动）的会话。 */
export function sessionsDays() {
  const file = path.join(resolveHome(), "memory", "settings.json");
  try { const j = JSON.parse(readFileSync(file, "utf8")); const n = Number(j.sessionsDays ?? 3); return Math.min(9, Math.max(1, n)); }
  catch { return 3; }
}
export function setSessionsDays(days) {
  const file = path.join(resolveHome(), "memory", "settings.json");
  let j = {};
  try { j = JSON.parse(readFileSync(file, "utf8")); } catch { /* new */ }
  j.sessionsDays = Math.min(9, Math.max(1, Number(days) || 3));
  writeFileSync(file, JSON.stringify(j, null, 1), "utf8");
  return j.sessionsDays;
}

/** 自学习配置（开关 + 触发间隔 recall_log 条数）。 */
export function selflearnConfig() {
  const file = path.join(resolveHome(), "memory", "selflearn", "config.json");
  try { const j = JSON.parse(readFileSync(file, "utf8")); return { enabled: j.enabled !== false, interval: Number(j.interval ?? 20) || 20 }; }
  catch { return { enabled: true, interval: 20 }; }
}
export function setSelflearnConfig(patch) {
  const file = path.join(resolveHome(), "memory", "selflearn", "config.json");
  const cur = selflearnConfig();
  const next = { enabled: patch.enabled !== undefined ? !!patch.enabled : cur.enabled, interval: Number(patch.interval ?? cur.interval) || 20 };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(next, null, 1), "utf8");
  return next;
}

/** 自学习命中统计（历史记录）。 */
export function selflearnStats(limit = 20) {
  const file = path.join(resolveHome(), "memory", "selflearn", "state.json");
  let st = {};
  try { st = JSON.parse(readFileSync(file, "utf8")); } catch { /* new */ }
  let hist = [];
  try { hist = JSON.parse(readFileSync(path.join(resolveHome(), "memory", "selflearn", "history.json"), "utf8")); } catch { /* new */ }
  return {
    config: selflearnConfig(),
    last: { at: st.lastCycleAt ?? null, baseRate: st.lastBaseRate ?? null, newRate: st.lastNewRate ?? null },
    history: hist.slice(-limit),
  };
}
export function appendSelflearnHistory(entry) {
  const file = path.join(resolveHome(), "memory", "selflearn", "history.json");
  let hist = [];
  try { hist = JSON.parse(readFileSync(file, "utf8")); } catch { /* new */ }
  hist.push({ at: nowIso(), ...entry });
  if (hist.length > 100) hist = hist.slice(-100);
  writeFileSync(file, JSON.stringify(hist, null, 1), "utf8");
  return hist.length;
}

/** 每轮：从用户消息提取 2-gram 候选并打分（只存 score>=4 的，避免噪声）。 */
export function scanCandidates(userText) {
  const text = String(userText ?? "");
  if (text.trim().length === 0) return { stored: 0 };
  const d = openMemoryDb();
  // 候选生成：真分词（jieba 词表 + 最大匹配），不再用 n-gram 滑窗（会产生"候发"/"布肯"碎片）。
  const grams = new Set(segment(text));
  const explicit = EXPLICIT_CUE_RE.test(text) ? 5 : 0;
  const factLike = FACT_LIKE_RE.test(text) ? 2 : 0;
  const now = nowIso();
  let stored = 0;
  // 碎片过滤（2026-12-02）：OOV bigram 会产生"的记/忆不/是未"这类跨词碎片
  const FRAG_START = new Set(['的','了','是','不','在','就','都','很','没','我','你','他','她','它','们','这','那','么','呢','吗','吧','啊','呀','哦','嗯','个','一','二','三','小','要','来','去','说','看','人','有','些','万','条','设','计','记','忆'])
  const FRAG_END = new Set(['的','了','是','不','在','就','都','很','没','我','你','他','她','它','们','这','那','么','呢','吗','吧','啊','呀','哦','嗯','个','一','二','三','要','来','去','说','看','有','些','记','忆'])
  const isFrag = (t) => {
    if (t.length < 2) return true
    if (FRAG_START.has(t[0]) || FRAG_END.has(t[t.length - 1])) return true
    // 纯虚字组合
    if (/^[的了是不在就都很没我你他她它们这那么呢吗吧啊呀哦嗯个一二三]+$/.test(t)) return true
    // 介词/连词开头 + 高频字（"从多/到多/和少"这类跨词）——模型会误放，规则兜底
    if (/^[从到和与及或但而因对将为把被比给让往向于在]/.test(t) && /[多少大小好坏高低长短强弱]/.test(t[1] ?? '')) return true
    // 2026-12-11：另对话反馈的三个漏网模式
    if (/^[\d.,]+$/.test(t)) return true          // 纯数字/小数（0.66 / 1,234）
    if (/^\d/.test(t)) return true                // 数字开头（1.PMR / 2026年）
    if (/^[a-z]{4,}$/.test(t)) return true         // 小写英文碎片（ongestion；英文不进中文主题）
    if (/^[a-z]+$/i.test(t) && t.length < 4) return true  // 超短英文（ok/pm）
    return false
  }
  for (const g of grams) {
    if (STOP_BIGRAMS.has(g)) continue;
    if (isFrag(g)) continue;
    // 词判定模型（交付方案：词表优先 + 模型兜底 + 只做否定）
    try {
      if (!DICT_HAS(g)) {
        const ws = isWordScore(g)
        if (ws < 0.3) continue  // 明显碎片 → 丢弃
      }
    } catch { /* fail-open */ }
    const row = d.prepare("SELECT rounds, count FROM candidates WHERE term=?").get(g);
    const isNew = row === undefined;
    const rounds = (row?.rounds ?? 0) + 1;
    const count = (row?.count ?? 0) + 1;
    // 频次用对数，避免高频通用词（"模型"/"影响"）线性堆到饱和
    const freq = Math.min(2, Math.log(1 + rounds) / Math.log(8));
    const recurring = rounds >= 2 ? 1 : 0;
    // 区分度：词长越长越可能是专业术语；2 字常见词天然打折
    const lenBoost = g.length >= 3 ? 1 : 0.5;
    const score = (explicit + factLike + freq + recurring + 0.5 * Math.min(1, count / 10)) * lenBoost;
    if (score < 4) {
      // 已有候选更新计数（供后续复现），新候选不存
      if (!isNew) d.prepare("UPDATE candidates SET rounds=?, count=?, last_seen=? WHERE term=?").run(rounds, count, now, g);
      continue;
    }
    d.prepare(
      "INSERT INTO candidates (term, rounds, count, score, first_seen, last_seen, promoted) VALUES (?,?,?,?,?,?,0) " +
      "ON CONFLICT(term) DO UPDATE SET rounds=?, count=?, score=?, last_seen=?"
    ).run(g, rounds, count, score, now, now, rounds, count, score, now);
    stored += 1;
  }
  return { stored };
}

/** 候选池透明度（黑箱拆解）：列出候选词 + 状态 + 为什么没提升。 */
export function candidatesStats(limit = 50) {
  const d = openMemoryDb();
  const rows = d.prepare("SELECT term, rounds, count, score, promoted, first_seen, last_seen FROM candidates ORDER BY score DESC LIMIT ?").all(Number(limit) || 50);
  const total = Number(d.prepare("SELECT COUNT(*) n FROM candidates").get().n);
  const promoted = Number(d.prepare("SELECT COUNT(*) n FROM candidates WHERE promoted=1").get().n);
  const ready = rows.filter((r) => r.promoted === 0 && r.score >= 6 && String(r.term).length >= 2).length;
  return {
    total, promoted, pending: total - promoted, ready,
    // 聚合规则（透明）
    rules: { minScore: 6, minWords: 3, minLen: 2 },
    items: rows.map((r) => ({
      term: r.term, rounds: r.rounds, count: r.count, score: Number(r.score),
      promoted: !!r.promoted,
      // 为什么没提升
      reason: r.promoted ? '已提升' : (Number(r.score) < 6 ? '分数不足（<6）' : (String(r.term).length < 2 ? '太短' : '待聚合（需 3 词）')),
    })),
  };
}

/** dream：把 score>=6 且未 promoted 的候选聚合成一条"粗记忆"。 */
export function promoteCandidates(sessionId = "") {
  const d = openMemoryDb();
  // 3–4 字完整词优先（2 字滑窗碎片如"后回"不进标题）
  const rows = d.prepare("SELECT term, rounds, score, length(term) AS len FROM candidates WHERE promoted=0 AND score>=6 ORDER BY (CASE WHEN length(term) >= 3 THEN 1 ELSE 0 END) DESC, score DESC LIMIT 12").all();
  if (rows.length === 0) return { promoted: 0 };
  // 真分词后 2 字词也是干净词；只过滤单字/纯数字
  const strong = rows.filter((r) => r.term.length >= 2 && !/^[0-9]+$/.test(r.term));
  if (strong.length < 3) return { promoted: 0 };
  // 去子串：保留更长的完整词
  const kept = strong.filter((r) => !strong.some((o) => o !== r && o.term.length > r.term.length && o.term.includes(r.term)));
  if (kept.length < 3) return { promoted: 0 };
  // 自然语言 body（给质量分类器判断；模板片段会被判低分）
  const names = kept.slice(0, 3).map((r) => r.term).join('、');
  const body = '近期反复出现的主题：' + names + '。这些词在最近的对话里出现了 ' + kept.map((r) => r.term + ' ' + r.rounds + ' 轮').join('、') + '，可能是正在进行的工作方向。';
  // 质量门控：分类器判定不像记忆条目的直接丢弃
  try {
    const q = qualityScore(body);
    // 阈值 0.15：模板句本身分低（但分词已消灭碎片），只挡明显垃圾
    if (q !== null && q < 0.1) return { promoted: 0, rejectedByQuality: q };
  } catch { /* 分类器不可用 → fail-open */ }
  // 方案 A（合并）：同 scope/会话 当天已有"近期主题" → 更新（不新增，避免 5 条噪音）
  let id = null;
  try {
    const scope = sessionId ? "session" : "global";
    const day = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const existing = d.prepare(
      "SELECT id FROM memories WHERE status='active' AND kind='memory' AND title LIKE '近期主题：%' AND date(created_at)=? AND scope=? AND COALESCE(session_id,'')=? ORDER BY id DESC LIMIT 1"
    ).get(day, scope, sessionId ? String(sessionId) : "");
    if (existing) {
      d.prepare("UPDATE memories SET title=?, body=?, importance=?, last_used=? WHERE id=?")
        .run("近期主题：" + names, body, Math.min(0.85, 0.5 + 0.05 * kept.length), nowIso(), Number(existing.id));
      id = Number(existing.id);
    }
  } catch { /* fallback insert */ }
  if (!id) {
    id = writeMemory({
      scope: sessionId ? "session" : "global",
      sessionId,
      kind: "memory",
      layer: "project",
      title: "近期主题：" + names,
      body,
      importance: Math.min(0.85, 0.5 + 0.05 * kept.length),
      tags: ["auto-extracted"],
      source: "model",
      nextHint: "如果这些主题对应未完成的工作，下次继续时先看这里",
    });
  }
  const stmt = d.prepare("UPDATE candidates SET promoted=1 WHERE term=?");
  for (const r of kept) stmt.run(r.term);
  return { promoted: kept.length, id: typeof id === 'object' ? id.id : id };
}

/** dream：清理 14 天未出现的候选。 */
// ---------------- 待提取区（流程图⑥「待提取区」） ----------------
export function addPending(rec = {}) {
  const d = openMemoryDb()
  const title = String(rec.title ?? "").trim()
  if (!title) return null
  const sid = String(rec.sessionId ?? "")
  try {
    const recent = d.prepare("SELECT id, title FROM pending_memories WHERE session_id=? ORDER BY id DESC LIMIT 20").all(sid)
    const hit = recent.find((r) => bigramSimilarity(title, String(r.title ?? "")) > 0.78)
    if (hit) {
      d.prepare("UPDATE pending_memories SET hits=hits+1, score=score+0.1, last_seen=? WHERE id=?").run(nowIso(), hit.id)
      return { id: Number(hit.id), updated: true }
    }
    const info = d.prepare(
      "INSERT INTO pending_memories (session_id, title, body, type, layer, importance, score, hits, created_at, last_seen) VALUES (?,?,?,?,?,?,?,?,?,?)"
    ).run(sid, title, String(rec.body ?? "").slice(0, 1000), String(rec.type ?? ""), String(rec.layer ?? "project"), Number(rec.importance ?? 0.5), Number(rec.score ?? 0.4), 1, nowIso(), nowIso())
    return { id: Number(info.lastInsertRowid), updated: false }
  } catch (e) { return { error: String(e).slice(0, 100) } }
}

export function listPending(opts = {}) {
  const d = openMemoryDb()
  const sid = String(opts.sessionId ?? "")
  const limit = Math.max(1, Math.min(100, Number(opts.limit ?? 20)))
  try {
    const rows = sid
      ? d.prepare("SELECT * FROM pending_memories WHERE session_id=? ORDER BY score DESC, hits DESC LIMIT ?").all(sid, limit)
      : d.prepare("SELECT * FROM pending_memories ORDER BY score DESC, hits DESC LIMIT ?").all(limit)
    return rows.map((r) => ({ id: Number(r.id), title: r.title, body: r.body, type: r.type, layer: r.layer, importance: Number(r.importance), score: Number(r.score), hits: Number(r.hits) }))
  } catch { return [] }
}

export function promotePending(id) {
  const d = openMemoryDb()
  try {
    const r = d.prepare("SELECT * FROM pending_memories WHERE id=?").get(Number(id))
    if (!r) return { ok: false, error: "not-found" }
    const res = writeMemory({
      scope: r.session_id ? "session" : "global", sessionId: r.session_id, kind: "memory", layer: r.layer,
      title: r.title, body: r.body, importance: r.importance, source: "promotion", tags: ["promoted-pending"],
    })
    d.prepare("DELETE FROM pending_memories WHERE id=?").run(Number(id))
    return { ok: true, memoryId: res?.id }
  } catch (e) { return { ok: false, error: String(e).slice(0, 100) } }
}

export function dropPending(id) {
  const d = openMemoryDb()
  try { d.prepare("DELETE FROM pending_memories WHERE id=?").run(Number(id)); return { ok: true } } catch { return { ok: false } }
}

export function decayCandidates() {
  const d = openMemoryDb();
  const cutoff = new Date(Date.now() - 14 * 86400000).toISOString();
  const info = d.prepare("DELETE FROM candidates WHERE last_seen < ?").run(cutoff);
  return { removed: Number(info.changes ?? 0) };
}

/** 话题偏离检测（学 meow）：当前消息向量与最近会话记忆的最大相似度。低于阈值 = 疑似新话题。 */
export function topicDrift(queryText, sessionId, limit = 20) {
  try {
    const d = openMemoryDb();
    const rows = d.prepare(
      "SELECT id, embedding FROM memories WHERE status='active' AND scope='session' AND session_id=? AND embedding IS NOT NULL ORDER BY id DESC LIMIT ?"
    ).all(String(sessionId), Math.max(1, Number(limit) || 20));
    if (rows.length === 0) return { maxSim: null, isNewTopic: false };
    const qv = embedText(String(queryText).slice(0, 300));
    let maxSim = -1;
    for (const r of rows) {
      const arr = new Float32Array(r.embedding.buffer, r.embedding.byteOffset, r.embedding.byteLength / 4);
      let s = 0;
      for (let i = 0; i < qv.length; i += 1) s += qv[i] * arr[i];
      if (s > maxSim) maxSim = s;
    }
    return { maxSim: Math.round(maxSim * 1000) / 1000, isNewTopic: maxSim < 0.3 };
  } catch {
    return { maxSim: null, isNewTopic: false };
  }
}

// ---------------- 窗口蒸馏（融合方案：每 6 轮 → 候选 → 三重门 → 写/ cue） ----------------
function splitSentences(text) {
  return String(text).split(/[。！？!?\n]+/).map((s) => s.trim()).filter((s) => s.length > 0);
}

/** 每日配额（fish 的招）：settings 里记 dailyCount，跨天重置。 */
export function dailyQuota(limit = 30) {
  const file = path.join(resolveHome(), "memory", "daily.json");
  let st = { date: "", count: 0 };
  try { st = JSON.parse(readFileSync(file, "utf8")); } catch { /* new */ }
  // 本地日期（toISOString 是 UTC，北京时间 0-8 点会差一天）
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (st.date !== today) {
    st = { date: today, count: 0 };
    // 跨天重置后立即写文件（否则 UI 显示昨天的 count）
    try { writeFileSync(file, JSON.stringify(st), "utf8"); } catch { /* ignore */ }
  }
  return {
    used: st.count,
    limit,
    canWrite: st.count < limit,
    consume() {
      st.count += 1;
      try { writeFileSync(file, JSON.stringify(st), "utf8"); } catch { /* ignore */ }
    },
  };
}

/**
 * 窗口蒸馏：从最近 N 轮文本抽候选句，三重门（质量/新奇/显著）打分。
 * 返回 { picked: [{text,q,novelty,score}], written: [id...] }——高分直接写入，中分留给 cue。
 */
export function distillWindow(texts, sessionId, opts = {}) {
  const d = openMemoryDb();
  const quota = dailyQuota(opts.dailyLimit ?? 30);
  const maxPick = opts.maxPick ?? 5;
  const rows = d.prepare("SELECT embedding FROM memories WHERE status='active' AND embedding IS NOT NULL LIMIT 300").all();
  const samples = [];
  for (const t of texts) {
    for (const s of splitSentences(t)) {
      const clean = s.trim();
      if (clean.length < 8 || clean.length > 220) continue;
      let q = null;
      try { q = qualityScore(clean); } catch { /* ignore */ }
      // 门槛 0.01（分类器对技术长句误杀严重：0.013=好内容、0.080=好内容；只挡真碎片 0.000）
      if (q !== null && q < 0.01) continue;
      const qv = q ?? 0.5;
      // 新奇度：与已有记忆最大余弦
      let maxCos = 0;
      try {
        const e = embedText(clean.slice(0, 200));
        for (const r of rows) {
          const arr = new Float32Array(r.embedding.buffer, r.embedding.byteOffset, r.embedding.byteLength / 4);
          let s2 = 0;
          for (let i = 0; i < e.length && i < arr.length; i += 1) s2 += e[i] * arr[i];
          if (s2 > maxCos) maxCos = s2;
        }
      } catch { /* ignore */ }
      const novelty = Math.max(0, 1 - maxCos);
      // 机制 2（学 argp 剪枝优先级）：结论性/决策性内容加权；工具性/过程性降权
      let prio = 0;
      if (/决定|方案|结论|总结|修复|根因|策略|设计/.test(clean)) prio += 0.15;
      if (/^(OK|好的|收到|嗯|哈哈)/.test(clean)) prio -= 0.2;
      if (clean.length > 150) prio -= 0.05;
      const lenPrior = Math.min(1, clean.length / 100);
      const score = 0.5 * qv + 0.3 * novelty + 0.2 * lenPrior + prio;
      samples.push({ text: clean, q: qv, novelty, score });
    }
  }
  samples.sort((a, b) => b.score - a.score);
  const picked = samples.slice(0, maxPick);
  const written = [];
  for (const p of picked) {
    if (p.score < 0.45) continue;
    if (!dailyQuota(opts.dailyLimit ?? 30).canWrite) break;
    try {
      const res = writeMemory({
        scope: 'session',
        sessionId,
        kind: 'memory',
        layer: 'project',
        title: p.text.slice(0, 40),
        body: p.text,
        importance: Math.min(0.8, 0.35 + p.score * 0.5),
        tags: ['window-distill'],
        source: 'model',
      });
      if (res && res.id) written.push(res.id);
    } catch { /* ignore */ }
  }
  return { picked: picked.map((p) => ({ text: p.text.slice(0, 80), q: p.q, novelty: p.novelty, score: p.score })), written };
}

/** 记录一次召回（供后续自学习：query → 命中 id）。 */
export function logRecall(query, hitIds, opts = {}) {
  try {
    const d = openMemoryDb();
    d.prepare(
      "INSERT INTO recall_log (query, hit_ids, scope, session_id, created_at) VALUES (?,?,?,?,?)"
    ).run(String(query).slice(0, 500), JSON.stringify(hitIds ?? []), String(opts.scope ?? ""), String(opts.sessionId ?? ""), nowIso());
  } catch { /* 日志失败不影响检索 */ }
}

/** 召回日志统计（训练数据准备用）。 */
export function recallStats() {
  const d = openMemoryDb();
  const total = d.prepare("SELECT COUNT(*) AS n FROM recall_log").get().n;
  const nonEmpty = d.prepare("SELECT COUNT(*) AS n FROM recall_log WHERE hit_ids != '[]'").get().n;
  const recent = d.prepare("SELECT query, hit_ids, created_at FROM recall_log ORDER BY id DESC LIMIT 5").all();
  return { total: Number(total), nonEmpty: Number(nonEmpty), recent: recent.map((r) => ({ query: r.query, hitIds: JSON.parse(r.hit_ids || "[]"), at: r.created_at })) };
}

/** 检索：FTS trigram（按词，>=3 字符）+ LIKE 兜底（仅 FTS 无命中时）；按命中覆盖率×重要度×衰减排序。 */
export // ---------------- MaxSim doc 向量缓存（避免每次检索重编码，128 维从 245ms 降到 ~20ms） ----------------
const docTokenCache = new Map(); // id -> { hash, vec }

function docTokenVec(row) {
  const id = Number(row.id);
  const text = String(row.title ?? "") + " " + String(row.body ?? "");
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  const cached = docTokenCache.get(id);
  if (cached && cached.hash === hash) return cached.vec;
  const vec = encodeTokens(text);
  docTokenCache.set(id, { hash, vec });
  if (docTokenCache.size > 2000) {
    const first = docTokenCache.keys().next().value;
    docTokenCache.delete(first);
  }
  return vec;
}

// ---------------- LTR 学习排序（2026-12-01，权重来自 ltr-weights.json） ----------------
let ltrWeights = null;
function loadLtr() {
  if (ltrWeights !== null) return ltrWeights;
  try {
    ltrWeights = JSON.parse(readFileSync(path.join(resolveHome(), "memory", "ltr-weights.json"), "utf8"));
  } catch { ltrWeights = false; }
  return ltrWeights;
}

function bm25Tokens(s) {
  const out = [];
  const text = String(s).replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, " ");
  for (const seg of text.split(/\s+/)) {
    const cs = [...seg];
    for (let i = 0; i + 2 <= cs.length; i += 1) out.push(cs[i] + cs[i + 1]);
  }
  return out;
}

function ltrScore(feats) {
  const L = loadLtr();
  if (!L || !Array.isArray(L.w)) return null;
  let sum = L.b;
  for (let i = 0; i < L.w.length; i += 1) {
    const z = (feats[i] - (L.mu?.[i] ?? 0)) / (L.sd?.[i] || 1);
    sum += L.w[i] * z;
  }
  return 1 / (1 + Math.exp(-sum));
}

/** 概念版 P1·神经符号：时间词解析（"昨天/上周三/3 天前/今天" → 日期范围）。 */
function parseTimeQuery(q) {
  const s = String(q ?? "");
  const now = new Date();
  const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const today = dayStart(now);
  const rel = (n) => { const x = new Date(today); x.setDate(x.getDate() + n); return x; };
  // 今天/昨天/前天
  if (/今天|今日/.test(s)) return { from: today, to: new Date(today.getTime() + 86400000) };
  if (/昨天|昨日/.test(s)) return { from: rel(-1), to: today };
  if (/前天/.test(s)) return { from: rel(-2), to: rel(-1) };
  // N 天前
  const m = s.match(/(\d+)\s*天前/);
  if (m) { const n = Number(m[1]); return { from: rel(-n), to: rel(-(n - 1)) }; }
  // 上周 / 本周
  if (/上周/.test(s)) { const x = new Date(today); const dow = (x.getDay() + 6) % 7; x.setDate(x.getDate() - dow - 7); return { from: x, to: new Date(x.getTime() + 7 * 86400000) }; }
  if (/本周|这周/.test(s)) { const x = new Date(today); const dow = (x.getDay() + 6) % 7; x.setDate(x.getDate() - dow); return { from: x, to: new Date(x.getTime() + 7 * 86400000) }; }
  // 最近 N 天
  const m2 = s.match(/最近\s*(\d+)\s*天/);
  if (m2) { const n = Number(m2[1]); return { from: rel(-n), to: now }; }
  return null;
}

/** 查询扩展（C-B）：query 向量 → top5 相似记忆 → 提取标题词 → 扩展 query。 */
function expandQuery(query, d) {
  // 日期区间整体成词（学小鲸鱼：10月26日到11月1号 → 整体）
  try {
    const q0 = String(query ?? "");
    const m = q0.match(/(\d{1,2}\s*月\s*\d{1,2}\s*[日号]?)\s*[到至]\s*(\d{1,2}\s*月\s*\d{1,2}\s*[日号]?)/);
    if (m) return q0 + " " + m[1].replace(/\s/g, "") + "到" + m[2].replace(/\s/g, "");
  } catch { /* ignore */ }
  try {
    const qv = embedText(query);
    // 2026-12-14：回滚到 300 条且不加 ORDER BY —— 实测限到 150 + 按 importance 排序会让扩展词质量变差，
    // 关键词候选从 113 跌到 10，反过来触发全表覆盖率兜底，整体更慢。
    const rows = d.prepare("SELECT id, title, embedding FROM memories WHERE status='active' AND embedding IS NOT NULL LIMIT 300").all();
    const scored = [];
    for (const r of rows) {
      const arr = new Float32Array(r.embedding.buffer, r.embedding.byteOffset, r.embedding.byteLength / 4);
      let s = 0;
      for (let i = 0; i < qv.length && i < arr.length; i += 1) s += qv[i] * arr[i];
      if (s > 0.5) scored.push([s, r.title]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    const words = new Set();
    for (const [, title] of scored.slice(0, 5)) {
      for (const w of segment(String(title))) {
        if (w.length >= 2 && !STOP_BIGRAMS.has(w)) words.add(w);
      }
    }
    // 只取与原 query 无重叠的词（避免噪音）
    const extra = [...words].filter((w) => !String(query).includes(w)).slice(0, 4);
    if (extra.length === 0) return query;
    return query + " " + extra.join(" ");
  } catch { return query; }
}

/** chunks 检索（v3 阶段 4）：从账本原话里翻，作为 memories 的兜底。
 *  返回 { id, userText, tier, tierReason, sessionId }。 */
export function searchChunks(query, opts = {}) {
  const q = String(query ?? "").trim();
  if (!q) return [];
  const limit = Math.max(1, Math.min(10, opts.limit ?? 3));
  // v3：默认只查用户原话（tier = 3）；includeAssistant=true 时也查助手内容
  // 2026-12-08：加 sessionId 过滤（否则会跨会话捞——实测「base.apk」捞到别的对话）
  // 2026-12-08 修：账本原话只收 tier 3（精选用户原话），不收回 tier 1（已删除）
  // 2026-12-08 修：默认包含 tier 5（助手内容）——用户立场「当初没想着排除助手的话」
  // 但 tier 5 是「思考过程」不是「最终回复」，所以检索时降权
  const includeAssistant = opts.includeAssistant !== false  // 默认 true
  const tierFilter = (includeAssistant ? "" : " AND c.tier = 3") + (opts.sessionId ? " AND c.session_id = ?" : "");
  let d;
  try {
    d = new DatabaseSync(path.join(process.env.DSH_HOME || '.', 'memory', 'chunks.db'), { readOnly: true });
  } catch { return []; }
  const out = [];
  const seen = new Set();
  // FTS（长句拆词，逐词匹配取并集）
  const terms = [];
  try {
    for (const t of q.split(/[\s,，。、！？:：;；]+/)) {
      const s = String(t).trim();
      if (!s) continue;
      const chars = [...s];
      if (chars.length <= 4) { terms.push(s); continue }
      // 4 字滑窗 + 2 字滑窗（4 字区分度高，2 字兜底避免把词拆坏）
      for (let i = 0; i + 4 <= chars.length && terms.length < 8; i += 1) terms.push(chars.slice(i, i + 4).join(''));
      for (let i = 0; i + 2 <= chars.length && terms.length < 8; i += 1) terms.push(chars.slice(i, i + 2).join(''));
    }
  } catch { /* ignore */ }
  if (terms.length === 0) terms.push(q);
  // 4 字窗口优先（区分度高于 2 字）
  terms.sort((a, b) => [...b].length - [...a].length);
  // 2026-12-08：FTS 不 break（trigram 对 2 字词失效，要让 LIKE 也跑）
  for (const t of terms) {
    try {
      const rows = d.prepare(
        "SELECT c.id, c.session_id, c.tier, c.tier_reason, c.user_text, c.raw_tail FROM chunks_fts f JOIN chunks c ON c.id=f.rowid WHERE chunks_fts MATCH ?" + tierFilter + " ORDER BY rank, CASE c.tier WHEN 3 THEN 0 WHEN 5 THEN 1 ELSE 2 END LIMIT ?"
      ).all(...(opts.sessionId ? [t, String(opts.sessionId), limit] : [t, limit]));
      for (const r of rows) { if (!seen.has(r.id)) { seen.add(r.id); out.push(r) } }
    } catch { /* ignore */ }
  }
  // LIKE 兜底：用拆词后的 term（整句 LIKE 匹配不了）
  // 2026-12-09 性能：只跑最长的 3 个词（16 个词 × 全表扫 = 1.2s）
  let likeRuns = 0
  for (const t of terms) {
    if (likeRuns >= 3) break
    if ([...t].length < 2) continue;
    likeRuns++
    try {
      // 2026-12-08：tier 5 的内容在 raw_tail（user_text 空），所以要查两列
      // 2026-12-09 性能：LIKE 只查 tier 3/5（tier 1 是删除的，不查；配合 idx_chunks_tier）
      const likeSql = "SELECT id, session_id, tier, tier_reason, user_text, raw_tail FROM chunks WHERE tier IN (3,5) AND (user_text LIKE ? OR raw_tail LIKE ?)" + (opts.includeAssistant === false ? " AND tier = 3" : "") + (opts.sessionId ? " AND session_id = ?" : "") + " LIMIT ?"
      const likeParams = ["%" + t.replace(/[%_]/g, '') + "%", "%" + t.replace(/[%_]/g, '') + "%"]
      if (opts.sessionId) likeParams.push(String(opts.sessionId))
      likeParams.push(limit * 5)  // 加大候选池（配额后截断）
      const rows = d.prepare(likeSql).all(...likeParams);
      for (const r of rows) { if (!seen.has(r.id)) { seen.add(r.id); out.push(r) } }
    } catch { /* ignore */ }
  }
  // 【tier 5 补位】2026-12-08：LIKE 按 id 顺序会被 tier 1 占满，单独补查 tier 5
  try {
    if (out.filter((r) => Number(r.tier) === 5).length === 0) {
      const t5Sql = "SELECT id, session_id, tier, tier_reason, user_text, raw_tail FROM chunks WHERE tier = 5 AND (user_text LIKE ? OR raw_tail LIKE ?)" + (opts.sessionId ? " AND session_id = ?" : "") + " LIMIT ?"
      const t5Params = ["%" + q.slice(0, 8).replace(/[%_]/g, '') + "%", "%" + q.slice(0, 8).replace(/[%_]/g, '') + "%"]
      if (opts.sessionId) t5Params.push(String(opts.sessionId))
      t5Params.push(Math.max(1, Math.floor(limit / 2)))
      const rows5 = d.prepare(t5Sql).all(...t5Params)
      for (const r of rows5) { if (!seen.has(r.id)) { seen.add(r.id); out.push(r) } }
    }
  } catch { /* ignore */ }
  // 向量重排（2026-12-14 修：原来写 embed(q) 但未定义 → ReferenceError 被 catch 吞掉，重排一直失效）
  // 英文 query 走 xling（embedding_xling 列），中文走 embedText（embedding 列）
  try {
    if (out.length > 0) {
      const enQ = isEnglishQuery(q)
      const qv = enQ ? embedX(q, 160) : embedText(q)
      const embCol = enQ ? "embedding_xling" : "embedding"
      const ids = out.map((r) => r.id)
      const ph = ids.map(() => "?").join(",")
      const rowsV = d.prepare("SELECT id, " + embCol + " AS embedding FROM chunks WHERE id IN (" + ph + ") AND " + embCol + " IS NOT NULL").all(...ids)
      const scoreMap = new Map()
      for (const r of rowsV) {
        const bytes = r.embedding
        if (!bytes) continue
        const arr = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
        let s = 0
        for (let i = 0; i < qv.length; i += 1) s += qv[i] * arr[i]
        scoreMap.set(Number(r.id), s)
      }
      // 按向量分重排（无向量的保持原序）
      out.sort((a, b) => (scoreMap.get(Number(b.id)) ?? -1) - (scoreMap.get(Number(a.id)) ?? -1))
      // 【已撤】向量阈值误伤严重（「陪伴型」搜不到），只保留重排
    }
  } catch { /* fail-open */ }
  try { d.close() } catch {}
  // 后处理：过滤重复率高的（「打卡 --- 打卡 --- 打卡」这类）
  const dedup = []
  const seenText = new Set()
  for (const r of out) {
    const txt = String(r.user_text || "").trim()
    if (txt) {
      const parts = txt.split(/\s*---\s*/).map((x) => x.trim()).filter(Boolean)
      if (parts.length > 2) {
        const freq = new Map()
        for (const p of parts) freq.set(p, (freq.get(p) || 0) + 1)
        let maxRep = 0
        for (const v of freq.values()) maxRep = Math.max(maxRep, v)
        // 某个短语重复 >= 3 次 → 判定为刷屏内容
        if (maxRep >= 3) continue
      }
      const key = txt.slice(0, 20)
      if (seenText.has(key)) continue
      seenText.add(key)
    }
    dedup.push(r)
  }
  // 【tier 交错】2026-12-08：防止 tier 1/3 占满，按 3→5→1 优先级交错
  const PRIO = { 3: 0, 5: 1, 1: 2 }
  const ordered0 = dedup
    .map((r, i) => ({ r, i, p: PRIO[Number(r.tier)] ?? 3 }))
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .map((x) => x.r)
  // 2026-12-09：保证 tier 5 至少 1 条（否则被 tier 3 挤掉）
  let ordered = ordered0.slice(0, limit)
  const t5c = ordered0.filter((r) => Number(r.tier) === 5)
  if (t5c.length && !ordered.some((r) => Number(r.tier) === 5)) {
    ordered = ordered.slice(0, Math.max(0, limit - 1)).concat(t5c[0])
  }
  return ordered.map((r) => ({
    id: Number(r.id), sessionId: r.session_id, tier: Number(r.tier),
    tierReason: r.tier_reason, userText: String(r.user_text || ""), rawTail: String(r.raw_tail || ""),
  }));
}

/** 决策检索（C3）：按 topic 匹配岔路标记。
 *  只返回 formal 优先；draft 作为「未关闭岔路」提示。 */
export function searchDecisions(query, opts = {}) {
  const d = openMemoryDb();
  const q = String(query ?? "").trim();
  const limit = Math.max(1, Math.min(10, opts.limit ?? 3));
  const out = [];
  try {
    let terms = [];
    try { terms = q ? bm25Tokens(q).filter((t) => t.length >= 2) : []; } catch { terms = []; }
    if (terms.length === 0 && q) terms = q.split(/[\s,，。、！？:：]+/).filter((t) => t.length >= 2);
    terms.sort((a, b) => b.length - a.length);
    const seen = new Set();
    // 收紧：要求正式决策（formal）+ topic 命中至少 2 个词，避免「闲聊也触发」
    const use = terms.length ? terms : [q];
    if (use.length < 1) return [];
    for (const r of d.prepare(
      "SELECT * FROM decisions WHERE status='formal' ORDER BY id DESC"
    ).all()) {
      const topic = String(r.topic || "");
      let hits = 0;
      for (const t of use) { if (t.length >= 2 && topic.includes(t)) hits++; }
      // 至少 2 个词命中，或单 term 且 topic 短（直接匹配）
      if (hits >= 3 || (use.length <= 2 && hits >= 2)) {
        if (!seen.has(r.id)) { seen.add(r.id); out.push(r); }
      }
      if (out.length >= limit) break;
    }
  } catch { /* ignore */ }
  return out.map((r) => ({
    userInput: r.user_input, modelJudgment: r.model_judgment,
    finalChoice: r.final_choice, forks: r.forks, weight: r.weight, hindsight: r.hindsight,
  }));
}

/** 偏好列表（C1）：strong 优先，按 updated_at 倒序。
 *  与 listByLayer 的区别：prefs 表是结构化偏好（topic/content/strength），带冲突状态。 */
export function listPrefs(opts = {}) {
  const d = openMemoryDb();
  const limit = Math.max(1, Math.min(30, opts.limit ?? 20));
  const onlyStrong = opts.strongOnly === true;
  try {
    const sql = "SELECT id, topic, content, strength FROM prefs WHERE status='active'" +
      (onlyStrong ? " AND strength='strong'" : "") +
      " ORDER BY CASE strength WHEN 'strong' THEN 0 ELSE 1 END, id LIMIT ?";
    return d.prepare(sql).all(limit);
  } catch { return []; }
}

/** 事实检索（C1）：先按 key 精确/前缀匹配，再按 value 匹配。
 *  与 searchMemories 的区别：只查 facts 表（结构化 KV），不做语义相似。 */
export function searchFacts(query, opts = {}) {
  const d = openMemoryDb();
  const q = String(query ?? "").trim();
  if (!q) return [];
  // 前置条件：只在 query 含数值/参数词时才查事实（避免「仓库名搞好了」误触发显存事实）
  if (!/(多少|几维|几层|阈值|参数|准确率|命中率|大小|体积|版本号|深度|耗时|数值|多少条|多少维)/.test(q)) return [];
  const limit = Math.max(1, Math.min(10, opts.limit ?? 5));
  try {
    const out = [];
    const seen = new Set();
    // 1) FTS trigram（≥3 字有效）
    try {
      const ftsQ = q.replace(/["'*()]/g, " ").trim();
      if (ftsQ.length >= 3) {
        const rows = d.prepare(
          "SELECT f.key, f.value, f.rowid AS mid FROM facts_fts f WHERE facts_fts MATCH ? LIMIT ?"
        ).all(ftsQ, limit);
        for (const r of rows) { if (!seen.has(r.key)) { seen.add(r.key); out.push({ key: r.key, value: r.value, memoryId: r.mid }); } }
      }
    } catch { /* FTS 语法错误 ignore */ }
    // 2) 按词拆分 OR 匹配（整句 AND 语义会全灭）
    // 中文整句没有空格：用 bm25Tokens（4 字/2 字窗口）拆，再按长度倒序试
    let terms = [];
    try { terms = bm25Tokens(q).filter((t) => t.length >= 2); } catch { terms = []; }
    if (terms.length === 0) terms = q.split(/[\s,，。、！？:：;；]+/).map((t) => t.trim()).filter((t) => t.length >= 2);
    if (terms.length === 0) terms.push(q);
    terms.sort((a, b) => b.length - a.length);
    for (const t of terms) {
      if (out.length >= limit) break;
      const rows = d.prepare(
        "SELECT key, value, source_memory_id AS mid FROM facts WHERE key LIKE ? OR key LIKE ? LIMIT ?"
      ).all("%" + t + "%", t + "%", limit);
      for (const r of rows) { if (!seen.has(r.key)) { seen.add(r.key); out.push({ key: r.key, value: r.value, memoryId: r.mid }); } }
    }
    // 3) 整句包含兜底（query 里含完整 key）
    if (out.length < limit) {
      const rows = d.prepare(
        "SELECT key, value, source_memory_id AS mid FROM facts WHERE ? LIKE '%' || key || '%' LIMIT ?"
      ).all(q, limit);
      for (const r of rows) { if (!seen.has(r.key)) { seen.add(r.key); out.push({ key: r.key, value: r.value, memoryId: r.mid }); } }
    }
    return out.slice(0, limit);
  } catch { return []; }
}

/** 按层直接取记忆（不依赖 query）——用于偏好常驻、事实清单等场景。
 *  与 searchMemories 的区别：不做相关性排序，只按重要度/时间倒序。 */
export function listByLayer(layers, opts = {}) {
  const d = openMemoryDb();
  const arr = Array.isArray(layers) ? layers : [layers];
  if (!arr.length) return [];
  const limit = Math.max(1, Math.min(20, opts.limit ?? 5));
  const ph = arr.map(() => "?").join(",");
  try {
    return d.prepare(
      "SELECT * FROM memories WHERE status='active' AND layer IN (" + ph + ") ORDER BY importance DESC, created_at DESC LIMIT ?"
    ).all(...arr, limit).map((row) => rowToMemory(row));
  } catch { return []; }
}

/** 按 query 特征推断该搜哪几层（返回 null = 全库搜）。
 *  只在信号明确时收敛范围，不确定就全库，避免误伤。
 *  实测：全库搜"压缩阈值多少"会命中画像/面板类泛化记忆；限定 fact 层后直接命中结论记忆。 */
function inferLayers(q) {
  const t = String(q);
  // 偏好/规则/约定类
  if (/(不要|别总是|偏好|习惯|规则|约定|以后都|记得要)/.test(t)) return ["rules", "profile", "fact"];
  // 数值/参数类
  if (/(多少|几维|阈值|参数|维度|体积|版本号|数字|大小)/.test(t)) return ["fact"];
  // 决策/选型类
  if (/(怎么定|为什么选|决策|决定|选了|方案是|采用)/.test(t)) return ["project", "fact"];
  // 进度/计划类
  if (/(进度|做什么|下一步|进展|方向|计划|待办)/.test(t)) return ["task", "log", "project"];
  return null; // 信号不明 → 全库
}

/** 判断 query 是否以英文为主（字母数 > 汉字数）。跨语言模型只对英文/混合有效。 */
function isEnglishQuery(q) {
  let letters = 0, cjk = 0;
  for (const ch of String(q)) {
    if (/[a-zA-Z]/.test(ch)) letters += 1;
    else if (/[\u4e00-\u9fa5]/.test(ch)) cjk += 1;
  }
  return letters > cjk && letters >= 2;
}

export function searchMemories(query, opts = {}) {
  const d = openMemoryDb();
  const topK = Math.max(1, Math.min(50, opts.topK ?? 3));
  const scope = opts.scope ?? null;
  const sessionId = String(opts.sessionId ?? "");
  // 【校验】2026-12-08：session scope 无 sessionId 时返回空（否则过滤失效，会捞到所有会话）
  if (scope === "session" && !sessionId) return [];
  const q = String(query ?? "").trim();
  if (!q) return [];
  // 2026-12-14：分段计时（opts.timing 时生效，profiling 用）
  const __tm = opts.timing ? { start: Date.now(), marks: {} } : null
  const mark = (k) => { if (__tm) __tm.marks[k] = Date.now() - __tm.start }
  mark('begin')
  // 2026-12-14 参数化（报告 P1）：REL_GATE / LTR_K / minCov / 噪声阈值 / 扫描上限 → 可注入配置。
  // 让"实测 88%/92%"这类轶事调参变成可复现的网格消融入口（opts.rcfg 或逐项覆盖）。
  let scanLimit = Number(opts.scanLimit ?? 0)
  if (!scanLimit) {
    try {
      scanLimit = Math.min(5000, Math.max(500, Number(d.prepare("SELECT count(*) AS n FROM memories WHERE status='active'").get().n)))
    } catch { scanLimit = 500 }
  }
  const RCFG = {
    relGate: Number(opts.relGate ?? 0.2),
    ltrK: Number(opts.ltrK ?? 2.0),
    minCov: Number(opts.minCov ?? 0.3),
    effFloor: Number(opts.effFloor ?? 0.08),
    maxsimTopN: Number(opts.maxsimTopN ?? 0), // 0=默认 max(topK*4,20)；>0 显式指定 MaxSim 重排候选数（消融用）
    scanLimit,
    ...(opts.rcfg && typeof opts.rcfg === 'object' ? opts.rcfg : {}),
  }
  // 自动层推断（opts.layers 显式指定优先）：按 query 特征收敛候选范围
  if (!opts.layers) {
    try { const inf = inferLayers(q); if (inf) opts = { ...opts, layers: inf }; } catch { /* ignore */ }
  }
  // 查询扩展（C-B）：自然问法 → 加相似记忆的标题词
  let qExpanded = q
  try { qExpanded = expandQuery(q, d) } catch { /* ignore */ }
  // 概念版 P1·神经符号：时间词解析（用于时间范围加权）
  let timeRange = null;
  try { timeRange = parseTimeQuery(q); } catch { /* ignore */ }


  // 过滤单字词：中文单字（"你""的"）在 LIKE 下会命中一切，属于噪声源
  // 切词：先按空白/标点拆；长片段（>6 字，如整句自然语言）再切成 4 字滑动窗口，
  // 否则整句会被当成一个短语，FTS 与 bigram 都命中不了。
  // query 改写（自然口语 → 技术词，提升自然问法召回）
  const REWRITE = [
    [/多少维|几维/g, '维度'],
    [/哪一版|哪版|什么版本/g, '版本'],
    [/几个模型|几个/g, '数量'],
    [/怎么控制|如何控制/g, '控制'],
    [/会不会|是否能|能不能/g, ''],
    [/为什么|啥原因/g, '原因'],
    [/怎么办|怎么弄/g, '方案'],
    [/改哪个文件|哪个文件/g, '文件'],
    [/多少钱|花了多少/g, '成本'],
  ];
  let q2 = q;
  for (const [re, rep] of REWRITE) q2 = q2.replace(re, rep);
  const rawTerms = qExpanded.split(/[\s,，、;；:：。.!?！？/|]+/).map((t) => t.trim()).filter((t) => [...t].length >= 2);
  const terms = [];
  for (const t of rawTerms) {
    const chars = [...t];
    if (chars.length <= 6) { terms.push(t); continue; }
    for (let i = 0; i + 4 <= chars.length && terms.length < 16; i += 1) terms.push(chars.slice(i, i + 4).join(""));
  }
  if (terms.length === 0) return [];
  // 共现扩展（语义鸿沟补丁）：query 词 → 含它的记忆 → 共现的高频词 → 扩展 query
  try {
    // 2026-12-14：限流——原来对 scanLimit(可达 5000) 条逐条 includes，命中的还跑 800 字分词。
    // 共现扩展只要 top3 词，扫 300 条 / 每词最多 40 条命中已足够，实测省 20-30ms。
    const docs = d.prepare("SELECT title, body FROM memories WHERE status='active' ORDER BY importance DESC, id DESC LIMIT 300").all();
    const co = new Map();
    for (const t of terms.slice(0, 5)) {
      if (t.length < 2) continue;
      let hitN = 0
      for (const doc of docs) {
        const text = String(doc.title ?? "") + " " + String(doc.body ?? "");
        if (!text.includes(t)) continue;
        hitN += 1
        if (hitN > 40) break
        // 2026-12-14：共现扩展只需要"高频共现词"，取正文前 240 字已足够（原来对 800 字全量分词）
        for (const w of segment(text.slice(0, 240))) {
          if (w === t || w.length < 2) continue;
          if (terms.includes(w)) continue;
          co.set(w, (co.get(w) ?? 0) + 1);
        }
      }
    }
    // 取共现次数 top3 的扩展词（噪声控制）
    const exp = [...co.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]);
    for (const w of exp) if (!terms.includes(w)) terms.push(w);
  } catch { /* ignore */ }
  const ftsTerms = terms.filter((t) => [...t].length >= 3);

  const rows = new Map();       // id -> row
  const hitTerms = new Map();   // id -> Set(termIndex)
  const baseScore = new Map();  // id -> 来源基础分
  // 2026-12-14 多路召回通道（RRF 融合用）：各自独立有序列表
  const chKw = [];    // 关键词（FTS + LIKE）
  const chVec = [];   // 向量语义
  const chCov = [];   // 覆盖率兜底
  const chGraph = []; // 图扩散（links 游走）
  const chExt = [];   // 结果扩展（首轮命中标题词 → 二次检索）
  const seenKw = new Set(), seenVec = new Set(), seenCov = new Set(), seenGraph = new Set(), seenExt = new Set();
  const remember = (row, ti, base) => {
    const id = Number(row.id);
    rows.set(id, row);
    if (!hitTerms.has(id)) hitTerms.set(id, new Set());
    if (ti !== null) hitTerms.get(id).add(ti);
    baseScore.set(id, Math.max(baseScore.get(id) ?? 0, base));
  };

  // 0) 向量召回（模型可用时）：query 编码后与所有记忆 embedding 做余弦。
  //    失败 fail-open（模型文件缺失 / 解码异常都退回纯词面）。
  const vecScores = new Map();
  let prescreenCount = 0
  try {
    // 2026-12-14 消融开关：opts.noVector 跳过整条向量召回（profiling / 降级用）
    if (opts.noVector) throw new Error("noVector: skip")
    // 2026-12-14：短 query 不再整条跳过向量（原来 <6 字直接跳过，中文 2-5 字问法全丢语义路）。
    // 改为 <3 字才跳过；短 query 向量噪声大，由 RRF 按名次自然降权。
    if ([...q].length < 3) throw new Error("short query: skip vectors");
    // 双模型路由：英文/混合 query 用跨语言模型（model-xling，dim=256）
    // 中文 query 用现役模型（fixed-128）。两者向量空间不同，不能混用。
    mark('pre0')
    const enQ = isEnglishQuery(q);
    const embCol = enQ ? "embedding_xling" : "embedding";
    const qv = enQ ? embedX(q, 160) : embedText(q);
    mark('qenc')
    // 分块向量召回（规模化：不 LIMIT 全扫，每块取块内 top50 再合并）
    // 2026-12-14：prepare 提到循环外（原来每块重新解析 SQL），块大小 1000→4000（减少往返/解码次数）
    const CHUNK = 4000;
    // 2026-12-14 两阶段向量召回：先用词面（FTS/bigram）预筛候选 id，只对候选算余弦。
    // 纯语义查询（词面 0 命中）才回退全表分块扫描；opts.fullVectorScan 可强制全扫。
    let prescreen = null
    // 2026-12-14：两阶段改为**可选加速**（opts.fastVector）。
    // 实测默认开启时 top5 与全扫重合只有 0.55——词面预筛会把"词面不命中但语义相关"的记忆排除，
    // 召回损失不可接受。默认走全表扫描保召回；极限场景可开 fastVector 换速度。
    if (opts.fastVector) {
      const ids = new Set()
      let ftsPre = null, bigPre = null
      try { ftsPre = d.prepare("SELECT rowid FROM memories_fts WHERE memories_fts MATCH ? LIMIT 120") } catch { /* ignore */ }
      try { bigPre = d.prepare("SELECT rowid FROM memories_bigram_fts WHERE memories_bigram_fts MATCH ? LIMIT 120") } catch { /* ignore */ }
      // 先用 query 的 bigram 做宽松预筛（2 字命中面广），再用整词 FTS 精筛
      try {
        const qb = bigramsOf(q).split(" ").filter(Boolean).slice(0, 10)
        for (const bg of qb) {
          if (!bigPre) break
          try { for (const r of bigPre.all('"' + bg + '"')) ids.add(Number(r.rowid)) } catch { /* ignore */ }
          if (ids.size >= 400) break
        }
      } catch { /* ignore */ }
      for (const term of terms.slice(0, 8)) {
        const tl = [...term].length
        try {
          const qq = '"' + term.replace(/"/g, " ") + '"'
          if (tl >= 3 && ftsPre) { for (const r of ftsPre.all(qq)) ids.add(Number(r.rowid)) }
          else if (tl === 2 && bigPre) { for (const r of bigPre.all(qq)) ids.add(Number(r.rowid)) }
        } catch { /* ignore */ }
        if (ids.size >= 400) break
      }
      // 2026-12-14：预筛上限放到 2000（原来 400 太窄，实测 top5 重合只有 0.55）。
      // 2000 条 x 128 维 = 25.6 万次乘法，实测 <5ms，换来召回基本无损。
      if (ids.size >= 5) prescreen = [...ids].slice(0, 2000)
      prescreenCount = prescreen ? prescreen.length : 0
    }
    mark('pre')
    if (prescreen) {
      const ph = prescreen.map(() => "?").join(",")
      const rows2 = d.prepare("SELECT id, " + embCol + " AS embedding FROM memories WHERE id IN (" + ph + ") AND status='active' AND " + embCol + " IS NOT NULL").all(...prescreen)
      const local = []
      for (const r of rows2) {
        const bytes = r.embedding
        const arr = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
        let s = 0
        for (let i = 0; i < qv.length; i += 1) s += qv[i] * arr[i]
        if (s >= 0.3) local.push([Number(r.id), s])
      }
      local.sort((a, b) => b[1] - a[1])
      for (const [id, s] of local.slice(0, 50)) vecScores.set(id, s)
    } else {
      // 回退：全表分块扫描（纯语义查询）
      const vecStmt = d.prepare(
        "SELECT id, " + embCol + " AS embedding FROM memories WHERE status='active' AND " + embCol + " IS NOT NULL AND id > ? ORDER BY id LIMIT ?"
      )
      let lastId = 0
      for (;;) {
        const chunk = vecStmt.all(lastId, CHUNK);
        if (chunk.length === 0) break;
        const local = [];
        for (const r of chunk) {
          const bytes = r.embedding;
          const arr = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
          let s = 0;
          for (let i = 0; i < qv.length; i += 1) s += qv[i] * arr[i];
          if (s >= 0.3) local.push([Number(r.id), s]);
        }
        local.sort((a, b) => b[1] - a[1]);
        for (const [id, s] of local.slice(0, 50)) vecScores.set(id, s);
        lastId = chunk[chunk.length - 1].id;
      }
    }
  } catch { /* fail-open */ }
  mark('vec')
  // 向量通道：按余弦降序记录名次
  try {
    for (const [vid, vs] of [...vecScores.entries()].sort((a, b) => b[1] - a[1])) {
      const vsid = String(vid)
      if (!seenVec.has(vsid)) { seenVec.add(vsid); chVec.push(vsid) }
    }
  } catch { /* ignore */ }

  // 1) FTS5 trigram：逐词短语匹配（trigram 需要 >=3 字符）
  const ftsStmt = d.prepare(
    "SELECT m.* FROM memories_fts JOIN memories m ON m.id = memories_fts.rowid WHERE memories_fts MATCH ? AND m.status='active' LIMIT 50"
  );
  // 长句查询（自然语言）里，FTS 的逐词命中容易把"字面沾边但不相关"的记忆顶上来；
  // 把长句下的 FTS 基础分降权，让 2-gram 覆盖率主排序接管。
  const longQuery = [...q].length >= 8;
  const ftsBase = longQuery ? 0.5 : 0.8;
  // 2 字中文词：FTS5 trigram 无法匹配（需 >=3 字符）→ LIKE 兜底（关键修复：中文 2 字词占多数）
  // FIX(2026-12-07)：原 LIMIT 30 无 ORDER BY，默认按 id 升序 → 新记忆（id 靠后）永远进不了候选。
  // 改为按 importance 降序 + id 降序，让新旧记忆公平竞争。
  const likeStmt = d.prepare(
    "SELECT * FROM memories WHERE status='active' AND (title LIKE ? OR body LIKE ?) ORDER BY importance DESC, id DESC LIMIT 60"
  );
  // 2026-12-14：bigram FTS（借鉴 c108 写入侧预分词）——2 字中文检索不再 LIKE 全表扫描
  const bigramStmt = d.prepare(
    "SELECT m.* FROM memories_bigram_fts f JOIN memories m ON m.id = f.rowid WHERE memories_bigram_fts MATCH ? AND m.status='active' ORDER BY m.importance DESC, m.id DESC LIMIT 60"
  );
  for (const [ti, term] of terms.entries()) {
    const tlen = [...term].length;
    if (tlen >= 3) {
      try { for (const r of ftsStmt.all('"' + term.replace(/"/g, " ") + '"')) { remember(r, ti, ftsBase); const k = String(r.id); if (!seenKw.has(k)) { seenKw.add(k); chKw.push(k); } } } catch { /* 语法问题跳过 */ }
    } else if (tlen === 2) {
      // 2026-12-14：优先 bigram FTS；异常才回退 LIKE（保留旧路径作保险）
      let hit2 = false
      try {
        for (const r of bigramStmt.all('"' + term.replace(/"/g, ' ') + '"')) {
          hit2 = true
          remember(r, ti, ftsBase * 0.95)
          const k = String(r.id)
          if (!seenKw.has(k)) { seenKw.add(k); chKw.push(k) }
        }
      } catch { /* fall through */ }
      if (!hit2) {
        try {
          const pat = '%' + term.replace(/[%_]/g, '') + '%';
          for (const r of likeStmt.all(pat, pat)) { remember(r, ti, ftsBase * 0.9); const k = String(r.id); if (!seenKw.has(k)) { seenKw.add(k); chKw.push(k); } }
        } catch { /* ignore */ }
      }
    }
  }

  // 1.5) 覆盖率兜底（仅长句查询）：query 的 2-gram 被文档覆盖的比例。
  //     自然语言长句与记忆措辞不同（"记忆功能" vs "记忆系统"），靠话题词重叠接住。
  //     短查询（<8 字）不跑——否则"ok 好的"这类会被常见词带出噪声。
  //     注：小库（几十条）上 IDF 加权会失真（词频分布扁平），实测反而更差，故不用。
  if (rows.size < topK * 3 && [...q].length >= 8 && !opts.noCoverage) {
    // 2026-12-14：改用已存的 memories_bigram 串（原来对每条记忆现场 bigramSet(800 字)，
    // 500 条实测是基础开销里最大的一块）。bigram 串已去重，覆盖率语义不变。
    const all = d.prepare(
      "SELECT m.*, b.bigrams AS bg FROM memories m LEFT JOIN memories_bigram b ON b.id = m.id WHERE m.status='active' LIMIT " + RCFG.scanLimit
    ).all();
    const qg = bigramSet(q);
    if (qg.size > 0) {
      for (const r of all) {
        const dg = new Set(String(r.bg ?? "").split(" ").filter(Boolean));
        if (dg.size === 0) continue;
        let hit = 0;
        for (const g of qg) if (dg.has(g)) hit += 1;
        const cov = hit / qg.size;
        if (hit >= 1 && cov >= 0.05) { remember(r, null, 0.3 + 0.9 * cov); const k = String(r.id); if (!seenCov.has(k)) { seenCov.add(k); chCov.push(k); } }
      }
    }
  }

  mark('kw')
  // 1.6) 结果扩展（对应流程图 R4）：首轮关键词命中的标题里取词 → 二次 LIKE 检索。
  //     目的：补"首轮字面没命中、但和命中条目同词"的记忆（原实现完全没有这一路）。
  try {
    const seedTitles = chKw.slice(0, 3)
      .map((id) => d.prepare('SELECT title FROM memories WHERE id=?').get(Number(id))?.title)
      .filter(Boolean)
    const extra = new Set()
    for (const t of seedTitles) {
      for (const w of segment(String(t))) {
        if (w.length >= 2 && [...w].length <= 6 && !terms.includes(w)) extra.add(w)
      }
    }
    // 2026-12-14：结果扩展改用索引查询（原来 6 个词各跑一次 LIKE 全表扫描，实测 6ms/次 = 36ms）
    const extBig = d.prepare("SELECT m.* FROM memories_bigram_fts f JOIN memories m ON m.id = f.rowid WHERE memories_bigram_fts MATCH ? AND m.status='active' LIMIT 10")
    const extFts = d.prepare("SELECT m.* FROM memories_fts f JOIN memories m ON m.id = f.rowid WHERE memories_fts MATCH ? AND m.status='active' LIMIT 10")
    for (const w of [...extra].slice(0, 6)) {
      try {
        const q = '"' + w.replace(/"/g, ' ') + '"'
        const rs = [...(w.length >= 3 ? extFts.all(q) : extBig.all(q))]
        for (const r of rs) {
          const k = String(r.id)
          if (seenExt.has(k)) continue
          seenExt.add(k)
          chExt.push(k)
          if (!rows.has(Number(r.id))) { rows.set(Number(r.id), r); baseScore.set(Number(r.id), 0.3) }
        }
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }

  // 1.7) 图扩散召回（对应流程图 R3）：关键词通道 top3 作种子，沿 links 扩展 1 跳
  try {
    const seeds = chKw.slice(0, 3).map((x) => Number(x)).filter((n) => Number.isFinite(n));
    for (const sid of seeds) {
      const linkRow = d.prepare('SELECT links FROM memories WHERE id=?').get(sid);
      if (!linkRow?.links) continue;
      let links = [];
      try { links = JSON.parse(linkRow.links); } catch { continue; }
      for (const lid of links.slice(0, 5)) {
        const id2 = Number(lid);
        if (!Number.isFinite(id2) || seenGraph.has(String(id2))) continue;
        const r2 = d.prepare("SELECT * FROM memories WHERE id=? AND status='active'").get(id2);
        if (!r2) continue;
        seenGraph.add(String(id2));
        chGraph.push(String(id2));
        if (!rows.has(id2)) { rows.set(id2, r2); baseScore.set(id2, 0.35); }
      }
    }
  } catch { /* ignore */ }

  // 2.5) 向量命中的记忆也进入候选（可能没被词面命中）
  for (const [vid, vs] of vecScores) {
    if (rows.has(vid)) continue;
    const r = d.prepare("SELECT * FROM memories WHERE id=? AND status='active'").get(vid);
    if (r) { rows.set(vid, r); baseScore.set(vid, vs * 1.2); }
  }

  // 2.9) IDF 加权 + DF 表（2026-12-14 合并：原来两次全表扫描、循环体完全相同；
  //      并且预先拼一次文本数组——原来每个 term 都要对每条记忆重新 String()+拼接 12520 次）
  const idfMap = new Map();
  const dfIdf = new Map();
  try {
    const docs = d.prepare("SELECT title, body FROM memories WHERE status='active' LIMIT " + RCFG.scanLimit).all();
    const texts = docs.map((x) => String(x.title ?? "") + " " + String(x.body ?? ""));
    const N2 = texts.length;
    for (const t of terms) {
      let dfc = 0;
      for (const text of texts) { if (text.includes(t)) dfc += 1; }
      idfMap.set(t, Math.log((N2 + 1) / (dfc + 1)) + 1);
      dfIdf.set(t, dfc);
    }
  } catch { /* ignore */ }
  const totalIdf = terms.reduce((s, t) => s + (idfMap.get(t) ?? 1), 0) || 1;

  mark('side')
  // 3) 过滤 + 打分：覆盖率（IDF 加权）× 来源权重 × (0.5+重要度) × 遗忘衰减
  // 2026-12-14：多路 RRF 分（惰性计算一次），opts.fusion='weighted' 可回退旧行为
  let rrfScores = null;
  const fusionMode = String(opts.fusion ?? 'rrf');
  // 2026-12-14：qToks 提到循环外（原来每个候选都要重算一次 bm25Tokens(q)，候选多时是平方级浪费）
  const qToksCache = bm25Tokens(q);
  // 2026-12-14：LTR 是否可用。ltr-weights.json 不存在时 ltrScore 恒返回 null，
  // 但原实现仍对每个候选做完整特征计算（含 800 字分词）——纯浪费，这里整块跳过。
  const ltrOn = (() => { try { return !!loadLtr() } catch { return false } })();
  const scored = [];
  for (const [id, row] of rows) {
    const rScope = String(row.scope);
    if (scope !== null && rScope !== scope) continue;
    if (scope === "session" && sessionId && String(row.session_id) !== sessionId) continue;
    const hitCount = hitTerms.get(id)?.size ?? 0;
    // IDF 加权覆盖率：命中的稀有词权重高（"猫娘">>"数据"）
    let hitIdf = 0;
    for (const ti of (hitTerms.get(id) ?? [])) hitIdf += idfMap.get(terms[ti]) ?? 1;
    // 覆盖率：词面命中优先（命中即 ≥0.55）；纯向量召回折算上限 0.5（不能压过词面精确命中）
    const vscore = vecScores.get(id) ?? 0;
    const coverage = hitCount === 0
      ? Math.min(0.5, 0.25 + vscore * 0.3)
      : Math.max(0.55, hitIdf / totalIdf);
    // 多词长查询：IDF 加权后门槛（命中稀缺词即高覆盖）
    const minCov = terms.length > 6 ? Math.min(RCFG.minCov, 0.15) : RCFG.minCov;
    if (hitCount > 0 && terms.length > 1 && coverage < minCov) continue;
    const imp = Number(row.importance ?? 0.5);
    // 向量分并入基础分（×1.2），但保留 importance/decay/layer 的轻量调节——
    // 实测纯向量主排序反而降到 35%（21 条库区分度不够），45% 这个组合最好。
    let base = Math.max(baseScore.get(id) ?? 0, (vecScores.get(id) ?? 0) * 0.85);
    // 多路 RRF：名次融合分与词面/向量分取高者（免疫权重与量纲漂移）
    if (fusionMode === 'rrf') {
      try {
        if (rrfScores === null) rrfScores = normalizeScores(rrf([chKw, chVec, chCov, chGraph, chExt]));
        const rf = rrfScores.get(String(id)) ?? 0;
        // 乘法加成：多通道命中的条目在原序上被提升，单通道不变。
        // （原先取 max 会被大 base 压制，实测 13 条库里 rrf 与 weighted 结果完全一致，等于没生效）
        if (rf > 0) base = base * (1 + 0.10 * rf); // 2026-12-14 调优：乘法加成只升不降（0.65+0.35rf 最低打 0.65 折 → 合成跑分 recall 掉 0.05~0.10；改小加成后 exact 0.60 / fuzzy 0.30 / MRR 0.430）
      } catch { /* ignore */ }
    }
    // 【hard gate】2026-12-11：相关性太低直接不进候选（不管 importance 多高）
    // 理由：另对话实测「查手册页数」时 imp=0.95 的 MaxSim 总结硬顶第 2 名，跟手册无关
    const REL_GATE = RCFG.relGate
    if (base < REL_GATE) continue
    // title 命中加权：标题匹配查询词 → 强信号（对抗"泛化记忆霸榜"）
    try {
      const titleText = String(row.title ?? "");
      let titleHit = 0;
      for (const t of terms) if (t.length >= 2 && titleText.includes(t)) titleHit += 1;
      if (titleHit > 0) base *= Math.min(1.8, 1 + 0.25 * titleHit);
      // 强短语匹配：query 里的 2+ 字词段完整出现在 title → 强信号
      for (const t of terms) {
        if (t.length >= 2 && String(row.title ?? "").includes(t)) { base *= 1.35; break; }
      }
    } catch { /* ignore */ }
    // 信任门：导入类（import）记忆默认降权，避免外来内容压过本机记忆
    let trust = String(row.source ?? "model") === "import" ? 0.5 : 1;
    try { if (String(row.tags ?? "").includes("untrusted")) trust *= 0.3; } catch { /* ignore */ }
    // 层加权：画像常驻优先，日志降权，其余中性
    const LAYER_W = { profile: 1.2, fact: 1.05, project: 1, task: 1, log: 0.7, rules: 1.1 };
    const layerW = LAYER_W[String(row.layer ?? "project")] ?? 1;
    // 时效性（2026-12-02）：新记忆优先——created_at 越近权重越高（7 天内 ×1.3，30 天 ×1.0，90 天 ×0.8）
    let recency = 1;
    try {
      const ageDays = Math.max(0, (Date.now() - Date.parse(String(row.created_at ?? ""))) / 86400000);
      if (Number.isFinite(ageDays)) {
        if (ageDays <= 7) recency = 1.3;
        else if (ageDays <= 30) recency = 1.0;
        else if (ageDays <= 90) recency = 0.85;
        else recency = 0.7;
      }
    } catch { /* ignore */ }
    // 标题加权：按 query 词在标题里的命中比例给分（1.0~2.0）
    // 标题是记忆最精准的浓缩；旧版只要命中一个词就固定 ×1.4，区分不出"标题全中"和"蹭到一个词"
    let titleBoost = 1;
    try {
      const tStr = String(row.title ?? "");
      if (tStr) {
        let hits = 0, total = 0;
        for (const w of qToksCache) {
          if (w.length < 2) continue;
          total++;
          if (tStr.includes(w)) hits++;
        }
        // 2026-12-11：title 一个词都没中 → 降权（对抗泛化记忆霸榜）
        if (total > 0) {
          if (hits > 0) titleBoost = 1 + (hits / total)  // 命中一半 → 1.5，全中 → 2.0
          else titleBoost = 0.6                          // 一个都没中 → 降权
        }
      }
    } catch { /* ignore */ }
    // 【硬门槛】2026-12-11：query 实词 title 一个都没中 + 相关性 < 1.0 → 丢弃
    // 理由：另对话实测「查手册页数」时 #259（MaxSim 总结，rel 1.32）硬顶第 1，title/body 都不含 query 词
    try {
      let wordHits = 0
      const tStr2 = String(row.title ?? '')
      const bStr2 = String(row.body ?? '')
      for (const w of qToksCache) {
        if (w.length < 2) continue
        if (tStr2.includes(w) || bStr2.includes(w)) wordHits++
      }
      if (wordHits === 0 && base < 1.0) continue
    } catch { /* ignore */ }
    // 概念版 P0·元认知：置信度加权（低置信度 0.7x，高 1.0x）
    let confW = 1;
    try { const cf = Number(row.confidence); if (Number.isFinite(cf)) confW = 0.9 + 0.1 * Math.max(0, Math.min(1, cf)); } catch { /* ignore */ }
    // 时间词命中 → 时间范围内的记忆 ×1.5
    if (timeRange) {
      try {
        const ct = Date.parse(String(row.created_at ?? ""));
        if (Number.isFinite(ct) && ct >= timeRange.from.getTime() && ct < timeRange.to.getTime()) confW *= 1.5;
      } catch { /* ignore */ }
    }
    // 旧版本/重复条目（stale）：不删除，但检索降权（保留可召回性）
    try { const tg = String(row.tags ?? ""); if (tg.includes("stale")) confW *= 0.45; } catch { /* ignore */ }
    // 系统记录（压缩事件/重注入/摘要）不算知识——检索硬降权
    try { const tg = String(row.tags ?? ""); if (tg.includes("reinject") || tg.includes("compaction")) confW *= 0.3; } catch { /* ignore */ }
    // 极低质量（元信息，quality<0.1）——检索硬降权
    try { const qq = Number(row.quality); if (Number.isFinite(qq) && qq < 0.1) confW *= 0.3; } catch { /* ignore */ }
    // 【熟悉度加权】v3 实验（2026-12-09）：被想起过的记忆更容易被再想起（类似人类）
    const useW = 1 + 0.12 * Math.min(5, Number(row.use_count ?? 0))
    const baseEff = base * coverage * (0.5 + imp) * decayFactor(String(row.last_used ?? "")) * trust * layerW * recency * titleBoost * confW * useW
    // LTR 融合：用学习权重重排（LTR 分 × 原有基础分），失败则用原 eff
    let eff = baseEff;
    if (ltrOn) try {
      const docToks = bm25Tokens(String(row.title ?? "") + " " + String(row.body ?? ""));
      const qToks = qToksCache;
      let bm = 0;
      const avgdl = 60;
      const N2 = rows.size || 1;
      for (const w2 of qToks) {
        const f = docToks.filter((x) => x === w2).length;
        if (!f) continue;
        const dfc = dfIdf.get(w2) ?? 0;
        const idf = Math.log(1 + (N2 - dfc + 0.5) / (dfc + 0.5));
        bm += idf * (f * 2.5) / (f + 1.5 * (0.25 + 0.75 * docToks.length / avgdl));
      }
      const feats = [
        bm,
        coverage,
        (() => { let n = 0; const tt = String(row.title ?? ""); for (const t of terms) if (tt.includes(t)) n += 1; return n; })(),
        imp,
        decayFactor(String(row.last_used ?? "")),
        Math.min(1, String(row.body ?? "").length / 200),
        Math.log(1 + bm),
        terms.length,
        imp * decayFactor(String(row.last_used ?? "")),
      ];
      const ls = ltrScore(feats);
      // LTR 融合系数扫描（实测取最优）
      const LTR_K = RCFG.ltrK;
      if (ls !== null) eff = baseEff * (0.5 + LTR_K * ls);
    } catch { /* fallback */ }
    // 范围过滤（用户/模型可指定只看某几层或某类，砍掉大部分无关候选）
    if (opts.layers && Array.isArray(opts.layers) && opts.layers.length) {
      const ly = String(row.layer ?? "project");
      if (!opts.layers.includes(ly)) continue;
    }
    if (opts.kinds && Array.isArray(opts.kinds) && opts.kinds.length) {
      const kd = String(row.kind ?? "memory");
      if (!opts.kinds.includes(kd)) continue;
    }
    if (opts.tags && Array.isArray(opts.tags) && opts.tags.length) {
      let tg = [];
      try { tg = JSON.parse(String(row.tags ?? "[]")); } catch { tg = []; }
      if (!opts.tags.some((t) => tg.includes(t))) continue;
    }
    if (eff < RCFG.effFloor) continue; // 噪声阈值（可注入）
    // 纯相关性门槛（baseEff = 词面/向量命中，不含质量/时效加权）：用于决定"要不要注入"
    if (opts.minRelevance && baseEff < opts.minRelevance) continue;
    scored.push({ eff, base: baseEff, row });
  }
  mark('scored')
  if (opts.debug) { try { return [{ id: -1, debug: { candidates: rows.size, scored: scored.length, chKw: chKw.length, chVec: chVec.length, chCov: chCov.length, chGraph: chGraph.length, chExt: chExt.length, qToks: qToksCache.length, ltrOn, prescreen: prescreenCount, marks: __tm ? __tm.marks : null } }] } catch { /* ignore */ } }
  scored.sort((a, b) => b.eff - a.eff);
  // MaxSim v4 重排（token 级 late-interaction，实测 88%）：top20 候选 → MaxSim 打分 → 取 topK
  let head = scored.slice(0, RCFG.maxsimTopN > 0 ? RCFG.maxsimTopN : Math.max(topK * 4, 20));
  try {
    // 2026-12-14 消融开关：opts.noMaxsim 跳过 MaxSim 重排（profiling / 降级用）
    if (opts.noMaxsim) throw new Error("noMaxsim: skip")
    const qv = encodeTokens(q);
    const withMs = head.map((item) => {
      let ms = 0;
      try {
        const dv = docTokenVec(item.row);
        ms = maxsim(qv, dv);
      } catch { ms = 0; }
      return { ...item, ms };
    });
    // 纯 MaxSim 排序（实测最准，92%；title 加成试过会破坏排序，已回滚）
    withMs.sort((a, b) => (b.ms - a.ms) || (b.eff - a.eff));
    head = withMs;
    head = withMs;
  } catch { /* fallback original order */ }
  // links 游走（HippoRAG 简化）：从 top3 种子沿 links 扩展 1 跳，补进候选
  try {
    if (head.length > 0) {
      const seeds = head.slice(0, 3).map((x) => Number(x.row.id));
      const seen = new Set(head.map((x) => Number(x.row.id)));
      for (const sid of seeds) {
        const linkRows = d.prepare("SELECT links FROM memories WHERE id=?").get(sid);
        if (!linkRows?.links) continue;
        let links = [];
        try { links = JSON.parse(linkRows.links); } catch { continue; }
        for (const lid of links.slice(0, 3)) {
          const id2 = Number(lid);
          if (seen.has(id2)) continue;
          const r2 = d.prepare("SELECT * FROM memories WHERE id=? AND status='active'").get(id2);
          if (!r2) continue;
          seen.add(id2);
          head.push({ eff: (head[0]?.eff ?? 0) * 0.5, ms: 0, row: r2 });
        }
      }
    }
  } catch { /* ignore */ }
  // 检索去重（2026-12-02）：同标题只保留一条（session+global 双份会挤压其他结果）
  const seenTitle = new Set();
  const deduped = [];
  for (const item of head) {
    const t = String(item.row.title ?? "").trim();
    if (t && seenTitle.has(t)) continue;
    if (t) seenTitle.add(t);
    deduped.push(item);
    if (deduped.length >= topK + 5) break;
  }
  // 【排除自匹配】2026-12-15（0.4.0 补回）：query 本身被存成记忆 → 命中自己（score 5-9）挤掉真正相关的
  const qNorm = String(q || '').trim().replace(/\s+/g, '').toLowerCase()
  const notSelf = deduped.filter(({ row }) => {
    const t = String(row.title || '').trim().replace(/\s+/g, '').toLowerCase()
    if (!t || !qNorm) return true
    if (t === qNorm) return false                    // 完全相同
    if (t.length >= 8 && qNorm.length >= 8 && (t.startsWith(qNorm.slice(0, 8)) || qNorm.startsWith(t.slice(0, 8)))) {
      // 前 8 字相同 + 长度不超过 2.5 倍 → 疑似同一句原话（用户原话被存成标题，下一轮又原样说出）
      const short = Math.min(t.length, qNorm.length)
      const long = Math.max(t.length, qNorm.length)
      if (long <= short * 2.5) return false
    }
    return true
  })
  const out = notSelf.slice(0, topK).map(({ eff, base, row }) => {
    const m = rowToMemory(row);
    m.effectiveScore = Math.round(eff * 10000) / 10000;
    if (base !== undefined) m.relevanceScore = Math.round(base * 10000) / 10000;
    return m;
  });

  if (out.length) {
    const stmt = d.prepare("UPDATE memories SET use_count = use_count + 1, last_used = ? WHERE id = ?");
    const now = nowIso();
    for (const m of out) stmt.run(now, m.id);
  }
  try { logRecall(q, out.map((m) => m.id), { scope, sessionId }); } catch { /* ignore */ }
  return out;
}

/** 压缩状态：本会话被压缩过几次、最近一次时间（不更新计数）。 */
export function compactionStatus(sessionId) {
  const d = openMemoryDb();
  const row = d.prepare(
    "SELECT COUNT(*) AS n, MAX(created_at) AS last_at FROM memories WHERE scope='session' AND session_id=? AND kind='summary' AND status='active'"
  ).get(String(sessionId));
  return { count: Number(row?.n ?? 0), lastAt: String(row?.last_at ?? "") };
}

/** 把会话里高价值的记忆提升为全局（复制一条 global，保留会话版本）。 */
export function promoteMemories({ sessionId, importance = 0.8, useCount = 3 } = {}) {
  const d = openMemoryDb();
  const rows = d.prepare(
    "SELECT * FROM memories WHERE status='active' AND scope='session' AND session_id=? AND kind != 'summary' AND (importance >= ? OR use_count >= ?)"
  ).all(String(sessionId), Number(importance), Number(useCount));
  let promoted = 0;
  for (const r of rows) {
    const dup = r.source_ref
      ? d.prepare("SELECT id FROM memories WHERE status='active' AND scope='global' AND source_ref=?").get(r.source_ref)
      : d.prepare("SELECT id FROM memories WHERE status='active' AND scope='global' AND title=?").get(r.title);
    if (dup) continue;
    // A 方案（2026-12-03）：不复制副本——标记 promoted（global 检索时纳入）
    try {
      const tags = JSON.parse(r.tags || "[]");
      if (!tags.includes("promoted")) tags.push("promoted");
      d.prepare("UPDATE memories SET tags=?, importance=MAX(importance, 0.75) WHERE id=?").run(JSON.stringify(tags), r.id);
      promoted += 1;
    } catch { /* ignore */ }
  }
  return { promoted };
}

/** 按来源前缀 / 时间 / 会话批量软删除（可追溯）。 */
export function purgeMemories(opts = {}) {
  const d = openMemoryDb();
  const conds = ["status='active'"];
  const args = [];
  if (opts.sourcePrefix) { conds.push("source_ref LIKE ?"); args.push(String(opts.sourcePrefix) + "%"); }
  if (opts.olderThanDays !== undefined && Number.isFinite(Number(opts.olderThanDays))) {
    conds.push("created_at < ?");
    args.push(new Date(Date.now() - Number(opts.olderThanDays) * 86400000).toISOString());
  }
  if (opts.sessionId) { conds.push("session_id = ?"); args.push(String(opts.sessionId)); }
  const where = conds.join(" AND ");
  const info = d.prepare("UPDATE memories SET status='superseded' WHERE " + where).run(...args);
  return { forgotten: Number(info.changes ?? 0) };
}

export function forgetMemory(id) {
  const d = openMemoryDb();
  d.prepare("UPDATE memories SET status='superseded' WHERE id=?").run(Number(id));
  return { id: Number(id), forgotten: true };
}

/** 概念版 P2·关系抽取（模型 1 接入点）：模型缺失时回退规则。 */
export function extractRelations(text) {
  const t = String(text ?? "").slice(0, 300);
  if (!t) return [];
  // 规则触发词：四类关系的模式（先定位候选实体对）
  const REL = [
    [/([\u4e00-\u9fa5A-Za-z0-9_]{2,16})[，,。；;：:]?\s*(导致|造成|引发|因此|所以)[，,。；;：:]?\s*([\u4e00-\u9fa5A-Za-z0-9_]{2,16})/, "causes"],
    [/([\u4e00-\u9fa5A-Za-z0-9_]{2,16})[，,。；;：:]?\s*(影响|决定|依赖)[，,。；;：:]?\s*([\u4e00-\u9fa5A-Za-z0-9_]{2,16})/, "affects"],
    [/([\u4e00-\u9fa5A-Za-z0-9_]{2,16})[，,。；;：:]?\s*(属于)[，,。；;：:]?\s*([\u4e00-\u9fa5A-Za-z0-9_]{2,16})/, "is_a"],
    [/([\u4e00-\u9fa5A-Za-z0-9_]{2,16})[，,。；;：:]?\s*(包含|包括|含有)[，,。；;：:]?\s*([\u4e00-\u9fa5A-Za-z0-9_]{2,16})/, "contains"],
  ];
  // 1) 规则定位候选对（必须有触发词，否则模型也没有可用输入）
  let cand = null;
  for (const [re, rel] of REL) {
    const m = t.match(re);
    if (m) {
      const a = m[1].trim(), b = m[3].trim();
      if (a !== b && a.length >= 2 && b.length >= 2) { cand = { from: a, to: b, ruleRel: rel }; break; }
    }
  }
  if (!cand) return [];
  // 2) 模型纠错（置信度 > 0.8 且非 none 时采用模型判断）
  try {
    const relModel = relModelLoader();
    if (relModel) {
      const r = relModel.classify(t, cand.from, cand.to);
      // 阈值 0.86：实测 none 类在 0.84 附近有假阳性（"X 的体积是 9.5MB" 被判 is_a），
      // 图检索是补充通道，漏比错好。
      if (r && r.rel !== "none" && r.conf >= 0.86) {
        return [{ from: cand.from, rel: r.rel, to: cand.to, by: "model" }];
      }
    }
  } catch { /* 模型不可用 → 用规则 */ }
  return [{ from: cand.from, rel: cand.ruleRel, to: cand.to, by: "rule" }];
}

/** 关系模型由插件启动时注入（见 memory.mjs），未注入则永远走规则。 */
let injectedRelModel = null;
/** @param {{ classify: (text: string, a: string, b: string) => { rel: string, conf: number } | null }} m */
export function setRelModel(m) { injectedRelModel = m; }
function relModelLoader() { return injectedRelModel; }

/** 概念版 P2·图检索：query 实体 → relations 展开（1 跳）→ 记忆 id 列表。 */
export function searchByRelations(query, opts = {}) {
  const d = openMemoryDb();
  const topK = Math.max(1, Math.min(20, Number(opts.topK ?? 5)));
  const q = String(query ?? "").trim();
  if (!q) return [];
  // 简单实体匹配：query 的连续 2-6 字片段 vs relations 实体
  const segs = new Set();
  const chars = Array.from(q);
  for (let n = 2; n <= 6; n += 1) {
    for (let i = 0; i + n <= chars.length; i += 1) segs.add(chars.slice(i, i + n).join(""));
  }
  const scored = new Map();
  try {
    const rels = d.prepare("SELECT from_entity, to_entity, type, memory_id FROM relations").all();
    for (const r of rels) {
      const f = String(r.from_entity ?? ""), t = String(r.to_entity ?? "");
      let hit = 0;
      for (const s of segs) { if (f.includes(s) || t.includes(s)) { hit = 1; break; } }
      if (!hit) continue;
      const mid = Number(r.memory_id);
      scored.set(mid, (scored.get(mid) ?? 0) + 1);
    }
  } catch { /* no relations table */ }
  const ids = [...scored.entries()].sort((a, b) => b[1] - a[1]).slice(0, topK).map((x) => x[0]);
  if (ids.length === 0) return [];
  const ph = ids.map(() => "?").join(",");
  const rows = d.prepare("SELECT * FROM memories WHERE status='active' AND id IN (" + ph + ")").all(...ids);
  return rows.map(rowToMemory);
}

/** 概念版 P0·免疫：冲突检测——高相似但标题不同的记忆标 conflict（供模型/UI 辨别）。 */
export function scanConflicts(limit = 200) {
  const d = openMemoryDb();
  let marked = 0;
  try {
    const rows = d.prepare("SELECT id, title, body, tags, created_at FROM memories WHERE status='active' ORDER BY id DESC LIMIT ?").all(Number(limit));
    for (let i = 0; i < rows.length; i += 1) {
      for (let j = i + 1; j < rows.length; j += 1) {
        const a = rows[i], b = rows[j];
        const ta = String(a.title ?? ""), tb = String(b.title ?? "");
        if (!ta || !tb || ta === tb) continue;
        let sim = 0;
        try { sim = bigramSimilarity(String(a.body ?? "").slice(0, 300), String(b.body ?? "").slice(0, 300)); } catch { continue; }
        if (sim > 0.9) {
          // 高相似但不同标题 → 可能是同一事实的不同版本
          try {
            const tagsA = JSON.parse(a.tags || "[]");
            if (!tagsA.includes("conflict")) { tagsA.push("conflict"); d.prepare("UPDATE memories SET tags=? WHERE id=?").run(JSON.stringify(tagsA), a.id); marked += 1; }
          } catch { /* ignore */ }
          try {
            const tagsB = JSON.parse(b.tags || "[]");
            if (!tagsB.includes("conflict")) { tagsB.push("conflict"); d.prepare("UPDATE memories SET tags=? WHERE id=?").run(JSON.stringify(tagsB), b.id); marked += 1; }
          } catch { /* ignore */ }
        }
      }
    }
  } catch { /* ignore */ }
  return { marked };
}

/** dream 整理：合并同 scope/session 下完全同名且高度相似的重复记忆（软删旧条）。 */
export function dreamOnce() {
  const d = openMemoryDb();
  const groups = d.prepare(
    "SELECT title, scope, session_id, COUNT(*) AS n, MAX(id) AS keep FROM memories WHERE status='active' GROUP BY title, scope, session_id HAVING n > 1"
  ).all();
  let merged = 0;
  for (const g of groups) {
    // 只合并 body 也高度相似的（防“同名不同内容”）
    const rows = d.prepare("SELECT id, body FROM memories WHERE status='active' AND title=? AND scope=? AND session_id=? ORDER BY id").all(g.title, g.scope, g.session_id);
    const keep = rows[rows.length - 1];
    for (const r of rows.slice(0, -1)) {
      const sim = bigramSimilarity(String(r.body), String(keep.body));
      if (sim >= 0.95) {
        d.prepare("UPDATE memories SET status='superseded' WHERE id=?").run(r.id);
        merged += 1;
      }
    }
  }
  return { merged, archivable: archivableCount() };
}

/** 时间线：按创建时间范围列记忆（“昨天干了什么”的检索基础）。 */
export function timeline({ since, until, scope, sessionId, limit = 20 } = {}) {
  const d = openMemoryDb();
  const conds = ["status='active'"];
  const args = [];
  if (since) { conds.push("created_at >= ?"); args.push(String(since)); }
  if (until) { conds.push("created_at <= ?"); args.push(String(until)); }
  if (scope) { conds.push("scope = ?"); args.push(String(scope)); }
  if (sessionId) { conds.push("session_id = ?"); args.push(String(sessionId)); }
  const sql = "SELECT * FROM memories WHERE " + conds.join(" AND ") + " ORDER BY created_at DESC LIMIT ?";
  const rows = d.prepare(sql).all(...args, Math.max(1, Math.min(50, Number(limit) || 20)));
  return rows.map(rowToMemory);
}

/** 工作方向：把最近 7 天的会话记忆汇总成一条 global 方向记忆（同一天只更新一条）。 */
export function upsertDirection() {
  const d = openMemoryDb();
  const since = new Date(Date.now() - 7 * 86400000).toISOString();
  const rows = d.prepare(
    "SELECT id, title, next_hint FROM memories WHERE status='active' AND scope='session' AND created_at >= ? AND kind IN ('task','decision') ORDER BY created_at DESC LIMIT 6"
  ).all(since);
  if (rows.length === 0) return { updated: false };
  // 2026-12-10：加闸门（另对话反馈：状态正文是「可以」「其他的那些抄送就可以吗」这种碎片）
  // 判据：有数字 / 有路径 / 有动作词 / 长度 >= 15 才算有信息量
  const meaningful = (t) => {
    const x = String(t || '').trim()
    if (x.length < 10) return false
    if (/\d/.test(x)) return true
    if (/[A-Za-z]:[\\/]|\.(md|json|mjs|js|py|txt|pdf|docx)\b/i.test(x)) return true
    if (/(决定|改用|改成|选择|方案|实现|修复|添加|删除|重写|优化|完成|上线|部署|缺陷|漏洞|错误|失败)/.test(x)) return true
    return false
  }
  const kept0 = rows.filter((r) => meaningful(String(r.title)) || meaningful(String(r.next_hint || '')))
  // 去重（同 title 前 12 字）
  const seenP = new Set()
  const kept = []
  for (const r of kept0) {
    const pfx = String(r.title || '').slice(0, 12)
    if (pfx && seenP.has(pfx)) continue
    if (pfx) seenP.add(pfx)
    kept.push(r)
  }
  if (kept.length === 0) return { updated: false, reason: 'no-meaningful' }
  const lines = kept.map((r) => '· ' + String(r.title).slice(0, 50) + (r.next_hint ? '（下一步：' + String(r.next_hint).slice(0, 40) + '）' : ''));
  const today = new Date().toISOString().slice(0, 10);
  const body = '更新于 ' + today + '\n最近 7 天的工作方向：\n' + lines.join('\n');
  // 2026-12-11：title 固定（不再带日期），日期进 body；写入前 supersede 所有旧版本
  // 理由：另对话实测「同一个 key 写了两条，#5065 12-09 和 #5097 12-10 并存，旧的还排前面」
  const title = '当前工作方向';
  try {
    d.prepare("UPDATE memories SET status='superseded' WHERE status='active' AND title LIKE '当前工作方向%' AND title != ?").run(title)
  } catch { /* ignore */ }
  const existing = d.prepare("SELECT id FROM memories WHERE status='active' AND scope='global' AND kind='task' AND title=?").get(title);
  if (existing) {
    d.prepare("UPDATE memories SET body=?, last_used=? WHERE id=?").run(body, nowIso(), existing.id);
    return { updated: true, id: Number(existing.id) };
  }
  const info = d.prepare(
    "INSERT INTO memories (scope, session_id, workspace, kind, layer, title, body, tags, importance, source, source_ref, next_hint, created_at, last_used, quality, quality_raw, quality_source) VALUES ('global','','','task','project',?,?,?,0.7,'model','',?,?,?,0.9,0.9,'structural')"
  ).run(title, body, JSON.stringify(['direction']), '按需更新', nowIso(), nowIso());
  return { updated: false, id: Number(info.lastInsertRowid) };
}

/** 最近一条工作方向记忆（供召回注入）。 */
export function latestDirection() {
  const d = openMemoryDb();
  return d.prepare("SELECT id, title, body, created_at FROM memories WHERE status='active' AND scope='global' AND kind='task' AND title LIKE '当前工作方向%' ORDER BY id DESC LIMIT 1").get() ?? null;
}

/** 一次性回填：给所有活跃记忆重新计算 related 边（历史数据迁移用）。 */
export function relinkAll() {
  const d = openMemoryDb();
  const rows = d.prepare("SELECT id, scope, session_id, title, body FROM memories WHERE status='active' ORDER BY id").all();
  let linked = 0;
  for (const r of rows) {
    try { linkSimilar(Number(r.id), String(r.title) + " " + String(r.body), String(r.scope), String(r.session_id)); linked += 1; } catch { /* ignore */ }
  }
  return { scanned: rows.length, linked };
}

/** 导出全部活跃记忆（JSON 备份用）。 */
export function exportAll() {
  const d = openMemoryDb();
  const rows = d.prepare("SELECT * FROM memories WHERE status='active' ORDER BY id").all();
  return rows.map(rowToMemory);
}

// ---------------- 遗忘曲线（strength = importance × 0.5^(days/30)） ----------------
const HALF_LIFE_DAYS = 30;
// 遗忘分级（2026-12-01）：按层设半衰期——该忘的快忘，该留的长留
const HALF_LIFE_BY_LAYER = { log: 7, task: 14, fact: 90, profile: 365, project: 30, rules: 180 };
function halfLifeFor(row) {
  return HALF_LIFE_BY_LAYER[String(row?.layer ?? "project")] ?? HALF_LIFE_DAYS;
}

export function strengthOf(row) {
  const imp = Number(row.importance ?? 0.5);
  const last = Date.parse(String(row.last_used || row.created_at || new Date().toISOString()));
  const days = Number.isFinite(last) ? Math.max(0, (Date.now() - last) / 86400000) : 0;
  return Math.round(imp * Math.pow(0.5, days / halfLifeFor(row)) * 1000) / 1000;
}

export function memoryCurve(limit = 10) {
  const d = openMemoryDb();
  const rows = d.prepare("SELECT id, title, importance, created_at, last_used, layer FROM memories WHERE status='active' ORDER BY importance DESC LIMIT ?").all(Number(limit) || 10);
  return rows.map((r) => {
    const base = Number(r.importance ?? 0.5);
    const t0 = Date.parse(String(r.last_used || r.created_at || new Date().toISOString()));
    const now = Date.now();
    const points = [];
    for (let d2 = 0; d2 <= 30; d2 += 5) {
      const t = now + d2 * 86400000;
      const days = Math.max(0, (t - t0) / 86400000);
      points.push({ day: d2, strength: Math.round(base * Math.pow(0.5, days / halfLifeFor(r)) * 1000) / 1000 });
    }
    return { id: Number(r.id), title: r.title, base, now: strengthOf(r), points };
  });
}

export function archiveStale() {
  const d = openMemoryDb();
  const cutoff = new Date(Date.now() - 60 * 86400000).toISOString();
  const rows = d.prepare("SELECT id, importance, created_at, last_used, layer FROM memories WHERE status='active' AND (last_used < ? OR last_used IS NULL)").all(cutoff);
  let n = 0;
  for (const r of rows) {
    if (strengthOf(r) < 0.3) {
      d.prepare("UPDATE memories SET status='archived' WHERE id=?").run(r.id);
      n += 1;
    } else {
      // 冷数据标记：60 天未用但还没到归档线 → tags 加 cold（默认不参与检索，扫描面减半）
      try {
        const t = JSON.parse(r.tags || "[]");
        if (!t.includes("cold")) {
          t.push("cold");
          d.prepare("UPDATE memories SET tags=? WHERE id=?").run(JSON.stringify(t), r.id);
        }
      } catch { /* ignore */ }
    }
  }
  return n;
}

/** 每日备份：每天最多一份，保留 7 天（计划 §11 的缓解项）。 */
export function backupDaily(keepDays = 7) {
  const d = openMemoryDb();
  const home = resolveHome();
  const dir = path.join(home, "memory", "backup");
  mkdirSync(dir, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  const target = path.join(dir, today + ".db");
  if (!existsSync(target)) {
    try {
      // 用 SQLite 的 VACUUM INTO 生成一致性快照（WAL 下比直接复制文件安全）
      d.exec("VACUUM INTO '" + target.replace(/'/g, "''") + "'");
    } catch {
      try { copyFileSync(dbPath, target); } catch { /* ignore */ }
    }
  }
  // 清理过期备份
  try {
    const cutoff = Date.now() - keepDays * 86400000;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".db")) continue;
      const fp = path.join(dir, f);
      try { if (statSync(fp).mtimeMs < cutoff) rmSync(fp); } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return target;
}

/** 可归档条目：180 天未用且 importance<0.3（不自动删，只标记）。 */
export function archivableCount() {
  const d = openMemoryDb();
  const cutoff = new Date(Date.now() - 180 * 86400000).toISOString();
  const row = d.prepare(
    "SELECT COUNT(*) AS n FROM memories WHERE status='active' AND importance < 0.3 AND (last_used = '' OR last_used < ?)"
  ).get(cutoff);
  return Number(row?.n ?? 0);
}

export function stats() {
  const d = openMemoryDb();
  const total = d.prepare("SELECT COUNT(*) AS n FROM memories WHERE status='active'").get().n;
  const byScope = d.prepare("SELECT scope, COUNT(*) AS n FROM memories WHERE status='active' GROUP BY scope").all();
  const byLayer = d.prepare("SELECT layer, COUNT(*) AS n FROM memories WHERE status='active' GROUP BY layer").all();
  const sessions = d.prepare("SELECT COUNT(DISTINCT session_id) AS n FROM memories WHERE scope='session' AND status='active'").get().n;
  return { dbPath: dbPath, total: Number(total), byScope: byScope.map((r) => ({ scope: r.scope, n: Number(r.n) })), byLayer: byLayer.map((r) => ({ layer: r.layer, n: Number(r.n) })), sessions: Number(sessions) };
}
