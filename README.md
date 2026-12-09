# dsh-umem-one

DSH 记忆系统插件：本地 SQLite + 自研轻量模型（约 2.9MB，零依赖纯 JS），支持在线沉淀、离线切块、五档模式、压缩联动、话题状态、锚点系统。

## 安装

```bash
dsh plugin --profile web add dsh-umem-one
```

## 配置

```yaml
# cordis.patch.yml
dsh-umem-one:
  mode: ultra         # off / low / high / max / ultra（默认 high）
  stores: default     # 库名（可多库）
```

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
| 记忆 | 每轮（语义 + 词面） |
| 原话（chunks） | 兜底 |

## 能力

- **压缩三级联动**：压缩前 flush → 压缩后重注入（原话 + 话题 + episode）
- **话题状态机**：topic / phase / todo / decisions（`topic_update` 工具）
- **锚点系统**：自动记录文件操作路径（防「按名字猜文件」）
- **episode（工作履历）**：从流水/话题状态生成，`source=worklog` 时常驻
- **跨工作区概况**：只在问「工作区/全局」时注入
- **盲盒注入**：每 N 轮随机闪回 1 条 profile/情感记忆
- **熟悉度加权**：被想起过的记忆更容易被再想起
- **监测**：`recall_metrics` 表（条数/长度/延迟）

## 命令

```
/memory status          # 状态
/memory off|low|high|max|ultra   # 切档
/memory ingest          # 跑当前会话右链
/memory ingest all      # 跑全量右链
/memory write <text>    # 手写记忆
/memory export          # 导出
```

## 模型

| 模型 | 体积 | 用途 |
|---|---|---|
| embed（fixed-128） | 1.6MB | 中文语义 |
| embedX（xling-256） | 5.5MB | 英文 query |
| maxsim | 1.6MB | 重排 |
| word / quality / quality-gate | 0.3-0.6MB | 判别 |

## License

MIT