# dsh-umem-one

DSH 上下文-记忆一体化插件：本地 SQLite 单文件 + 自研轻量模型（纯 JS，无第三方运行时依赖）。
支持在线沉淀、离线切块、五档召回、压缩联动、话题状态、锚点系统。

- 仓库：https://github.com/yy367125cn/dsh-umem-one
- 当前版本：**0.4.0**（V4.0 本地版）

## 安装

```bash
dsh plugin --profile web add dsh-umem-one
```

> 首次启动会把包内 `models/` 幂等拷到 `$DSH_HOME/memory/`；必需模型缺失时 fail-loud。

## 配置

档位存在 `$DSH_HOME/memory/settings.json`（`/memory` 命令或 UI 面板修改，即时生效）：

```json
{ "mode": "high", "sessions": {}, "store": "default" }
```

- `mode`: off / low / high / max / ultra（默认 high）
- `sessions`: 按会话单独覆盖档位
- `store`: 当前记忆库（多库切换）

## 五档模式

| 档 | 召回条数 | 相关性阈值 | 蒸馏间隔 |
|---|---|---|---|
| off | 0 | 1 | 不蒸馏 |
| low | 2 | 0.6 | 6 轮 |
| high | 4 | 0.4 | 3 轮 |
| max | 6 | 0.2 | 2 轮 |
| **ultra** | **8** | **0（不砍）** | **1 轮（每轮）** |

## 两条链

**左链（在线沉淀）**：每轮对话 → 两层沉淀（判删 → 精洗：情感/原话/决策/事实/任务）→ 记忆

**右链（离线切块）**：账本 → 切块 → 分档 → 备洗池 → 精选池 → 二次备选 → 记忆

## 五条检索通道

| 通道 | 触发 |
|---|---|
| 事实（KV） | query 含数值词 |
| 偏好（常驻） | 每轮 |
| 决策 | topic 匹配 |
| 记忆（语义 + 词面，RRF 融合） | 每轮 |
| 原话（chunks） | 兜底 |

> 检索时**排除自匹配**：query 与记忆标题相同（或前 8 字相同且长度 ≤2.5 倍）→ 不返回它自己。
> 多路召回用 **RRF** 融合（`base × (1 + 0.10 × rf)`）。

## 压缩三级联动

压缩阈值动态算（`compactLimitOf`）：`min(W×0.8, W − maxTokens − 65536)`
（例：W=1,048,576 / maxTokens=256,000 / headroom=65,536 → **727,040**）。

- **压缩前**：60% / 80% 预警；把当前窗口消息 flush 成 chunks（账本）
- **压缩中**：记录 `shadowedRange` 区间
- **压缩后**：REINJECT（原话 4 条 + episode + 话题状态 + 文件锚点）+ 自动跑当前会话右链（切块→入库→记忆）+ 写「工作集文件」pointer

## 工具（模型可用）

| 工具 | 作用 |
|---|---|
| `memory_write` | 写记忆（session/global；kind = memory/decision/task/summary/pointer/profile/rule） |
| `memory_search` | 检索（相似度 × 重要度 × 遗忘衰减；`include_kb` 可并入经验知识库） |
| `memory_timeline` | 按时间列记忆 |
| `memory_forget` | 软删除（status=superseded，可追溯） |
| `topic_update` | 更新话题状态（topic / phase / todo / decision） |

## 命令

```
/memory status                  # 状态
/memory off|low|high|max|ultra  # 切档（可加 global|session）
/memory write <text>            # 手写记忆
/memory forget <id>             # 软删除
/memory ingest                  # 跑当前会话右链
/memory ingest all              # 跑全量右链
/memory export                  # 导出
/memory correct|purge|store|snapshot|curve   # 纠错 / 清理 / 换库 / 快照 / 遗忘曲线
```

## 模型（自研轻量模型，非通用大模型）

| 模型 | 体积 | 维度 | 用途 |
|---|---|---|---|
| embed（字符级 CNN） | 1.66 MB | 128 | 中文语义召回 |
| maxsim（token 级 late-interaction） | 1.59 MB | 128 | 重排（maxlen 128；LME s_cleaned 66.7%→79.2%） |
| quality（字符 CNN） | 0.32 MB | 64 | 写入门控 |
| word（字符 CNN） | 0.59 MB | 32 | 分词碎片过滤 |
| xling（跨语言） | 5.59 MB | 256 | 英文 / 跨语言查询 |

- 全部为**自研自训**的轻量模型（不是第三方通用 embedding），纯 JS 推理，无 onnxruntime / torch 依赖。
- 训练数据：本机记忆库 query-记忆对（正样本）+ 难负例挖掘 + 公开中文语料（CMRC 等）。
- 合计约 **9.5 MB**（`models/`）；npm tarball 约 9 MB。
- 历史评测口径（两套都看）：关键词化 25 条 84–92%；自然问法 25 条 24–32%。

## 附带 UI

- `lib/memory-panel/panel.js` — 顶栏按钮 + 记忆面板（随插件分发）
- `sidebar/` — 侧边栏 UI（`@local/dsh-memory-panel` 独立本地插件，未随 npm 包发布）

## 数据位置

`$DSH_HOME/memory/`：
- `memory.db` — 记忆库（memories / facts / decisions / candidates / entities / recall_log / recall_metrics …）
- `chunks.db` — 原话账本切块（chunks + chunks_fts + 向量）
- `settings.json` — 档位 / 当前库
- `chunks/flush-<sid>.jsonl` — 压缩前 flush 的账本
- `stores/<name>/` — 多库

## 已知限制

- 自然问法召回偏低（历史评测 24–32%）；语义搜索对口语化 query 弱
- 依赖宿主提供 `@deepseek-ai/dsh-tools`（peerDependencies，optional）
- 自学习（selflearn）已停用（0.3.x）

## License

MIT
