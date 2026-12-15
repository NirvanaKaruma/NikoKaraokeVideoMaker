import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { withAudioFile } from './audioInput'
import { releaseTempVideo, trackTempVideo, withVideoOutput } from './tempVideo'

let dir: string
const audio = { name: '同名歌曲.flac', bytes: new Uint8Array([1, 2, 3, 4]).buffer }
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'niko-io-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

it('路径输入始终保留，包括与应用临时文件同目录同前缀的原件', async () => {
  const original = join(dir, 'niko-input-原件.flac')
  await writeFile(original, 'keep')
  await expect(
    withAudioFile(original, dir, async (f) => {
      expect(f).toBe(original)
      throw new Error('decode')
    })
  ).rejects.toThrow('decode')
  await releaseTempVideo(original)
  expect(await readFile(original, 'utf8')).toBe('keep')
})

it('内存输入仅保留扩展名，并在 FFmpeg 读完之后释放', async () => {
  const result = await withAudioFile({ ...audio, name: '../同名歌曲.flac' }, dir, async (f) => {
    expect(dirname(f)).toBe(dir)
    expect(basename(f)).toMatch(/^niko-input-.*\.flac$/)
    return [...(await readFile(f))]
  })
  expect(result).toEqual([1, 2, 3, 4])
  expect(await readdir(dir)).toEqual([])
})

it('同名任务并发，取消一个不会删除另一份输入', async () => {
  await withAudioFile(audio, dir, async (first) => {
    const abort = new AbortController()
    await expect(
      withAudioFile(audio, dir, async (second) => {
        expect(first).not.toBe(second)
        expect((await readdir(dir)).length).toBe(2)
        abort.abort()
        abort.signal.throwIfAborted()
      })
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(await readdir(dir)).toEqual([basename(first)])
  })
  expect(await readdir(dir)).toEqual([])
})

it('启动异常和非零退出均释放输入', async () => {
  await expect(
    withAudioFile(audio, dir, async () => {
      throw new Error('spawn')
    })
  ).rejects.toThrow('spawn')
  await withAudioFile(audio, dir, async () => ({ ok: false }))
  expect(await readdir(dir)).toEqual([])
})

it('在合并前取消和合并结束重复清理时，只释放已登记的临时视频一次', async () => {
  const target = join(dir, 'video.part')
  await writeFile(target, 'task')
  await releaseTempVideo(trackTempVideo(target))
  expect(await readdir(dir)).toEqual([])
  await writeFile(target, 'other')
  await releaseTempVideo(target)
  expect(await readFile(target, 'utf8')).toBe('other')
})

it.each(['cancel', 'error', 'throw', 'done'])(
  '混流结果 %s 只允许成功时替换已有成片',
  async (mode) => {
    const path = join(dir, '已有作品.mp4')
    await writeFile(path, 'original')
    const abort = new AbortController()
    const task = withVideoOutput(path, abort.signal, async (pending) => {
      expect(dirname(pending)).toBe(dir)
      expect(pending).not.toBe(path)
      await writeFile(pending, 'new')
      if (mode === 'cancel') abort.abort()
      if (mode === 'throw') throw new Error('ffmpeg')
      return { ok: mode !== 'error' }
    })
    if (mode === 'cancel' || mode === 'throw') await expect(task).rejects.toThrow()
    else await expect(task).resolves.toEqual({ ok: mode === 'done' })
    expect(await readFile(path, 'utf8')).toBe(mode === 'done' ? 'new' : 'original')
    expect(await readdir(dir)).toEqual(['已有作品.mp4'])
  }
)
