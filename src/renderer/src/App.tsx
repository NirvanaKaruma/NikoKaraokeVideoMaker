import { useEffect, useRef, useState } from 'react'
import type { PlaybackApi } from './hooks/useAudioPlayback'
import { useAutoSave, useCloseGuard } from './hooks/useAutoSave'
import { useFfmpegStatus, useFfmpegDownload } from './hooks/useFfmpeg'
import { useSmoke } from './smoke/useSmoke'
import { useAppPrefs } from './hooks/useAppPrefs'
import { useEditorSelection } from './hooks/useEditorSelection'
import { useEditorShortcuts } from './hooks/useEditorShortcuts'
import { IDLE_EXPORT, type useExporter } from './hooks/useExporter'
import { useLocale } from './hooks/useLocale'
import { usePreviewLayout } from './hooks/usePreviewLayout'
import { useProject } from './hooks/useProject'
import { EditorWorkspace } from './components/EditorWorkspace'
import { EditorToolbar } from './components/EditorToolbar'
import { EditorDialogs } from './components/EditorDialogs'

function App(): React.JSX.Element {
  useLocale()
  const project = useProject()
  const [helpOpen, setHelpOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [timelineOpen, setTimelineOpen] = useState(true)
  /** 应用级偏好（1.0.0 设置重构）：主题/预览音量/自动保存/快捷键——main config.json 持久化 */
  const { prefs, ready: prefsReady, setPrefs, matchAction } = useAppPrefs()
  /** 主题（深色=默认；浅色可选）：prefs 就绪前用 localStorage 旧值（迁移），就绪后以 prefs 为唯一事实源 */
  const theme: 'dark' | 'light' = prefsReady
    ? prefs.theme
    : (() => {
        try {
          return localStorage.getItem('niko.theme') === 'light' ? 'light' : 'dark'
        } catch {
          return 'dark'
        }
      })()
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('niko.theme', theme)
    } catch {
      /* 忽略 */
    }
  }, [theme])
  const projectRef = useRef(project)

  useEffect(() => {
    projectRef.current = project
  }, [project])

  const preview = usePreviewLayout(project, prefs.previewVolume)
  const { pb, stageRef } = preview
  const selection = useEditorSelection(project, pb)
  const pbRef = useRef<PlaybackApi>(pb)
  const ffmpeg = useFfmpegStatus()
  const ffmpegDl = useFfmpegDownload(() => void ffmpeg.refresh())
  const exporterRef = useRef<ReturnType<typeof useExporter> | null>(null)
  const exporterStateRef = useRef(IDLE_EXPORT)

  useEffect(() => {
    pbRef.current = pb
  }, [pb])

  useSmoke({ projectRef, stageRef, pbRef, exporterRef, exporterStateRef })

  useEditorShortcuts(matchAction, projectRef, pbRef, setExportOpen)
  useAutoSave(prefsReady, prefs.autoSave, projectRef, exporterStateRef)
  useCloseGuard(projectRef, exporterStateRef)
  const dialogActions = { setExportOpen, setHelpOpen, setSettingsOpen }
  return (
    <div className="app-shell">
      <EditorToolbar
        project={project}
        ffmpeg={ffmpeg}
        ffmpegDl={ffmpegDl}
        timelineOpen={timelineOpen}
        setTimelineOpen={setTimelineOpen}
        setSelectedId={selection.setSelectedId}
        {...dialogActions}
      />
      <EditorWorkspace
        project={project}
        preview={preview}
        selection={selection}
        timelineOpen={timelineOpen}
        setTimelineOpen={setTimelineOpen}
      />
      <EditorDialogs
        project={project}
        ffmpeg={ffmpeg}
        exporterRef={exporterRef}
        exporterStateRef={exporterStateRef}
        preview={preview}
        prefs={prefs}
        setPrefs={setPrefs}
        theme={theme}
        helpOpen={helpOpen}
        settingsOpen={settingsOpen}
        exportOpen={exportOpen}
        {...dialogActions}
      />
    </div>
  )
}
export default App
