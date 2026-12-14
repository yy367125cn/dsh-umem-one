// model-path.mjs —— 模型目录解析（2026-12-10）
// 问题：profile 里 HERE=profiles/web/memory，包内 HERE=node_modules/dsh-umem-one/lib/memory
// 相对路径 '..\..\..\memory\model-x' 只在 profile 对，包内会指向错的地方
// 方案：DSH_HOME/memory 优先，其次相对路径（profile）
import fs from 'node:fs'
import path from 'node:path'

/** 解析模型目录
 * @param {string} here - 当前文件所在目录
 * @param {string} name - 模型目录名（如 model-quality）
 */
export function resolveModelDir(here, name) {
  const cands = []
  try {
    const home = process.env.DSH_HOME || path.resolve(here, '..', '..', '..', '..')
    cands.push(path.join(home, 'memory', name))
  } catch { /* ignore */ }
  cands.push(path.resolve(here, '..', '..', '..', 'memory', name))
  // 2026-12-14：npm 包内 models/ 目录映射（models/embed 代替 model）
  try {
    const MAP = { model: 'embed', 'model-maxsim': 'maxsim', 'model-quality': 'quality', 'model-word': 'word', 'model-xling': 'xling' }
    const mapped = MAP[name]
    if (mapped) cands.push(path.resolve(here, '..', '..', 'models', mapped))
  } catch { /* ignore */ }
  for (const c of cands) {
    try { if (fs.existsSync(c)) return c } catch { /* ignore */ }
  }
  return cands[cands.length - 1]
}