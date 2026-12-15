import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { rename, unlink, writeFile } from 'node:fs/promises'

// 只允许释放本进程刚刚落盘、尚未清理的中间视频，不能按调用方传入的任意路径删除。
const files = new Set<string>()

export function trackTempVideo(path: string): string {
  files.add(path)
  return path
}

export async function releaseTempVideo(path: string): Promise<void> {
  if (!files.delete(path)) return
  await removeTempVideo(path)
}

async function removeTempVideo(path: string): Promise<void> {
  await unlink(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') console.warn('[export] 临时视频清理失败', error)
  })
}

/** 混流成功后再在同一目录提交成片。失败、取消均不得破坏已有的同名文件。 */
export async function withVideoOutput(
  output: string,
  signal: AbortSignal,
  run: (pending: string) => Promise<{ ok: boolean; error?: string }>
): Promise<{ ok: boolean; error?: string }> {
  signal.throwIfAborted()
  const pending = join(dirname(output), '.niko-' + randomUUID() + '.mp4')
  await writeFile(pending, '', { flag: 'wx' })
  let committed = false
  try {
    signal.throwIfAborted()
    const result = await run(pending)
    signal.throwIfAborted()
    if (result.ok) {
      await rename(pending, output)
      committed = true
    }
    return result
  } finally {
    if (!committed) await removeTempVideo(pending)
  }
}
