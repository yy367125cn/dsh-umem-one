# Changelog

## 0.4.0（2026-12-15）— V4.0 本地版

### 上下文-记忆联动
- 压缩三级联动修通：`compaction/summary` 载荷形态兼容；`compaction/end` 的区间取 summary 的 `shadowedRange`；右链补 import（findLedgers/ingestJsonl/processSession）
- `chunks.db` 建表（chunks + chunks_fts(trigram) + 触发器 + embedding/embedding_xling）
- 压缩阈值动态化：`compactLimitOf()` = min(W×0.8, W−maxTokens−65536)，当前 deepseek-flash = 727,040；60/80% 预警用同一基线
- REINJECT 追加文件锚点；压缩时写「工作集文件」pointer 记忆

### 检索
- RRF 融合：`base * (1 + 0.10 * rf)`（0.65+0.35rf 会掉 recall）
- xling 跨语言模型（256 维）：`embedding_xling` 列 + 写入 + 后台 worker_threads 懒回填
- 文件工作记忆（实验）：锚点全路径 + run_code/pwsh 路径抽取
- 决策通道接入 buildRecall；bigram 索引；RCFG 参数化 + `maxsimTopN` 开关
- 经验知识库接口：kb-bridge.mjs + `memory_search(include_kb)`
- MaxSim 模型升级 maxlen=128（LME s_cleaned 72 题 evidenceRecall@5 66.7%→79.2%）

### 其它
- `embedding_xling` 迁移、xling 回填；模型目录统一解析（包内 models → 首启拷贝）；fail-loud

## 0.3.6（2026-12-15）— 从 v4 回移的稳定版修复

### 压缩联动（修通）
- 右链 import 缺失修复：`findLedgers` / `ingestJsonl` / `processSession` 之前用了但没 import → ReferenceError 被 try/catch 吞掉 → 压缩后右链从未跑过
- `compaction/summary` 载荷形态兼容（string / 文本块数组 / 其他），不再抛错被吞
- `compactionRanges`：区间取 `shadowedRange`（`compaction/end` 只有 compactionId/turn）
- `chunks.db` 建表（`ensureChunksSchema`：chunks + chunks_fts(trigram) + 触发器 + embedding/embedding_xling）；ingest 时写 chunk 向量
- `tokenBefore` 改用 usage 口径：`contextRatio × compactLimitOf`（之前 estTok 只有几万，真值几十万）

### 压缩阈值动态化
- `compactLimitOf()` = min(W×0.8, W−maxTokens−65536)；当前 contextWindow=1,048,576、maxTokens=256,000、headroom=65,536 → **727,040**（旧硬编码 678,464 已过期）
- 60/80% 预警与 contextRatio 用同一基线

### 检索 / 注入
- **排除自匹配**：query 与记忆标题相同（或前 8 字相同且长度 ≤2.5 倍）→ 不返回它自己（防「用户原话被存成记忆 → 下一轮原样查询命中自己」）；去重候选多取 5 条以补齐 topK
- **决策通道接入 buildRecall**（五通道之一；0.3.3 里没 import `searchDecisions`，决策从未注入）
- 模型目录解析：首次启动从包内 `models/` 幂等拷贝到 `DSH_HOME/memory/`；必需模型缺失 fail-loud

### 说明
- 本版为 0.3.x 稳定线的修复集（从 v4 挑的低风险项）；RRF 融合、xling 跨语言、bigram 索引、kb-bridge、classify 重构等留给 V4

## 0.3.2（2026-12-11）

### 修复：UI 不显示（panel.js 没打包）
- `package.json` 的 `files` 没有 `memory-panel/`，`panel.js` 没进 npm 包
- 后缀 `PLUGIN_DIR` 指向 `lib/`，`CLIENT_FILE` 找 `lib/memory-panel/panel.js`
- 修复：把 `panel.js` 复制到 `lib/memory-panel/`（`files: lib/` 自动包含）

