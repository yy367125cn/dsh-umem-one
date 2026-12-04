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
| 关键词集（人工标注 25 条） | **92%**（23/25） | 词面重合，偏虚高；剩余 2 条是 2 字词瓶颈 |
| 自然 query 集（真实问法 25 条） | 40–52% | 中等 |
| **真实问法（盲标 8 条）** | **38%**（3/8） | **真实水平**，样本小波动大 |

与社区（LoCoMo F1 34-53%）接近；成本 0（本地模型）。改进方向：embedding 语义泛化（训练方）/ 难负例微调。

## 失败降级

- 模型文件缺失 → 退回纯词面（FTS+LIKE），不崩；
- SQLite 不可用 → 插件跳过，不影响对话；
- 分类器异常 → 写入不拒绝，只作参考。

## 兼容性

- 与 dsh-context（观测）**兼容**（只读）；
- 与 live-compact（压缩）**可能竞争**——只用一个压缩后端；
- 与 billion-context / mnemom 未测（建议二选一）。

## 模型（四个，全部自研）

插件里的四个模型不是调用的通用预训练模型，而是**字符级卷积网络（TextCNN 结构）+ 纯 JS 推理**，权重大小合计约 1.05M 参数，落地 4.06MB。没有 PyTorch/ONNX 运行时依赖，推理就是几十行矩阵运算。

| 模型 | 用途 | 架构 | 参数量 | 体积 |
|---|---|---|---|---|
| **embed** | 语义召回（128 维） | emb[2002,128] → conv3 → conv5 → fc | 420K | 1.62MB |
| **maxsim** | token 级重排 | 同上 + proj，late-interaction | 404K | 1.56MB |
| **quality** | 写入质量门控 | emb[487,64] → conv3 → conv5 → fc1/fc2 | 81K | 0.31MB |
| **word** | 词/非词判定（辅助分词） | emb[4086,32] → conv → fc | 143K | 0.57MB |

### 训练方式

都是**监督训练**，不是无监督预训练：

- **embed**：自建 2545 对（记忆库抽样 + 改写扩写）→ InfoNCE 对比学习 → 再用难负例微调。关键是难负例的构造纪律：任何 query 的正例都不能出现在别的 query 的负例集里，否则模型会把正确答案学成噪声。
- **maxsim**：同上架构，输出改为 token 级序列，重排时算 late-interaction 相似度。预训练语料用过 CMRC 2018（公开中文阅读理解集，学术用途），**发布方不主张该数据集的任何权利**。
- **quality**：88 条人工标注（重要/不重要）+ 扩写，二分类。诚实说，它在"元信息 vs 用户偏好"这类语义区分上能力有限（字符级 CNN 看的是 n-gram，不是语义），所以插件里叠加了规则兜底。
- **word**：4086 字符表 + 8 字窗口判定，用来在中文没有空格的情况下切候选词。

### 为什么不用通用模型

实测过：直接上 **bge-small-zh（22.9MB，BERT 级）**，真实问法 hit@3 只有 **50%**；我们自研的 fixed 版（1.62MB）是 **88%**。原因是任务特化——通用模型理解的是"语义相似"，而记忆检索要的是"这条记忆能不能回答这个问题"，两者不是一回事。体积还小一个数量级。

代价也要说清楚：自研模型泛化弱，换个记忆库可能掉点，所以插件设计了"模型缺失自动退回纯词面检索"的降级路径。

### 推理性能

| 模型 | 单次推理 |
|---|---|
| embed | ~8ms |
| maxsim | ~18ms |
| quality | ~1.5ms |
| word | <1ms |

（纯 JS，M 盘上的实测值，CPU 单线程）

## 体积

| 组件 | 体积 |
|---|---|
| 代码 | ~60KB |
| 四个模型（embed 1.62 + maxsim 1.56 + quality 0.31 + word 0.57） | 4.06MB |
| 字符表 / 词典 | 0.5MB |
| **合计** | **≈ 4.6MB** |

## 许可

- **代码**：MIT（lib/、test/、selflearn/）
- **文档与数据**：CC BY 4.0（README、models/、评测数据）

引用：yy367125cn (2026). dsh-umem-one.

---

Listed on [DSH Plugin Hub](https://dsh-plugin.org/) — a community-maintained DeepSeek Harness (DSH) plugin marketplace.
