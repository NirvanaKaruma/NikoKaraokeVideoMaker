import type { useProject } from '../hooks/useProject'
import { overlayPathPrefix, type PropertyTrack } from '@shared/timeline'

type Result = {
  resolution: string
  phase: string
  seconds: number
  error: string | null
  message: string
  outputPath: string
}

/** --smoke-export=stability@3：黑底隔离测试区域，主进程解码最终 MP4 做亮度断言。 */
export async function runStabilityExports(
  project: ReturnType<typeof useProject>,
  run: () => Promise<Result>,
  cover: File | null
): Promise<{ ok: boolean; results: Result[] }> {
  project.setKfAuto(false)
  project.updateExport({ resolutionId: '720p', fps: 30 })
  project.updateBackground({ useImage: false, color: '#000000', blur: 0, dimOpacity: 0 })
  project.updateTextGlobal('songTitle', { text: 'smoke-static' })
  const id = project.addTextLayer()
  project.updateTextLayer(id, { text: 'STATIC TEXT', rect: { x: 0.12, y: 0.25, w: 0.65, h: 0.3 } })
  for (const layer of ['visualizer', 'main', 'artist', 'songTitle'])
    project.updateLayerState(layer, { hidden: true })
  const first = await run()
  if (first.phase !== 'done') return { ok: false, results: [first] }

  project.removeTextLayer(id)
  project.updateLayerState('songTitle', { hidden: false })
  project.updateTextGlobal('songTitle', {
    text: 'smoke-motion',
    rect: { x: 0.04, y: 0.12, w: 0.42, h: 0.2 }
  })
  project.updateVisualizer({ bpm: 120 })
  const overlayId = project.addOverlayLayer()
  if (cover) project.setOverlayFile(overlayId, cover)
  project.updateOverlayLayer(overlayId, { rect: { x: 0.4, y: 0.6, w: 0.2, h: 0.355 } })
  const tracks: PropertyTrack[] = [
    {
      path: overlayPathPrefix(overlayId) + 'opacity',
      frames: [
        { t: 1, value: 0, easing: 'linear' },
        { t: 1.4, value: 1, easing: 'linear' }
      ]
    },
    {
      path: 'texts.songTitle.rect.x',
      frames: [
        { t: 0, value: 0.04, easing: 'linear' },
        { t: 1, value: 0.54, easing: 'linear' }
      ]
    },
    {
      path: 'canvasFx.effects.beatFlash.strength',
      frames: [
        { t: 0, value: 0, easing: 'linear' },
        { t: 1.5, value: 0, easing: 'linear' },
        { t: 2, value: 1, easing: 'linear' }
      ]
    }
  ]
  project.updateDocKeyframes(tracks)
  const second = await run()
  return {
    ok: second.phase === 'done',
    results: [
      { ...first, resolution: 'static' },
      { ...second, resolution: 'motion' }
    ]
  }
}
