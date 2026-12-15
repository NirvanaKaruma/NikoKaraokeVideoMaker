import { splitPcmBlock } from './pcmBlock'

self.onmessage = (event: MessageEvent<{ bytes: ArrayBuffer; channels: number }>): void => {
  const block = splitPcmBlock(event.data.bytes, event.data.channels)
  const transfers = block.channels.map((channel) => channel.buffer)
  transfers.push(block.mono.buffer)
  ;(self as unknown as Worker).postMessage(block, transfers)
}
