// xling-worker.mjs —— xling 跨语言向量后台回填 worker（独立线程，不阻塞主线程）
import { parentPort } from 'node:worker_threads'
import { embedX } from './embed-xling.mjs'

parentPort.on('message', (m) => {
  try {
    const v = embedX(String(m.text || ''), 160)
    parentPort.postMessage({ id: m.id, vec: Array.from(v) })
  } catch (e) {
    parentPort.postMessage({ id: m.id, error: String(e && e.message || e) })
  }
})
