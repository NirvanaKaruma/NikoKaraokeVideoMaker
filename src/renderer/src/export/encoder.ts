import { t } from '@shared/i18n'

const H264_CODECS = ['avc1.640033', 'avc1.640028', 'avc1.4d0028', 'avc1.42e01f', 'avc1.42001f']

/** 用户显式编码模式：auto（按检测）/ hw（强制硬件）/ sw（强制软件） */
export type EncodeModePref = 'auto' | 'hw' | 'sw'

const MODE_PREF_KEY = 'niko.encode.modePref'
const AUTO_CHOICE_KEY = 'niko.encode.autoChoice'

export function getEncodeModePref(): EncodeModePref {
  try {
    const v = localStorage.getItem(MODE_PREF_KEY)
    if (v === 'hw' || v === 'sw') return v
  } catch {
    /* 忽略 */
  }
  return 'auto'
}

const modeListeners = new Set<() => void>()
export function subscribeEncodeMode(listener: () => void): () => void {
  modeListeners.add(listener)
  return () => {
    modeListeners.delete(listener)
  }
}
export function setEncodeModePref(pref: EncodeModePref): void {
  try {
    localStorage.setItem(MODE_PREF_KEY, pref)
  } catch {
    /* 忽略 */
  }
  for (const listener of modeListeners) listener()
}

/** 探测顺序：auto → 按基准结论（默认硬件优先）；hw/sw → 强制对应模式优先 */
export function getModeOrder(): HardwareAcceleration[] {
  const pref = getEncodeModePref()
  if (pref === 'hw') return ['prefer-hardware', 'no-preference', 'prefer-software']
  if (pref === 'sw') return ['prefer-software', 'no-preference', 'prefer-hardware']
  try {
    if (localStorage.getItem(AUTO_CHOICE_KEY) === 'sw') {
      return ['prefer-software', 'no-preference', 'prefer-hardware']
    }
  } catch {
    /* 忽略 */
  }
  return ['prefer-hardware', 'no-preference', 'prefer-software']
}
export interface EncoderChoice {
  codec: string
  mode: HardwareAcceleration
}

/** 探测可用的 H.264 配置：按显式偏好或本机检测结论排序 */
export async function pickEncoderConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  modes: readonly HardwareAcceleration[] = getModeOrder()
): Promise<{ config: VideoEncoderConfig; choice: EncoderChoice } | null> {
  for (const mode of modes) {
    for (const codec of H264_CODECS) {
      const cfg: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate,
        framerate: fps,
        hardwareAcceleration: mode
      }
      try {
        const support = await VideoEncoder.isConfigSupported(cfg)
        if (support.supported) {
          return { config: cfg, choice: { codec, mode } }
        }
      } catch {
        /* 尝试下一个 */
      }
    }
  }
  return null
}

/** 生产编码和检测使用同一排队上限，失败或取消时唤醒等待中的调用者。 */
export function createEncoderQueue(output: VideoEncoderInit['output']): {
  encoder: VideoEncoder
  wait: (signal?: AbortSignal) => Promise<void>
  check: () => void
} {
  let failure: DOMException | undefined
  let wake: (() => void) | undefined
  const encoder = new VideoEncoder({
    output,
    error: (error) => {
      failure = error
      wake?.()
    }
  })
  const check = (): void => {
    if (failure) throw failure
  }
  const wait = async (signal?: AbortSignal): Promise<void> => {
    check()
    while (encoder.encodeQueueSize > 2) {
      signal?.throwIfAborted()
      await new Promise<void>((resolve) => {
        const resume = (): void => {
          encoder.removeEventListener('dequeue', resume)
          signal?.removeEventListener('abort', resume)
          wake = undefined
          resolve()
        }
        wake = resume
        encoder.addEventListener('dequeue', resume)
        signal?.addEventListener('abort', resume, { once: true })
      })
      check()
    }
  }
  return { encoder, wait, check }
}
/** 两个模式各自协商可用的 H.264 配置，不能套用另一模式选中的 profile。 */
async function encodeFramesTimed(
  width: number,
  height: number,
  mode: HardwareAcceleration
): Promise<number | null> {
  const picked = await pickEncoderConfig(width, height, 30, 10_000_000, [mode])
  if (!picked) return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  let encoder: VideoEncoder | undefined
  try {
    let produced = 0
    const queue = createEncoderQueue(() => {
      produced++
    })
    const enc = queue.encoder
    encoder = enc
    enc.configure(picked.config)
    const gradient = ctx.createLinearGradient(0, 0, width, height)
    gradient.addColorStop(0, '#336699')
    gradient.addColorStop(1, '#76457b')
    // 两种模式都预热后再计时。逐帧改变图像，避免纯色重复帧掩盖真实工作量。
    const run = async (first: number, count: number): Promise<void> => {
      for (let i = 0; i < count; i++) {
        if (enc.encodeQueueSize > 2) await queue.wait()
        queue.check()
        ctx.fillStyle = gradient
        ctx.fillRect(0, 0, width, height)
        ctx.fillStyle = '#fff'
        for (let j = 0; j < 64; j++) {
          const h = height * (0.15 + 0.1 * Math.sin(i * 0.32 + j * 0.2))
          ctx.fillRect((j * width) / 64, height - h, width / 90, h)
        }
        const frame = new VideoFrame(canvas, { timestamp: (first + i) * 33333, duration: 33333 })
        try {
          enc.encode(frame, { keyFrame: i === 0 })
        } finally {
          frame.close()
        }
      }
      await enc.flush()
    }
    await run(0, 3)
    produced = 0
    const start = performance.now()
    await run(3, 30)
    queue.check()
    return produced !== 30 ? null : (performance.now() - start) / 30
  } catch {
    return null
  } finally {
    if (encoder && encoder.state !== 'closed') encoder.close()
    canvas.width = 0
  }
}

export interface EncodeBenchmark {
  width: number
  height: number
  hardwareMsPerFrame: number | null
  softwareMsPerFrame: number | null
  verdict: string
}

/** 保留原有的硬件加速判据。两个模式都失败时保留上一次可用的结论。 */
export function automaticMode(
  hardware: number | null,
  software: number | null
): 'hw' | 'sw' | null {
  if (hardware == null) return software == null ? null : 'sw'
  return software == null || hardware <= software * 0.7 ? 'hw' : 'sw'
}

export async function benchmarkEncoder(width: number, height: number): Promise<EncodeBenchmark> {
  const hardware = await encodeFramesTimed(width, height, 'prefer-hardware')
  const software = await encodeFramesTimed(width, height, 'prefer-software')
  const mode = automaticMode(hardware, software)
  if (mode) {
    try {
      localStorage.setItem(AUTO_CHOICE_KEY, mode)
    } catch {
      /* 无持久化权限 */
    }
  }
  const verdict = !mode
    ? t('exporter.verdictFailed')
    : hardware == null
      ? t('exporter.verdictHwUnavailable')
      : software == null
        ? t('exporter.verdictSwUnavailable')
        : mode === 'hw'
          ? t('exporter.verdictHwFaster')
          : t('exporter.verdictSwFaster')
  return { width, height, hardwareMsPerFrame: hardware, softwareMsPerFrame: software, verdict }
}
