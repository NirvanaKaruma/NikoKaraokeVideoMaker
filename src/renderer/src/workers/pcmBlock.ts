export interface PcmBlock {
  channels: Float32Array<ArrayBuffer>[]
  mono: Float32Array<ArrayBuffer>
}

/** 保持原来的逐通道累加及 Float32 舍入顺序，避免频谱和节拍检测发生变化。 */
export function splitPcmBlock(bytes: ArrayBuffer, channelCount: number): PcmBlock {
  const samples = new Float32Array(bytes)
  const length = samples.length / channelCount
  if (!Number.isSafeInteger(length) || length <= 0) throw new Error('invalid-pcm')
  const channels: Float32Array<ArrayBuffer>[] = []
  const mono = new Float32Array(length)
  for (let c = 0; c < channelCount; c++) {
    const channel = new Float32Array(length)
    for (let i = 0; i < length; i++) {
      const v = samples[i * channelCount + c]
      channel[i] = v
      mono[i] += v / channelCount
    }
    channels.push(channel)
  }
  return { channels, mono }
}
