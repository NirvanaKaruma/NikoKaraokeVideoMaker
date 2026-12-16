import type Konva from 'konva'
import { PhaseTimer } from './phaseTimer'

export type ExportPass = 'static' | 'visualizer' | 'full' | 'scene' | 'finish'

// 自测之外不采集逐层耗时，避免长视频让计时数组常驻窗口。
const profileLayers =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('smokeExport')

/** 直接按舞台顺序画进编码画布，避免每帧多一次 4K 整图复制。 */
export function drawStageLayers(
  ctx: CanvasRenderingContext2D,
  layers: readonly Konva.Layer[],
  pass: ExportPass
): void {
  for (const layer of layers) {
    if (!layer.isVisible()) continue
    const name = layer.name()
    // 静态路径不含片头片尾动画，顶部 fx 层完全透明。
    if (pass === 'static' && (name === 'visualizer' || name === 'fx')) continue
    if (pass === 'visualizer' && name !== 'visualizer') continue
    if (pass === 'scene' && name === 'fx') continue
    if (pass === 'finish' && name !== 'fx') continue
    if (name === 'fx' && layer.getChildren().every((node) => node.opacity() === 0)) continue
    const start = profileLayers ? performance.now() : 0
    layer.drawScene()
    const native = layer.getNativeCanvasElement()
    const ratio = layer.getCanvas().getPixelRatio() || 1
    ctx.drawImage(native, layer.x(), layer.y(), native.width / ratio, native.height / ratio)
    if (profileLayers) {
      const win = window as unknown as { __nikoLayerMs?: Record<string, PhaseTimer> }
      const samples = (win.__nikoLayerMs ??= {})
      ;(samples[name] ??= new PhaseTimer()).record(performance.now() - start)
    }
  }
}
