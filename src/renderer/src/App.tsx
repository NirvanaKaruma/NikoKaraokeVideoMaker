import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type Konva from 'konva'
import { SUBTITLE_ZONE_Y, defaultLayerOrder, sceneOf, type ProjectLayout } from '@shared/layout'
import {
  beatTimeAt,
  getByPath,
  resolveLayoutAt,
  segmentOverlaps,
  setByPath
} from '@shared/timeline'
import { resolvedSnapshotKey } from '@shared/tlDiff'
import { useLocale } from './hooks/useLocale'
import { useEditableLayout } from './hooks/useEditableLayout'
import { useProject, type CanvasImageElement } from './hooks/useProject'
import { useAudioPlayback, type PlaybackApi } from './hooks/useAudioPlayback'
import { useCustomFont } from './hooks/useCustomFont'
import { useFfmpegDownload, useFfmpegStatus } from './hooks/useFfmpeg'
import { useExporter } from './hooks/useExporter'
import { useAppPrefs } from './hooks/useAppPrefs'
import { useSmoke } from './smoke/useSmoke'
import { CanvasStage } from './components/CanvasStage'
import { ExportStageHost } from './components/ExportStageHost'
import { SidePanel } from './components/SidePanel'
import { ExportDialog } from './components/ExportDialog'
import { SettingsDialog } from './components/SettingsDialog'
import type { SelectableId } from './components/SceneLayers'
import { HelpDialog } from './components/HelpDialog'
import { TimelineBar } from './components/TimelineBar'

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

