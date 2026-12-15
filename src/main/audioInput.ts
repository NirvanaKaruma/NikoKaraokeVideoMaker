import { randomUUID } from 'node:crypto'
import { mkdir, open, unlink } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { AudioInput } from '../shared/ffmpeg'

/**
 * 只有本次独占创建的输入归本任务清理。磁盘路径一律借用，即使位于临时目录。
 * 先关闭写句柄再交给 FFmpeg，等待子进程退出后再释放文件（Windows）。
 */
export async function withAudioFile<T>(
  input: AudioInput,
  dir: string,
  run: (path: string) => Promise<T>
): Promise<T> {
  if (typeof input === 'string') return run(input)

  const ext = extname(input.name)
  const file = join(
    dir,
    'niko-input-' + randomUUID() + (/^\.[a-z0-9]{1,10}$/i.test(ext) ? ext : '.bin')
  )
  await mkdir(dir, { recursive: true })
  const handle = await open(file, 'wx')
  try {
    try {
      await handle.writeFile(new Uint8Array(input.bytes))
    } finally {
      await handle.close()
    }
    return await run(file)
  } finally {
    await unlink(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') console.warn('[audio] 临时音频清理失败', error)
    })
  }
}
