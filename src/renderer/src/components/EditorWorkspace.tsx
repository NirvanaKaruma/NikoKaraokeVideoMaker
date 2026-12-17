import { installTheme, type ThemeTemplate } from '@shared/themes'
import { ThemePanel } from './panels/ThemePanel'
import { lyricOverlaps } from '@shared/lyrics'
import {
  EffectPreview,
  previewLayout,
  type SliderDraft,
  type PreviewControls
} from './effectPreview'
import { memo, useMemo, useState } from 'react'
import { t } from '@shared/i18n'
import { SUBTITLE_ZONE_Y, defaultLayerOrder } from '@shared/layout'
import type { ProjectController } from '../hooks/useProject'
import { useCustomFont } from '../hooks/useCustomFont'
import type { EditorSelection } from '../hooks/useEditorSelection'
import type { PreviewLayout } from '../hooks/usePreviewLayout'
import { SidePanel } from './SidePanel'
import { CanvasStage, type CanvasStageProps } from './CanvasStage'
import { TimelineBar } from './TimelineBar'

const PreviewStage = memo(CanvasStage)

interface WorkspaceProps {
  project: ProjectController
  preview: PreviewLayout
  selection: EditorSelection
  timelineOpen: boolean
  setTimelineOpen: (value: boolean) => void
}
export function EditorWorkspace({
  project,
  preview,
  selection,
  timelineOpen,
  setTimelineOpen
}: WorkspaceProps): React.JSX.Element {
  const {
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
  } = preview
  const {
    edit,
    editKfSeg,
    panelView,
    kfAuto,
    setKfAuto,
    kfSelT,
    setKfSelT,
    selectedId,
    setSelectedId,
    selectedTextId,
    setSelectedTextId,
    pendingTab,
    selectWithTextSync,
    seekWithClear,
    kfSeek,
    addOverlay,
    addText,
    removeLayer
  } = selection
  // 自定义字体（0.8.0）：项目 assets.fontFile → FontFace 注册（预览/导出同进程同字形）
  const customFont = useCustomFont(project.assets.fontFile ?? null)
  // 图层面板行（0.9.0）：按渲染顺序展开（null=默认序）；名称 i18n key + 附加层序号
  // 1.0.0 T4：行来自当前编辑视图（段视图里隐藏/锁定/顺序按段呈现）
  const layerRows = useMemo(() => {
    const overlays = edit.view.overlayLayers ?? []
    // layers 已物化时为 LayerItem[]（取 id）；null 时按默认序（string[]）
    const order = (
      edit.view.layers ??
      defaultLayerOrder(
        overlays.map((o) => 'overlay:' + o.id),
        Object.keys(edit.view.texts.extraTexts ?? {}).map((id) => 'text:' + id)
      )
    ).map((l) => (typeof l === 'string' ? l : l.id))
    const state = new Map((edit.view.layers ?? []).map((l) => [l.id, l]))
    return order.map((id) => {
      const st = state.get(id)
      const base = {
        id,
        hidden: st?.hidden ?? false,
        locked: st?.locked ?? false
      }
      if (id.startsWith('overlay:')) {
        const oid = id.slice('overlay:'.length)
        const idx = overlays.findIndex((o) => o.id === oid)
        return {
          ...base,
          nameKey: 'layers.overlayI',
          nameArg: { i: idx + 1 } as Record<string, string | number>
        }
      }
      if (id.startsWith('text:')) {
        // 1.1.1：显示文本内容（空则占位「文本」）
        const tid = id.slice('text:'.length)
        const txt = (edit.view.texts.extraTexts ?? {})[tid]?.text?.trim()
        return {
          ...base,
          nameKey: 'layers.extraText',
          nameArg: { n: txt || t('layers.extraTextUntitled') } as Record<string, string | number>
        }
      }
      const nameKey =
        id === 'background'
          ? 'layers.bg'
          : id === 'main'
            ? 'layers.main'
            : id === 'songTitle'
              ? 'layers.songTitle'
              : id === 'artist'
                ? 'layers.artist'
                : 'layers.visualizer'
      return { ...base, nameKey }
    })
  }, [edit.view.overlayLayers, edit.view.layers, edit.view.texts.extraTexts])
  const { updateText, updateTextLayer, updateVisualizer, updateOverlayLayer } = project
  // 播放头变化不应重建画布节点。时间轴、素材、布局或选择变化仍通过正常的 props 更新。
  const stageEvents = useMemo(
    () =>
      ({
        onTextRectChange: (kind, rect) => updateText(kind, { rect }),
        onExtraTextRectChange: (id, rect) => updateTextLayer(id, { rect }),
        onVisualizerRectChange: (rect) => updateVisualizer({ rect }),
        onOverlayRectChange: (id, rect) => updateOverlayLayer(id, { rect }),
        onStageReady: (stage) => {
          stageRef.current = stage
        }
      }) satisfies Partial<CanvasStageProps>,
    [updateText, updateTextLayer, updateVisualizer, updateOverlayLayer, stageRef]
  )
  const [themePreview, setThemePreview] = useState<ThemeTemplate | null>(null)
  const [samples, showSamples] = useState(false)
  const [draft, setDraft] = useState<SliderDraft | null>(null)
  const [muted, setMuted] = useState(() => new Set<string>())
  const [session, setSession] = useState(project.previewSession)
  if (session !== project.previewSession) {
    setSession(project.previewSession)
    setThemePreview(null)
    showSamples(false)
    setDraft(null)
    setMuted(new Set())
  }
  const controls = useMemo<PreviewControls>(
    () => ({
      setDraft,
      muted,
      toggle: (path) =>
        setMuted((prev) => {
          const next = new Set(prev)
          if (!next.delete(path)) next.add(path)
          return next
        }),
      restore: () => setMuted(new Set())
    }),
    [muted]
  )
  const rendered = useMemo(
    () =>
      previewLayout(
        themePreview ? installTheme(canvasLayout, themePreview) : canvasLayout,
        draft,
        muted
      ),
    [canvasLayout, draft, muted, themePreview]
  )
  const overlaps = lyricOverlaps(rendered)
  const warnings = layerRows
    .filter((row) => overlaps.has(row.id))
    .map((row) => t(row.nameKey, 'nameArg' in row ? row.nameArg : undefined))
  if (overlaps.has('theme-progress')) warnings.push(t('themes.progress'))
  const subzoneWarning =
    !canvasLayout.lyricZone?.enabled && project.layout.mainImage.rect.y > SUBTITLE_ZONE_Y
  return (
    <div className="app-body">
      <div className="app-main-row">
        <EffectPreview.Provider value={controls}>
          <SidePanel
            hasTheme={!!panelView.theme}
            themePanel={
              <ThemePanel
                key={edit.segId ?? 'base'}
                project={project}
                target={edit.label}
                time={pb.frameTime}
                onTarget={(id) => {
                  setKfSelT(null)
                  setSelectedId(null)
                  project.setEditSegment(id)
                }}
                preview={setThemePreview}
                samples={samples}
                showSamples={showSamples}
              />
            }
            customFontFamily={project.assets.fontFile ? customFont.family : null}
            customFontName={customFont.name}
            onPickFont={project.setFontFile}
            layerRows={layerRows}
            snapEnabled={project.layout.editor.snapEnabled}
            onLayerToggleHidden={(id) =>
              project.updateLayerState(id, {
                hidden: !(edit.view.layers?.find((l) => l.id === id)?.hidden ?? false)
              })
            }
            onLayerToggleLocked={(id) =>
              project.updateLayerState(id, {
                locked: !(edit.view.layers?.find((l) => l.id === id)?.locked ?? false)
              })
            }
            onLayerMove={(id, dir) => project.moveLayerState(id, dir)}
            onSnapToggle={(v) => project.updateEditor({ snapEnabled: v })}
            overlayLayers={panelView.overlayLayers}
            overlayImageUrls={overlayUrls}
            selectedId={selectedId}
            onOverlaySelect={setSelectedId}
            onOverlayAdd={project.addOverlayLayer}
            onOverlayPickImage={project.setOverlayFile}
            onOverlayUpdate={project.updateOverlayLayer}
            onOverlayRemove={project.removeOverlayLayer}
            pendingTab={pendingTab}
            onOverlayMove={project.moveOverlayLayer}
            onAddOverlay={addOverlay}
            onAddText={addText}
            onRemoveLayer={removeLayer}
            songTitle={project.layout.texts.songTitle.text}
            artist={project.layout.texts.artist.text}
            extraTexts={panelView.texts.extraTexts ?? {}}
            selectedExtraTextId={selectedTextId}
            onSelectExtraText={setSelectedTextId}
            onExtraTextChange={project.updateTextLayer}
            onExtraTextAdd={project.addTextLayer}
            onExtraTextRemove={project.removeTextLayer}
            coverUrl={project.assets.coverUrl}
            coverFile={project.assets.coverFile}
            audioFile={project.assets.audioFile}
            fileError={project.fileError}
            onSongTitleChange={(t) => project.updateTextGlobal('songTitle', { text: t })}
            onArtistChange={(t) => project.updateTextGlobal('artist', { text: t })}
            onCoverFile={(f) => void project.setCoverFile(f)}
            onAudioFile={(f) => void project.setAudioFile(f)}
            audioStatus={pb.status}
            audioError={pb.error}
            audioWarning={pb.warning}
            duration={pb.duration}
            timelineDuration={pb.timelineDuration}
            currentTime={pb.currentTime}
            isPlaying={pb.isPlaying}
            audioFileName={project.assets.audioFile?.name ?? null}
            onPlay={pb.play}
            onPause={pb.pause}
            onSeek={seekWithClear}
            mainImage={panelView.mainImage}
            onMainImageChange={project.updateMainImage}
            background={panelView.background}
            bgUrl={project.assets.bgUrl}
            bgFile={project.assets.bgFile}
            onBackgroundChange={project.updateBackground}
            onBgFile={(f) => void project.setBgFile(f)}
            onClearBg={project.clearBgImage}
            songTitleCfg={panelView.texts.songTitle}
            artistCfg={panelView.texts.artist}
            onSongTitleCfgChange={(x) => project.updateText('songTitle', x)}
            onArtistCfgChange={(x) => project.updateText('artist', x)}
            visualizer={panelView.visualizer}
            onVisualizerChange={project.updateVisualizer}
            backgroundFx={panelView.background.fx}
            imageFx={panelView.mainImage.fx}
            songTitleEntry={panelView.texts.songTitle.entry}
            artistEntry={panelView.texts.artist.entry}
            onLyricZoneChange={project.updateLyricZone}
            canvasFx={panelView.canvasFx}
            introOutro={panelView.introOutro}
            onBackgroundFxChange={project.updateBackgroundFx}
            onImageFxChange={project.updateImageFx}
            onSongTitleEntryChange={(x) => project.updateTextEntry('songTitle', x)}
            onArtistEntryChange={(x) => project.updateTextEntry('artist', x)}
            onCanvasFxChange={project.updateCanvasFx}
            onIntroOutroChange={project.updateIntroOutro}
            audio={project.layout.audio}
            onAudioChange={project.updateAudioEngine}
            beat={panelView.beat}
            visualizerForBeat={panelView.visualizer}
            onBeatFxChange={project.updateBeatFx}
            onVisualizerForBeatChange={project.updateVisualizer}
            onDetectMusicStart={pb.detectMusicStart}
            editLabel={edit.label}
            editIsSegment={edit.isSegment}
            onEditGlobal={() => {
              project.setEditSegment(null)
              setKfSelT(null)
            }}
            onKfClear={() => setKfSelT(null)}
            kfSegId={edit.segId}
            kfSegStartSec={editKfSeg?.startSec ?? 0}
            kfSegEndSec={editKfSeg?.endSec ?? 0}
            kfDurationSec={pb.timelineDuration}
            kfTracks={editKfSeg?.keyframes ?? project.layout.timeline?.keyframes ?? []}
            kfView={panelView}
            onKfTracksChange={(tracks) => {
              // 1.1.0 #3：未选段 = 全局基线轨道（整曲绝对 t）；选段 = 段级轨道
              if (edit.segId) project.updateSegmentTracks(edit.segId, tracks)
              else project.updateDocKeyframes(tracks)
            }}
            kfSelT={kfSelT}
            onKfSelTChange={setKfSelT}
            kfAuto={kfAuto}
            onKfAutoChange={setKfAuto}
            kfFrameSlots={editKfSeg?.frameSlots ?? project.layout.timeline?.frameSlots ?? []}
            onKfFrameSlotsChange={(slots) => {
              if (edit.segId) project.updateFrameSlots(edit.segId, slots)
              else project.updateFrameSlots(null, slots)
            }}
            onKfAddEmptyFrame={(tAbs) => project.addEmptyFrame(edit.segId, tAbs)}
            kfTransitionIn={editKfSeg?.transitionIn ?? null}
            kfTransitionOut={editKfSeg?.transitionOut ?? null}
            onKfTransitionChange={(boundary, patch) => {
              if (edit.segId) project.updateSegmentTransition(edit.segId, boundary, patch)
            }}
          />
        </EffectPreview.Provider>
        <main className="canvas-wrap">
          {muted.size > 0 && (
            <button className="fx-restore" type="button" onClick={controls.restore}>
              {t('fx.restorePreview')}
            </button>
          )}
          {themePreview && <span className="theme-preview-note">{t('themes.preview')}</span>}
          <PreviewStage
            sampleLyrics={
              samples && !!rendered.theme ? [t('themes.sampleA'), t('themes.sampleB')] : undefined
            }
            layout={rendered}
            coverElement={project.assets.coverElement}
            bgElement={project.assets.bgElement}
            selectedId={selectedId}
            onSelect={selectWithTextSync}
            onMainRectChange={project.updateMainRect}
            overlayElements={overlayElements}
            {...stageEvents}
            bars={pb.bars}
            barsHandleRef={barsHandleRef}
            frameTRef={frameTRef}
            analyzer={pb.analyzer}
            layerFxRef={layerFxRef}
            beatsAt={beatsAt}
            mediaDurationSec={pb.duration}
            playTimeRef={playTimeRef}
          />
          {warnings.length > 0 && (
            <div className="warn-banner lyric-warning">
              {t('fx.lyricWarning', { names: warnings.join(' · ') })}
            </div>
          )}
          {subzoneWarning && <div className="warn-banner">{t('canvas.subtitleZoneWarn')}</div>}
        </main>
      </div>
      {timelineOpen && (
        <TimelineBar
          segments={project.layout.timeline?.segments ?? []}
          durationSec={pb.timelineDuration}
          currentT={pb.currentTime}
          selectedSegmentId={edit.segId}
          onSeek={seekWithClear}
          onSelectSegment={project.setEditSegment}
          onKfSeek={kfSeek}
          onSplitAt={(t) => project.splitSegment(t, pb.timelineDuration)}
          onRemoveSegment={(id) => {
            project.removeSegment(id)
            if (project.editSegId === id) project.setEditSegment(null)
          }}
          onUpdateBounds={project.updateSegmentBounds}
          overlaps={overlapIds}
          globalKeyframes={project.layout.timeline?.keyframes ?? []}
          globalSlots={project.layout.timeline?.frameSlots ?? []}
          onClose={() => setTimelineOpen(false)}
        />
      )}
    </div>
  )
}
