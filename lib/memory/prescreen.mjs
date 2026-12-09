// prescreen.mjs —— 规则预筛（阶段 2，零成本）
// 分三档：0=候选 1=判删 2=未判删入池
// 核心判据（v3）：有没有真人用户消息——用户的话才是记忆，助手的话可重新生成

const SIGNALS = /要不|先不|还是|算了|改成|换个|停下来|暂停|不用|别|不要|就这样|同意|反对|试试/
const INJECT = /<system-reminder>|Current runtime context|时钟快照|The approval policy changed|A skill is a reusable|available_skills/

export function classify(chunk) {
  const userText = String(chunk.user_text ?? '')
  const rawText = String(chunk.raw_text ?? chunk.raw_tail ?? '')
  const userRatio = Number(chunk.user_ratio ?? 0)
  const chars = Number(chunk.chars ?? 0)

  // 1) 无真人用户消息 → 判删（助手的内容模型能重新生成）
  if (userRatio === 0) return { tier: 1, reason: '无真人消息' }

  // 1.5) 【C 方案补强】极短短句 / 训练日志 / 工具输出
  const short = userText.trim()
  if (short.length > 0 && short.length < 6) {
    // 疑问句 → 候选（在索取信息）
    if (/[？?]|吗[。！!]?$|什么|怎么|哪/.test(short)) return { tier: 0, reason: '短疑问' }
    // 态度/决定词 → 候选
    if (/(我觉得|可以|要不|同意|不行|试试|好|行|对)/.test(short)) return { tier: 0, reason: '短态度' }
    // 纯确认/符号 → 判删
    return { tier: 1, reason: '短无信息' }
  }
  // 训练日志混对话（对话占比 < 30%）→ 判删
  const LOG = /ep\d+ step \d+\/\d+|loss [\d.]+|lr [\d.e-]+|it\/s|step\/s|Loading checkpoint|shards: \d+%|█+/
  if (rawText && LOG.test(rawText) && userText.length / Math.max(rawText.length, 1) < 0.3) {
    return { tier: 1, reason: '训练日志夹杂' }
  }
  // 工具输出开头 → 判删
  if (/^(curl -s|@?jupyter|aistudio@|Loading checkpoint|\$\s)/.test(short)) {
    return { tier: 1, reason: '工具输出' }
  }

  // 2) 用户文本全是注入 → 判删
  const hadInject = INJECT.test(userText)
  const cleanUser = userText.replace(new RegExp(INJECT.source, 'g'), '').trim()
  // 只有「确实含注入特征」且清理后所剩无几 → 判删（纯短句不算注入）
  if (hadInject && cleanUser.length < 10) return { tier: 1, reason: '全为注入' }
  // 清理后为空（全是注入）→ 判删
  if (cleanUser.length === 0) return { tier: 1, reason: '全为注入' }
  // 以系统标签开头的整段 → 判删（system-reminder / context 块）
  if (/^\s*<(system-reminder|context|system|available_skills|memory|env)/i.test(userText.trim())) {
    return { tier: 1, reason: '系统注入块' }
  }

  // 3) 任务指令（用户粘贴给助手的 prompt）→ 入池，不算对话记忆
  const TASK = /##\s|任务[::]|你是[^。]{2,20}(审校|助手|专家|评审)|读取|生成\s*\d+\s*条|要求[::]/
  if (TASK.test(cleanUser) || cleanUser.length > 400) {
    return { tier: 2, reason: '任务指令' }
  }

  // 4) 候选：用户占比 >= 0.1 或 有决策信号
  const hasSignal = SIGNALS.test(cleanUser)
  if (userRatio >= 0.1 || hasSignal) {
    return { tier: 0, reason: hasSignal ? '决策信号' : '真用户消息' }
  }

  // 5) 其余入池
  return { tier: 2, reason: '未判删' }
}

export function prescreenFile(file, fs) {
  const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
  const out = []
  const stats = { total: 0, cand: 0, del: 0, pool: 0 }
  for (const line of rows) {
    let c; try { c = JSON.parse(line) } catch { continue }
    const r = classify(c)
    c.tier = r.tier; c.tier_reason = r.reason
    out.push(JSON.stringify(c))
    stats.total++
    if (r.tier === 0) stats.cand++; else if (r.tier === 1) stats.del++; else stats.pool++
  }
  fs.writeFileSync(file, out.join('\n'), 'utf8')
  return stats
}