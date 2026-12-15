import type { AppPrefs } from '@shared/appSettings'
import type { ProjectController } from '../hooks/useProject'
import type { useAppPrefs } from '../hooks/useAppPrefs'
import type { useFfmpegStatus } from '../hooks/useFfmpeg'
import type { useExporter } from '../hooks/useExporter'
import type { PreviewLayout } from '../hooks/usePreviewLayout'
import { ExportDialog } from './ExportDialog'
import { SettingsDialog } from './SettingsDialog'
import { HelpDialog } from './HelpDialog'
import { ExportStageHost } from './ExportStageHost'

interface DialogProps {
  project: ProjectController
  ffmpeg: ReturnType<typeof useFfmpegStatus>
  exporter: ReturnType<typeof useExporter>
  preview: Pick<PreviewLayout, 'pb' | 'overlayElements'>
  prefs: AppPrefs
  setPrefs: ReturnType<typeof useAppPrefs>['setPrefs']
  theme: AppPrefs['theme']
  helpOpen: boolean
  settingsOpen: boolean
  exportOpen: boolean
  setExportOpen: (open: boolean) => void
  setHelpOpen: (open: boolean) => void
  setSettingsOpen: (open: boolean) => void
}
export function EditorDialogs({
  project,
  ffmpeg,
  exporter,
  preview,
  prefs,
  setPrefs,
  theme,
  helpOpen,
  settingsOpen,
  exportOpen,
  setExportOpen,
  setHelpOpen,
  setSettingsOpen
}: DialogProps): React.JSX.Element {
  const { pb, overlayElements } = preview
  return (
    <>
      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
      <ExportDialog
        open={exportOpen}
        onClose={() => {
          setExportOpen(false)
          if (
            exporter.state.phase !== 'preparing' &&
            exporter.state.phase !== 'encoding' &&
            exporter.state.phase !== 'merging'
          ) {
            exporter.reset()
          }
        }}
        config={project.layout.export}
        onChange={project.updateExport}
        state={exporter.state}
        ffmpegAvailable={ffmpeg.report?.effective.available === true}
        audioReady={pb.status === 'ready'}
        onExport={() => void exporter.start()}
        onCancel={exporter.cancel}
      />
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        status={ffmpeg.report}
        loading={ffmpeg.loading}
        onRefresh={() => void ffmpeg.refresh()}
        theme={theme}
        onThemeChange={(v) => void setPrefs({ theme: v })}
        autoSave={{
          enabled: prefs.autoSave.enabled,
          intervalMin: prefs.autoSave.intervalMin,
          onToggle: (enabled) => void setPrefs({ autoSave: { ...prefs.autoSave, enabled } }),
          onInterval: (min) => void setPrefs({ autoSave: { ...prefs.autoSave, intervalMin: min } })
        }}
      />
      {exporter.stageRequest && (
        <ExportStageHost
          layout={project.layout}
          coverElement={project.assets.coverElement}
          bgElement={project.assets.bgElement}
          analyzer={pb.analyzer}
          mediaDurationSec={pb.duration}
          audioLeadSec={project.layout.audio.leadMs / 1000}
          overlayElements={overlayElements}
          width={exporter.stageRequest.width}
          height={exporter.stageRequest.height}
          onReady={exporter.onStageReady}
        />
      )}
    </>
  )
}