### 影响
- 之前 npm 装 dsh-umem-one：**后端能跑，但 UI 不显示**（没有侧边栏/顶部按钮）

## 0.3.1（2026-12-11）

### 修复：写死路径（别人装不了）
- index.mjs 里 18 处 M: 盘日志路径 → 改用 memoryHome()（动态）
- 10 个模块的 DSH_HOME || 'M:/DSH-2.0/home' fallback → 改成相对路径（path.resolve(here, '..', '..', '..')）
- scene-cls.mjs 写死的模型路径 → 自适应（DSH_HOME / 包内 / 相对）
- selflearn/ 不再发布（自学习已停用，且训练脚本写死 M: 盘）

### 验证
- 包 lib/ 里 M:/ 或 M:\ 写死路径：0 处
- 所有模块语法检查通过

## 0.3.0（2026-12-10）

### 右链补全（离线切块 → 池 → 记忆）
- `chunk2mem.mjs`：tier 3 → memories（去重、增量）
- `pool.mjs`：备洗池 tier 2 → 提升/删除（quality 打分）
- `sec.mjs`：二次备选 + importance 回写（0.85/0.7/0.6）
- `auto_ingest.mjs`：串起账本→切块→入库→分档→pool→chunk2mem→sec
- 触发：压缩时自动（当前会话）+ `/memory ingest` 手动

### 助手内容可检索
- `includeAssistant` 默认 true（之前排除 tier 5）
- tier 5 的 raw_tail 重建（7,768 条完整版，平均 649→3,362 字符）
- tier 5 补 embedding
- FTS 重建（两列都填）

### 性能优化
- LIKE 只跑最长的 3 个词（16→3）：chunks 检索 1,225ms → 241ms（5 倍）
- 加 `idx_chunks_tier` / `idx_chunks_session` 索引
- LIKE 只查 tier 3/5

### 状态建模
- 状态 upsert：`当前工作方向` 等状态类记忆写入时自动 supersede 旧版本（6 条 → 1 条）
- 注入去重：同 title 前缀只留最新
- next_hint 提前（不再被截断剪掉）

### 实验特性
- 盲盒注入（随机闪回）：每 N 轮随机抽 1 条 profile/情感记忆
- 熟悉度加权：`useW = 1 + 0.12 × min(5, use_count)`

### 其他
- session 路由空值修复（空 sessionId 返回空）
- 账本原话跨会话误捞修复（加 sessionId 过滤）
- decision 层映射修复（decision → project，之前错误映射到 fact）
- 自学习停用（跑完报错 + 产物没用上）
- 模型路径自适应（`model-path.mjs`，兼容 profile 和 npm 包两种布局）

## 0.2.4

（参见 git 历史）

## 0.2.0

- 分层记忆：session（对话内）/ global（跨会话）；写入默认 session，
  global 白名单（profile/rule/decision≥0.8），自动路由（pointer/task 等转 session）
- 规则层（rules）：kind=rule → layer=rules（用户约定/偏好）
- 对话检索：未沉淀对话账本可检索（MaxSim token 级），只索引 user/assistant 自然语言
- 压缩三位一体：预警（60%/80%，持久化）+ 预沉淀 + 重注入（持久化）+ 摘要 + 存档
- 自学习：每轮触发（5 分钟节流 + running.lock 防重复）、日志 last-run.log、A/B 门控
- 难负例训练数据：hardneg（排除任意 query 正样本，避免冲突）
- 标题加权：query 词命中标题 ×1.4
- 信任门修复：空 workspace = 本机（distill/compaction 不被压 importance）
- 提升机制：session → global 改为标记（tags=promoted），不复制副本
- 五档蒸馏间隔调整：low 6 / high 3 / max 2 / ultra 1

## 0.1.0

- 初始版本：SQLite 单库、FTS5 + 向量 + MaxSim 重排、五档模式、遗忘曲线、压缩联动
