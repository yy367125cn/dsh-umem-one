# Changelog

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
