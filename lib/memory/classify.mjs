// classify.mjs —— 记忆分类器 + 标题选择（流程图「记忆类」⑥：分类器 + 标题选择）
// 背景：原实现把规则散落在 sediment-online.layer2，标题固定取「第一行前 40 字」，
// 多段内容会被拼在一起。这里把规则收敛成统一分类器，并补上标题选择。
// 类型（对应图中的 4 类型 A/B/C/D）：
//   emotion 情感 / preference 偏好 / decision 决策 / fact 事实 / task 任务 / project 项目
// 注意：**没有兜底规则**。没命中就返回 null（原 layer2 也是这个语义），
//       否则每句话都会被写进记忆，会造成垃圾爆炸。

const RULES = [
  { type: 'emotion',    layer: 'profile', importance: 0.85, re: /(喜欢|讨厌|害怕|舍不得|孤独|陪伴|在乎|难过|开心|感动|想念|温暖|治愈|心疼|不安|委屈|幸福|担心|焦虑|紧张|放松|谢谢|感谢|对不起|抱歉)/ },
  { type: 'self',       layer: 'profile', importance: 0.75, re: /^(我觉得|我感觉|其实|说实话|我建议|我希望|我担心|我在想|我的目标|我更喜欢|我不太|我以为|我记得|我曾经)/ },
  { type: 'preference', layer: 'rules',   importance: 0.80, re: /(不要|别总是|偏好|习惯|规则|约定|以后都|记得要|我更喜欢|我不太|我希望)/ },
  { type: 'decision',   layer: 'project', importance: 0.80, re: /(决定|改成|换成|先不|还是|算了|就这样|同意|反对|采用|选型|方案是|改用)/ },
  { type: 'fact',       layer: 'fact',    importance: 0.70, re: /(阈值|参数|配置|版本|路径|目录|端口|大小|延迟|速度|命中率|准确率|多少|几维|维度|体积)/ },
  { type: 'task',       layer: 'task',    importance: 0.65, re: /(任务|目标|计划|待办|下一步|要做|需要做|先去|先做|待会儿|等会儿|稍后)/ },
  { type: 'project',    layer: 'project', importance: 0.60, re: /(项目|仓库|插件|模块|函数|文件|代码|实现|架构|重构)/ },
]

/** 分类一条文本。未命中返回 null（不兜底）。 */
export function classify(text) {
  const t = String(text || '').trim()
  if (!t) return null
  for (const r of RULES) {
    if (r.re.test(t)) return { type: r.type, layer: r.layer, importance: r.importance, reason: r.type }
  }
  return null
}

/** 标题选择：优先首个有意义的行，过长时取首个句子，最后硬截断。 */
export function pickTitle(text, maxLen = 40) {
  const t = String(text || '').trim()
  if (!t) return ''
  const lines = t.split(/\r?\n/).map((x) => x.replace(/^[#>*\-\s]+/, '').trim()).filter((x) => x.length >= 4)
  let line = lines[0] || t.replace(/\s+/g, ' ').trim()
  if (line.length > maxLen) {
    const sent = line.split(/[。！？!?;；]/).map((x) => x.trim()).find((x) => x.length >= 6)
    if (sent && sent.length <= maxLen) line = sent
  }
  return line.slice(0, maxLen)
}

/** 三档分流（给「待提取区」用）：
 *  - write  ：高分，直接写
 *  - pending：中分，进待提取区等二次确认
 *  - drop   ：低分或未命中，丢弃
 */
export function triage(text) {
  const t = String(text || '').trim()
  const c = classify(t)
  if (!c) return { drop: true, why: 'no-rule' }
  // 长度只做温和修正：短句（7-15 字）也应可写，不能被长度因子压死
  const lenFactor = Math.min(1, 0.5 + [...t].length / 60)
  const score = c.importance * (0.6 + 0.4 * lenFactor)
  if (score < 0.4) return { drop: true, why: 'low-score', ...c, score }
  if (score < 0.55) return { pending: true, ...c, score }
  return { write: true, ...c, score }
}