function App(): React.JSX.Element {
  const { t } = useLocale()
  const project = useProject()
  /** 编辑对象条：段落/全局 + 选中关键帧显式标注（PR 式联动） */
  const [kfSelT, setKfSelT] = useState<number | null>(null)
  /** 编辑上下文（1.0.0 T4）：null=全局基线；选中片段 = 段视图（所有面板写入自动路由） */
  const edit = useEditableLayout(project, kfSelT)

  /** 面板修改自动创建关键帧（默认关=PR 严格语义：先手动打第一帧；localStorage 持久化） */
  const [kfAuto, setKfAutoState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('niko.kfAuto') === '1'
    } catch {
      return false
    }
  })
  const setKfAuto = (on: boolean): void => {
    setKfAutoState(on)
    try {
      localStorage.setItem('niko.kfAuto', on ? '1' : '0')
    } catch {
      /* 忽略 */
    }
  }
  /** 当前编辑片段（关键帧编辑器用；不存在则 null） */
  const editKfSeg =
    (project.layout.timeline?.segments ?? []).find((s) => s.id === edit.segId) ?? null
  /**
   * 面板显示视图：选中关键帧时，该帧轨道值覆盖视图（即时显示帧值——修"拖值闪现"）；
   * 纯展示（写入仍走 commit：无帧属性写基准/有帧写帧）。
   */
  const panelView = (() => {
    if (kfSelT == null) return edit.view
    const tracks = editKfSeg
      ? (editKfSeg.keyframes ?? [])
      : (project.layout.timeline?.keyframes ?? [])
    const out = structuredClone(sceneOf(edit.view))
    const rel = editKfSeg ? kfSelT - editKfSeg.startSec : kfSelT
    for (const tr of tracks) {
      const f = tr.frames.find((fr) => Math.abs(fr.t - rel) < 0.01)
      if (f && getByPath(out, tr.path) !== undefined)
        setByPath(out as unknown as Record<string, unknown>, tr.path, f.value)
    }
    return { ...out, timeline: edit.view.timeline }
  })()
  const [selectedId, setSelectedId] = useState<SelectableId>(null)
  /** 1.1.1 自定义文本框：面板选中编辑的 id（点画布 text: 同步） */
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null)
  /** 1.1.1 面板 tab 外部切换请求（图层页新增后自动跳转） */
  const [pendingTab, setPendingTab] = useState<{ tab: 'assets' | 'text'; nonce: number } | null>(
    null
  )
  const pendingTabNonce = useRef(1)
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
  const stageRef = useRef<Konva.Stage | null>(null)
  const projectRef = useRef(project)

  useEffect(() => {
    projectRef.current = project
  }, [project])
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
  // 图层面板行（0.9.0）：按渲染顺序展开（null=默认序）；名称 i18n key + 附加层序号
  // 1.0.0 T4：行来自当前编辑视图（段视图里隐藏/锁定/顺序按段呈现）
  // 画布选择 → 面板选中同步（text:<id>）：包一层 setter（选择时同步，避免 effect 级联重渲）
  const selectWithTextSync = useCallback((id: SelectableId) => {
    setSelectedId(id)
    if (id != null && id.startsWith('text:')) {
      setSelectedTextId(id.slice('text:'.length))
    }
  }, [])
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
  }, [edit.view.overlayLayers, edit.view.layers, edit.view.texts.extraTexts, t])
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
    prefs.previewVolume,
    visualizerAt
  )
  const pbRef = useRef<PlaybackApi>(pb)
  /** 普通定位（播放条/时间轴空白拖动）＝取消关键帧选择；点关键帧走 onKfSeek 分离 */
  const seekWithClear = (t: number): void => {
    pb.seek(t)
    setKfSelT(null)
  }
  /** 点时间轴关键帧/槽：跳播 + 选中该帧（段内=同时选段；全局=切全局上下文） */
  const kfSeek = (tAbs: number, segId: string | null): void => {
    pb.seek(tAbs)
    project.setEditSegment(segId)
    setKfSelT(tAbs)
  }
  const canvasLayout = previewAt(pb.currentTime)
  /** T9：重叠校验（非破坏：标红提示；缝隙=全局基线显示，无需处理） */
  const overlapIds = useMemo(
    () => segmentOverlaps({ segments: project.layout.timeline?.segments ?? [] }).flat(),
    [project.layout.timeline]
  )
  /** 段属性过渡（v4）：字段在段落本身——KeyframePanel 直接读写 editSeg.transitionIn/Out */
  /** 变 BPM 节拍蓄积（timeline.beatTimeAt 包装：其周期曲线基于原始项目布局——编辑时失效重算） */
  const beatsAt = useMemo(() => (u: number) => beatTimeAt(project.layout, u), [project.layout])
  /** PR 式：面板改可关键帧属性 → 自动写播放头处关键帧（播放头 + 自动开关同步给 commit） */
  useEffect(() => {
    project.setKfCurT(pb.currentTime)
    project.setKfAuto(kfAuto)
  }, [pb.currentTime, kfAuto, project])

  /** T9：音频时长变化 → 片段边界自动修正（无改动 no-op，不会循环入史） */
  useEffect(() => {
    if (pb.status === 'ready' && pb.duration > 0) {
      projectRef.current.clampTimelineToDuration(pb.duration)
    }
  }, [pb.status, pb.duration])
  // 自定义字体（0.8.0）：项目 assets.fontFile → FontFace 注册（预览/导出同进程同字形）
  const customFont = useCustomFont(project.assets.fontFile ?? null)

  const ffmpeg = useFfmpegStatus()
  const ffmpegDl = useFfmpegDownload(() => void ffmpeg.refresh())
  const outputPathRef = useRef('')
  const exporter = useExporter({
    layout: project.layout,
    coverElement: project.assets.coverElement,
    analyzer: pb.analyzer,
    audioFile: project.assets.audioFile,
    durationMs: Math.round(pb.duration * 1000),
    defaultName: project.layout.texts.songTitle.text,
    ffmpegAvailable: ffmpeg.report?.effective.available === true,
    outputPathRef
  })
  const exporterRef = useRef(exporter)
  const exporterStateRef = useRef(exporter.state)

  useEffect(() => {
    pbRef.current = pb
    exporterRef.current = exporter
    exporterStateRef.current = exporter.state
  }, [pb, exporter])

  // 渲染期直接派生：主图是否进入下半区（y>55% 仅警告）
  const subzoneWarning = project.layout.mainImage.rect.y > SUBTITLE_ZONE_Y

  useSmoke({ projectRef, stageRef, pbRef, exporterRef, exporterStateRef })

  // 自动保存（1.0.0 设置重构）：周期性静默保存（dirty 才写；无路径 = 尚未手动保存过 → 跳过，
  // 用户首次手动保存后自然生效）；导出进行中不打扰
  useEffect(() => {
    if (!prefsReady || !prefs.autoSave.enabled) return
    const ms = Math.max(1, prefs.autoSave.intervalMin) * 60 * 1000
    const timer = setInterval(() => {
      if (
        exporterStateRef.current.phase === 'encoding' ||
        exporterStateRef.current.phase === 'merging'
      )
        return
      void projectRef.current.saveProjectSilent()
    }, ms)
    return () => clearInterval(timer)
  }, [prefsReady, prefs.autoSave.enabled, prefs.autoSave.intervalMin])

  // 全局快捷键（1.0.0 设置重构：绑定在 AppPrefs.shortcuts，设置页可改绑；
  // 输入框内保留原生行为；设置弹窗打开时仅录键会话接管
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null
      const typing =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (typing) return
      const k = {
        key: e.key,
        code: e.code,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey
      }
      if (matchAction(k, 'togglePlay')) {
        e.preventDefault()
        const p = pbRef.current
        if (p.isPlaying) p.pause()
        else p.play()
      } else if (matchAction(k, 'stopPlay')) {
        e.preventDefault()
        pbRef.current.pause()
        pbRef.current.seek(0)
      } else if (matchAction(k, 'undo')) {
        e.preventDefault()
        projectRef.current.undo()
      } else if (matchAction(k, 'redo')) {
        e.preventDefault()
        projectRef.current.redo()
      } else if (matchAction(k, 'saveProject')) {
        e.preventDefault()
        void projectRef.current.saveProject()
      } else if (matchAction(k, 'exportVideo')) {
        e.preventDefault()
        setExportOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    window.__isDirty = () => projectRef.current.dirty
    window.__saveAndClose = async () => {
      const ok = await projectRef.current.saveProject()
      return ok && !projectRef.current.dirty
    }
    return () => {
      window.removeEventListener('keydown', onKey)
      delete window.__isDirty
      delete window.__saveAndClose
    }
  }, [matchAction])

  return (
    <div className="app-shell">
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
      <div className="app-body">
        <div className="app-main-row">
          <SidePanel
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
            onAddOverlay={() => {
              const id = project.addOverlayLayer()
              // 新增后自动切到素材页 + 选中新层（OverlayPanel 内继续选图/调属性）
              setPendingTab({ tab: 'assets', nonce: pendingTabNonce.current++ })
              setSelectedId(('overlay:' + id) as SelectableId)
              setSelectedTextId(null)
              return id
            }}
            onAddText={() => {
              const id = project.addTextLayer()
              setPendingTab({ tab: 'text', nonce: pendingTabNonce.current++ })
              setSelectedId(('text:' + id) as SelectableId)
              setSelectedTextId(id)
              return id
            }}
            onRemoveLayer={(id) => {
              if (id.startsWith('overlay:')) {
                project.removeOverlayLayer(id.slice(9))
                if (selectedId === id) setSelectedId(null)
              } else if (id.startsWith('text:')) {
                const tid = id.slice(5)
                project.removeTextLayer(tid)
                if (selectedTextId === tid) setSelectedTextId(null)
                if (selectedId === id) setSelectedId(null)
              }
            }}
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
            kfDurationSec={pb.duration}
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
          <main className="canvas-wrap">
            <CanvasStage
              layout={canvasLayout}
              coverElement={project.assets.coverElement}
              bgElement={project.assets.bgElement}
              selectedId={selectedId}
              onSelect={selectWithTextSync}
              onMainRectChange={project.updateMainRect}
              onTextRectChange={(kind, rect) => project.updateText(kind, { rect })}
              onExtraTextRectChange={(id, rect) => project.updateTextLayer(id, { rect })}
              onVisualizerRectChange={(rect) => project.updateVisualizer({ rect })}
              overlayElements={overlayElements}
              onOverlayRectChange={(id, rect) => project.updateOverlayLayer(id, { rect })}
              bars={pb.bars}
              barsHandleRef={barsHandleRef}
              frameTRef={frameTRef}
              analyzer={pb.analyzer}
              layerFxRef={layerFxRef}
              beatsAt={beatsAt}
              mediaDurationSec={pb.duration}
              playTimeRef={playTimeRef}
              onStageReady={(s) => {
                stageRef.current = s
              }}
            />
            {subzoneWarning && <div className="warn-banner">{t('canvas.subtitleZoneWarn')}</div>}
          </main>
        </div>
        {timelineOpen && (
          <TimelineBar
            segments={project.layout.timeline?.segments ?? []}
            durationSec={pb.duration}
            currentT={pb.currentTime}
            selectedSegmentId={edit.segId}
            onSeek={seekWithClear}
            onSelectSegment={project.setEditSegment}
            onKfSeek={kfSeek}
            onSplitAt={(t) => project.splitSegment(t, pb.duration)}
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
    </div>
  )
}

export default App
