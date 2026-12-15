import { useEffect, type RefObject } from 'react'
import type Konva from 'konva'
import type { useProject } from '../hooks/useProject'
import type { PlaybackApi } from '../hooks/useAudioPlayback'
import type { useExporter, ExporterState } from '../hooks/useExporter'

export interface SmokeContext {
  projectRef: RefObject<ReturnType<typeof useProject>>
  stageRef: RefObject<Konva.Stage | null>
  pbRef: RefObject<PlaybackApi>
  exporterRef: RefObject<ReturnType<typeof useExporter> | null>
  exporterStateRef: RefObject<ExporterState>
}

const modes = {
  smokeVisual: () => import('./visualSmoke').then((m) => m.installVisualSmoke),
  smokeExport: () => import('./exportSmoke').then((m) => m.installExportSmoke),
  smokeProject: () => import('./projectSmoke').then((m) => m.installProjectSmoke),
  smokeTime: () => import('./timelineSmoke').then((m) => m.installTimelineSmoke),
  smokeProbe: () => import('./probeSmoke').then((m) => m.installProbeSmoke)
}
const query = new URLSearchParams(window.location.search)
const load = Object.entries(modes).find(([key]) => query.has(key))?.[1]

/** 正常启动不加载自测场景。StrictMode 重挂载时忽略前一次异步加载。 */
export function useSmoke({
  projectRef,
  stageRef,
  pbRef,
  exporterRef,
  exporterStateRef
}: SmokeContext): void {
  useEffect(() => {
    if (!load) return
    let disposed = false
    let cleanup: (() => void) | undefined
    void load().then((install) => {
      if (!disposed)
        cleanup = install({ projectRef, stageRef, pbRef, exporterRef, exporterStateRef })
    })
    return () => {
      disposed = true
      cleanup?.()
    }
  }, [projectRef, stageRef, pbRef, exporterRef, exporterStateRef])
}
