import type { Dispatch, SetStateAction } from 'react'
import { t } from '@shared/i18n'
import type { ProjectController } from '../hooks/useProject'
import type { useFfmpegStatus, useFfmpegDownload } from '../hooks/useFfmpeg'
import type { SelectableId } from './SceneLayers'

interface ToolbarProps {
  project: ProjectController
  ffmpeg: ReturnType<typeof useFfmpegStatus>
  ffmpegDl: ReturnType<typeof useFfmpegDownload>
  timelineOpen: boolean
  setTimelineOpen: Dispatch<SetStateAction<boolean>>
  setSelectedId: (id: SelectableId) => void
  setExportOpen: (open: boolean) => void
  setHelpOpen: (open: boolean) => void
  setSettingsOpen: (open: boolean) => void
}
export function EditorToolbar({
  project,
  ffmpeg,
  ffmpegDl,
  timelineOpen,
  setTimelineOpen,
  setSelectedId,
  setExportOpen,
  setHelpOpen,
  setSettingsOpen
}: ToolbarProps): React.JSX.Element {
  return (
    <>
      <header className="app-header">
        <h1 className="app-title">NikoKaraokeVideoMaker</h1>
        <div className="header-actions">
          <button
            type="button"
            className="mini-btn"
            disabled={!project.canUndo}
            title={t('header.undoTitle')}
            onClick={project.undo}
          >
            {t('header.undo')}
          </button>
          <button
            type="button"
            className="mini-btn"
            disabled={!project.canRedo}
            title={t('header.redoTitle')}
            onClick={project.redo}
          >
            {t('header.redo')}
          </button>
          <button type="button" className="mini-btn" onClick={() => void project.saveProject()}>
            {t('header.saveProject')}
          </button>
          <button
            type="button"
            className="mini-btn"
            onClick={() => {
              if (window.confirm(t('header.newProjectConfirm'))) {
                project.resetProject()
                setSelectedId(null)
              }
            }}
          >
            {t('header.newProject')}
          </button>
          <button type="button" className="mini-btn" onClick={() => void project.loadProject()}>
            {t('header.openProject')}
          </button>
          <button type="button" className="mini-btn" onClick={() => setExportOpen(true)}>
            {t('header.export')}
          </button>
          <button type="button" className="mini-btn" onClick={() => setHelpOpen(true)}>
            {t('header.help')}
          </button>
          <button type="button" className="mini-btn" onClick={() => setSettingsOpen(true)}>
            {t('header.settings')}
          </button>
          <button
            type="button"
            className={'mini-btn' + (timelineOpen ? ' mini-btn-active' : '')}
            title={t('timeline.toggleTitle')}
            onClick={() => setTimelineOpen((v) => !v)}
          >
            {t('header.timeline')}
          </button>
        </div>
      </header>
      {!ffmpeg.loading && ffmpeg.report && !ffmpeg.report.effective.available && (
        <div className="ffmpeg-banner">
          <span>{t('banner.noFfmpeg')}</span>
          <button type="button" className="banner-btn" onClick={() => void ffmpegDl.start()}>
            {t('banner.downloadTool')}
          </button>
          <button
            type="button"
            className="banner-btn"
            onClick={() => {
              void (async () => {
                const p = await window.api.ffmpeg.pickCustom()
                if (p) {
                  await window.api.ffmpeg.setConfig({ customPath: p, source: 'custom' })
                  await ffmpeg.refresh()
                }
              })()
            }}
          >
            {t('banner.specifyTool')}
          </button>
        </div>
      )}
      {project.notice && (
        <div className="notice-bar">
          <span>{project.notice}</span>
          <button type="button" className="mini-btn" onClick={project.clearNotice}>
            ✕
          </button>
        </div>
      )}
      {ffmpegDl.state && ffmpegDl.state.phase !== 'done' && (
        <div className="ffmpeg-banner">
          <span>
            {ffmpegDl.state.message}
            {ffmpegDl.state.percent != null ? ' ' + ffmpegDl.state.percent + '%' : ''}
          </span>
          <button type="button" className="banner-btn" onClick={ffmpegDl.cancel}>
            {t('banner.cancelDownload')}
          </button>
        </div>
      )}
    </>
  )
}
