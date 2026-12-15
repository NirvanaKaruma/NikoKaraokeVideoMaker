import { afterEach, expect, it, vi } from 'vitest'
import { MAX_DECODE_STREAM_BYTES } from '@shared/audioGuard'
import { decodePcmStream } from './decodePcmStream'
import { splitPcmBlock } from '../workers/pcmBlock'

afterEach(() => vi.unstubAllGlobals())
function setup(byteLength: number): {
  ctx: AudioContext
  output: Float32Array[]
  api: { audioDecodeRead: ReturnType<typeof vi.fn>; audioDecodeDispose: ReturnType<typeof vi.fn> }
  abort: AbortController
} {
  const api = {
    audioDecodeStart: vi.fn(async () => ({
      ok: true,
      token: 't',
      channels: 2,
      byteLength,
      sampleRate: 44100
    })),
    audioDecodeRead: vi.fn(),
    audioDecodeDispose: vi.fn(async () => undefined)
  }
  vi.stubGlobal('window', { api: { project: api } })
  vi.stubGlobal(
    'Worker',
    class {
      onmessage?: (event: unknown) => void
      terminate = vi.fn()
      postMessage({ bytes, channels }: { bytes: ArrayBuffer; channels: number }): void {
        queueMicrotask(() => this.onmessage?.({ data: splitPcmBlock(bytes, channels) }))
      }
    }
  )
  const output: Float32Array[] = []
  const ctx = {
    createBuffer: (count: number, length: number) => {
      for (let i = 0; i < count; i++) output.push(new Float32Array(length))
      return {
        copyToChannel: (data: Float32Array, c: number, start: number) => output[c].set(data, start)
      }
    }
  } as unknown as AudioContext
  return { api, ctx, output, abort: new AbortController() }
}

it('跨 4 MiB 边界拆声道，尾块写入正确位置，保持 Float32 混音', async () => {
  const n = 4 * 1024 * 1024
  const { ctx, output, api, abort } = setup(n + 8)
  const part = new Float32Array(n / 4)
  part.set([1, -0.5], part.length - 2)
  api.audioDecodeRead
    .mockResolvedValueOnce({ ok: true, bytes: part.buffer })
    .mockResolvedValueOnce({ ok: true, bytes: new Float32Array([0.25, -1]).buffer })
  const result = await decodePcmStream('in', ctx, abort.signal)
  expect(api.audioDecodeRead.mock.calls).toEqual([
    ['t', 0, n],
    ['t', n, 8]
  ])
  expect([...output[0].slice(-2)]).toEqual([1, 0.25])
  expect([...output[1].slice(-2)]).toEqual([-0.5, -1])
  expect([...result.mono.slice(-2)]).toEqual([0.25, -0.375])
  expect(api.audioDecodeDispose).toHaveBeenCalledWith('t')
})
it('超长音频在分配播放缓冲和拉取数据之前拒绝', async () => {
  const { api, ctx, output, abort } = setup(MAX_DECODE_STREAM_BYTES + 8)
  await expect(decodePcmStream('in', ctx, abort.signal)).rejects.toThrow('too-long')
  expect(api.audioDecodeRead).not.toHaveBeenCalled()
  expect(output).toHaveLength(0)
  expect(api.audioDecodeDispose).toHaveBeenCalledOnce()
})
it('取消早于启动消息也释放迟到的会话', async () => {
  const { api, ctx, abort } = setup(8)
  const task = decodePcmStream('in', ctx, abort.signal)
  abort.abort()
  await expect(task).rejects.toThrow()
  expect(api.audioDecodeRead).not.toHaveBeenCalled()
  expect(api.audioDecodeDispose).toHaveBeenCalledWith('t')
})
it('文件截断时不返回残缺声道', async () => {
  const { api, ctx, abort } = setup(16)
  api.audioDecodeRead.mockResolvedValue({ ok: true, bytes: new ArrayBuffer(8) })
  await expect(decodePcmStream('in', ctx, abort.signal)).rejects.toThrow('incomplete-pcm')
  expect(api.audioDecodeDispose).toHaveBeenCalledOnce()
})
