import type { AudioInput } from '@shared/ffmpeg'
import { MAX_DECODE_STREAM_BYTES } from '@shared/audioGuard'
import type { PcmBlock } from '../workers/pcmBlock'

export interface PcmAudio {
  buffer: AudioBuffer
  mono: Float32Array
}

const CHUNK_BYTES = 4 * 1024 * 1024

/** 每次只发送一块，收到拆好的声道并写入最终缓冲后再读下一块。 */
function splitBlock(
  worker: Worker,
  bytes: ArrayBuffer,
  channels: number,
  signal: AbortSignal
): Promise<PcmBlock> {
  return new Promise<PcmBlock>((resolve, reject) => {
    const cancel = (): void => reject(new Error('cancelled'))
    signal.addEventListener('abort', cancel, { once: true })
    const cleanup = (): void => {
      signal.removeEventListener('abort', cancel)
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
    }
    worker.onmessage = (event: MessageEvent<PcmBlock>): void => {
      cleanup()
      resolve(event.data)
    }
    worker.onerror = worker.onmessageerror = (): void => {
      cleanup()
      reject(new Error('pcm-worker-failed'))
    }
    try {
      worker.postMessage({ bytes, channels }, [bytes])
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
}

/** Worker 只处理当前的交错 f32 块。AudioBuffer 仅在主线程可用。 */
export async function decodePcmStream(
  input: AudioInput,
  ctx: AudioContext,
  signal: AbortSignal
): Promise<PcmAudio> {
  const api = window.api.project
  signal.throwIfAborted()
  const start = await api.audioDecodeStart(input)
  if (!start.ok || !start.token) throw new Error(start.error ?? 'start-failed')
  const { token, byteLength = 0, channels = 2, sampleRate = 44100 } = start
  let worker: Worker | undefined
  try {
    signal.throwIfAborted()
    if (byteLength > MAX_DECODE_STREAM_BYTES) throw new Error('too-long')
    const stride = channels * Float32Array.BYTES_PER_ELEMENT
    const length = byteLength / stride
    if (
      !Number.isSafeInteger(length) ||
      length <= 0 ||
      !Number.isInteger(channels) ||
      channels < 1 ||
      channels > 32
    )
      throw new Error('invalid-pcm')
    const buffer = ctx.createBuffer(channels, length, sampleRate)
    const mono = new Float32Array(length)
    const limit = CHUNK_BYTES - (CHUNK_BYTES % stride)
    for (let offset = 0; offset < byteLength;) {
      const size = Math.min(limit, byteLength - offset)
      const r = await api.audioDecodeRead(token, offset, size)
      signal.throwIfAborted()
      if (!r.ok || !r.bytes || r.bytes.byteLength !== size)
        throw new Error(r.error ?? 'incomplete-pcm')
      worker ??= new Worker(new URL('../workers/audioDecode.worker.ts', import.meta.url), {
        type: 'module'
      })
      const block = await splitBlock(worker, r.bytes, channels, signal)
      signal.throwIfAborted()
      const frame = offset / stride
      for (let c = 0; c < channels; c++) buffer.copyToChannel(block.channels[c], c, frame)
      mono.set(block.mono, frame)
      offset += size
    }
    return { buffer, mono }
  } finally {
    worker?.terminate()
    // 即使取消早于 start 返回，拿到 token 后也必须清理临时文件。
    await api.audioDecodeDispose(token).catch(() => undefined)
  }
}
