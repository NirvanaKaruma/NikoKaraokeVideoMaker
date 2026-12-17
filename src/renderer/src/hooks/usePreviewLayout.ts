import { prepareThemeScenes } from '../components/scene/themeArt'
import type Konva from 'konva'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { ProjectLayout } from '@shared/layout'
import { beatTimeAt, resolveLayoutAt, segmentOverlaps } from '@shared/timeline'
import { resolvedSnapshotKey } from '@shared/tlDiff'
import type { ProjectController, CanvasImageElement } from './useProject'
import { useAudioPlayback } from './useAudioPlayback'

/** 同一播放时刻，预览频谱和画布使用同一份解析结果。 */
function previewResolver(layout: ProjectLayout): (time: number) => ProjectLayout {
  let lastTime = NaN
  let lastKey = ''
  let lastLayout = layout
  return (time) => {
    if (lastTime === time) return lastLayout
    const resolved = resolveLayoutAt(layout, time)
    const key = resolved === layout ? '' : resolvedSnapshotKey(resolved)
    if (lastKey !== key) lastLayout = resolved
    lastKey = key
    lastTime = time
    return lastLayout
  }
}

export interface PreviewLayout {
  pb: ReturnType<typeof useAudioPlayback>
  canvasLayout: ProjectLayout
  overlayElements: Record<string, CanvasImageElement | null>
  overlayUrls: Record<string, string | null>
  overlapIds: string[]
  beatsAt: (u: number) => number
  stageRef: React.RefObject<Konva.Stage | null>
  barsHandleRef: React.RefObject<((bars: number[]) => void) | null>
  frameTRef: React.RefObject<((t: number) => void) | null>
  layerFxRef: React.RefObject<((t: number, audioT?: number) => void) | null>
  playTimeRef: React.RefObject<number>
}

export function usePreviewLayout(project: ProjectController, previewVolume: number): PreviewLayout {
  const stageRef = useRef<Konva.Stage | null>(null)
  const barsHandleRef = useRef<((bars: number[]) => void) | null>(null)
  const frameTRef = useRef<((t: number) => void) | null>(null)
  const layerFxRef = useRef<((t: number, audioT?: number) => void) | null>(null)
  const playTimeRef = useRef(0)
  // 附加层图像元素（0.8.0）：id → 解码后元素（隔帧由 useMemo 派生；对象 URL 变动不引发重画）
  const overlayElements = useMemo(() => {
    const m: Record<string, CanvasImageElement | null> = {}
    for (const [id, a] of Object.entries(project.assets.overlayImages ?? {})) {
      m[id] = a.element
    }
    return m
  }, [project.assets.overlayImages])
  const overlayUrls = useMemo(() => {
    const m: Record<string, string | null> = {}
    for (const [id, a] of Object.entries(project.assets.overlayImages ?? {})) {
      m[id] = a.url
    }
    return m
  }, [project.assets.overlayImages])
  // Warm every referenced backdrop before playback reaches the first segment cut.
  const { theme, timeline } = project.layout
  useEffect(() => {
    if (timeline.segments.length) void prepareThemeScenes({ theme, timeline }).catch(console.error)
  }, [theme, timeline])
  const previewAt = useMemo(() => previewResolver(project.layout), [project.layout])
  const visualizerAt = useCallback((time: number) => previewAt(time).visualizer, [previewAt])
  const pb = useAudioPlayback(
    project.assets.audioFile,
    project.layout.visualizer,
    barsHandleRef,
    frameTRef,
    layerFxRef,
    playTimeRef,
    project.layout.audio.leadMs,
    previewVolume,
    visualizerAt,
    project.layout.export.fps
  )
  const canvasLayout = previewAt(pb.frameTime)
  /** T9：重叠校验（非破坏：标红提示；缝隙=全局基线显示，无需处理） */
  const overlapIds = useMemo(
    () => segmentOverlaps({ segments: project.layout.timeline?.segments ?? [] }).flat(),
    [project.layout.timeline]
  )
  /** 变 BPM 节拍蓄积（timeline.beatTimeAt 包装：其周期曲线基于原始项目布局——编辑时失效重算） */
  const beatsAt = useMemo(() => (u: number) => beatTimeAt(project.layout, u), [project.layout])
  const { clampTimelineToDuration } = project

  // 仅在本次音频解码完成时修剪片段。编辑前导或切换工程的过渡帧不能误删尾段。
  const clampedAnalyzer = useRef<typeof pb.analyzer>(null)
  useEffect(() => {
    if (!pb.analyzer) {
      clampedAnalyzer.current = null
      return
    }
    if (pb.status !== 'ready' || pb.analyzer === clampedAnalyzer.current) return
    clampedAnalyzer.current = pb.analyzer
    if (pb.duration > 0) clampTimelineToDuration(pb.timelineDuration)
  }, [pb.status, pb.analyzer, pb.duration, pb.timelineDuration, clampTimelineToDuration])
  return {
    pb,
    canvasLayout,
    overlayElements,
    overlayUrls,
    overlapIds,
    beatsAt,
    stageRef,
    barsHandleRef,
    frameTRef,
    layerFxRef,
    playTimeRef
  }
}
