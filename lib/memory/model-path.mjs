// model-path.mjs —— 模型目录解析（2026-12-10 初版 / 2026-12-14 P0 补丁）
// 问题：profile 里 HERE=profiles/web/memory，包内 HERE=node_modules/dsh-umem-one/lib/memory
// 相对路径 ../../../memory/model-x 只在 profile 对，包内会指到 node_modules/memory（错）
// 方案：
//   1) $DSH_HOME/memory/<name> 已有 → 直接用
//   2) 发布包 models/<sub> 有 → 幂等拷到 $DSH_HOME/memory/<name> 再返回（首次启动铺模型）
//   3) 拷贝失败（只读安装目录/无权限）→ 退回包内路径，功能不受影响
//   4) profile 布局兼容路径兜底
//   5) 必需模型缺失 → fail-loud（不再静默返回错误路径导致 import 阶段 ENOENT）
import fs from 'node:fs'
import path from 'node:path'

// 运行时目录名 → 发布包 models/ 子目录（只有这四组在包里）
const PKG_MODEL = {
  'model': 'embed',
  'model-maxsim': 'maxsim',
  'model-quality': 'quality',
  'model-word': 'word',
  'model-xling': 'xling', // 2026-12-14：仓库补齐的英文/跨语言模型
}

/** 解析模型目录
 * @param {string} here - 当前文件所在目录
 * @param {string} name - 模型目录名（如 model-quality）
 */
export function resolveModelDir(here, name) {
  const pkgRoot = path.resolve(here, '..', '..')  // lib/memory -> 包根
  const home = process.env.DSH_HOME || ''
  const sub = PKG_MODEL[name] || null
  const homeCand = home ? path.join(home, 'memory', name) : ''
  const pkgCand = sub ? path.join(pkgRoot, 'models', sub) : ''

  // 1) 运行时目录已经就绪
  if (homeCand) {
    try { if (fs.existsSync(homeCand)) return homeCand } catch { /* ignore */ }
  }

  // 2) 包内模型 → 幂等拷到运行时目录（首次启动铺模型）
  if (pkgCand) {
    try {
      if (fs.existsSync(pkgCand)) {
        if (homeCand) {
          try {
            fs.mkdirSync(path.dirname(homeCand), { recursive: true })
            if (!fs.existsSync(homeCand)) fs.cpSync(pkgCand, homeCand, { recursive: true, force: false })
            return homeCand
          } catch { /* 只读安装目录或无权限：退回包内 */ }
        }
        return pkgCand
      }
    } catch { /* ignore */ }
  }

  // 3) profile 布局兼容
  const profileCand = path.resolve(here, '..', '..', '..', 'memory', name)
  try { if (fs.existsSync(profileCand)) return profileCand } catch { /* ignore */ }

  // 4) 必需模型缺失 → fail-loud
  if (sub) {
    const looked = [homeCand, pkgCand, profileCand].filter(Boolean).join(', ')
    throw new Error('[memory] model dir not found: ' + name + ' (looked in ' + looked + ')')
  }
  // 5) 可选模型（xling / rel / moe 等不在包内）保持宽松，由调用方 fail-open
  return profileCand
}
