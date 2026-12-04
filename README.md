# dsh-umem-one

DSH 记忆系统插件：本地 SQLite + 自研轻量模型（约 2.9MB，零依赖纯 JS），支持窗口蒸馏、遗忘曲线、五档模式、压缩联动。

## 安装

```bash
dsh plugin --profile web add dsh-umem-one
```

## 配置

```yaml
# cordis.patch.yml
dsh-umem-one:
  mode: high          # off / low / high / max / ultra（默认 high）
  stores: default     # 库名（可多库）
```

## 五档模式

| 档 | 召回条数 | 蒸馏间隔 | 说明 |
|---|---|---|---|
| off | 0 | 不蒸馏 | 关闭 |
| low | 2 | 6 轮 | 省 token |
| **high** | **4** | **3 轮** | 默认 |
| max | 6 | 2 轮 | 更积极 |
| ultra | 8 | 1 轮（每轮） | 最激进 |

## 能力

- **写入**：模型自主 memory_write + 窗口蒸馏（质量门控 + 配额 30/天）+ 候选沉淀 + 压缩沉淀
- **分层**：session（对话内）/ global（跨会话）；写入默认 session，global 白名单（profile/rule/decision≥0.8）
- **对话检索**：未沉淀的对话账本可检索（MaxSim，只索引 user/assistant 自然语言，跳过 tool 结果）
- **检索**：FTS5 + LIKE(2字) + 分词向量 + MaxSim 重排（128 维，token 级）
- **遗忘**：strength = importance × 0.5^(days/半衰)，分级半衰（log 7 天 → profile 365 天）
- **压缩联动**：预警（60%/80%）+ 预沉淀 + 重注入 + 摘要 + 存档（可撤销）
- **面板**：侧边栏（曲线/统计/最近写入）+ 浮窗

## 自学习（战略功能）

### 机制

```
第 1 阶段：冷启动（现在）—— 用 CMRC 通用模型（88% 跨库）
第 2 阶段：在线学习（用户使用后）—— recall_log 真实 query → 训练对 → 微调 → A/B → 切换
```

### 触发

- recall_log 积累 ≥20 次真实召回 → 自动触发自学习周期；
- 每周日例行 dream 时检查；
- 也可手动：`node selflearn/run_cycle.mjs --force`

### 安全

| 机制 | 说明 |
|---|---|
| **原子安装** | tmp → 验证 → rename（中断不坏） |
| **A/B 门控** | 微调后自动评测，比基线高才切换 |
| **model-good 快照** | 切换前留好版本；崩溃重启自愈 |
| **可回滚** | model-v2-backup / model-good 多版本保留 |

### 目录

```
selflearn/
├── run_cycle.mjs          # 主循环（导出→微调→回填→A/B→切换/回滚）
├── export_pairs.mjs       # 导出训练对（recall_log → pairs.jsonl）
├── finetune.py            # 微调脚本（PyTorch CPU）
└── train_quality_local.py # 质量分类器微调
```

## 评测（诚实披露）

| 评测集 | hit@3 | 说明 |
|---|---|---|
| 关键词集（人工标注 25 条） | 84–100% | 词面重合，偏虚高 |
| 自然 query 集（真实问法 25 条） | 40–52% | 中等 |
| **真实问法（recall_log 15 条）** | **~40%** | **真实水平** |

与社区（LoCoMo F1 34-53%）接近；成本 0（本地模型）。改进方向：embedding 语义泛化（训练方）/ 难负例微调。

## 失败降级

- 模型文件缺失 → 退回纯词面（FTS+LIKE），不崩；
- SQLite 不可用 → 插件跳过，不影响对话；
- 分类器异常 → 写入不拒绝，只作参考。

## 兼容性

- 与 dsh-context（观测）**兼容**（只读）；
- 与 live-compact（压缩）**可能竞争**——只用一个压缩后端；
- 与 billion-context / mnemom 未测（建议二选一）。

## 体积

| 组件 | 体积 |
|---|---|
| 代码 | ~60KB |
| MaxSim 128 维 | 1.62MB |
| embedding | 0.9MB |
| 质量分类器 | 0.32MB |
| 词表 | 8KB |
| **合计** | **≈ 2.9MB** |

## 许可

- **代码**：MIT（lib/、test/、selflearn/）
- **文档与数据**：CC BY 4.0（README、models/、评测数据）

引用：yy367125cn (2026). dsh-umem-one.

---

Listed on [DSH Plugin Hub](https://dsh-plugin.org/) — a community-maintained DeepSeek Harness (DSH) plugin marketplace.
