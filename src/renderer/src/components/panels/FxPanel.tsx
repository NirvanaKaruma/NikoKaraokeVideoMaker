import { PARTICLE_OPTIONS, ENTRY_TYPES } from '@shared/keyframeCatalog'
import { EffectPreview } from '../effectPreview'
import { useState, useContext } from 'react'
import type {
  LyricZone,
  AudioEngineConfig,
  BackgroundConfig,
  BeatFxConfig,
  CanvasFxConfig,
  IntroOutroConfig,
  MainImageConfig,
  ParticlePreset,
  TextLayerConfig,
  VisualizerConfig
} from '@shared/layout'
import type { EntryStyle } from '@shared/fx'
import { useLocale } from '../../hooks/useLocale'
import { DeferredSlider } from '../DeferredSlider'
import { CANVAS_FX_TYPES, type CanvasFxItem, type CanvasFxType } from '@shared/layout'

/** 生成新特效 id（预置五项固定 id 之外；随机后缀防碰撞） */
function newFxId(type: CanvasFxType, effects: Record<string, CanvasFxItem>): string {
  let id = 'fx-' + type
  while (effects[id]) id += '-' + Math.random().toString(36).slice(2, 5)
  return id
}

export interface FxPanelProps {
  backgroundFx: BackgroundConfig['fx']
  imageFx: MainImageConfig['fx']
  songTitleEntry: TextLayerConfig['entry']
  artistEntry: TextLayerConfig['entry']
  lyricZone: LyricZone
  onLyricZoneChange: (patch: Partial<LyricZone>) => void
  canvasFx: CanvasFxConfig
  introOutro: IntroOutroConfig
  /** P3b 关键帧菱形入口（可选项=未接线时隐藏） */
  kfOps?: {
    hasKeyframe: (path: string) => boolean
    addKeyframeAt: (path: string) => void
  }
  beat: BeatFxConfig
  visualizer: VisualizerConfig
  /** 音频工程（0.7.0）：前导留白 / 淡入淡出（仅作用导出） */
  audio: AudioEngineConfig
  onBgFxChange: (p: Partial<BackgroundConfig['fx']>) => void
  onImageFxChange: (p: Partial<MainImageConfig['fx']>) => void
  onSongTitleEntryChange: (p: Partial<TextLayerConfig['entry']>) => void
  onArtistEntryChange: (p: Partial<TextLayerConfig['entry']>) => void
  onCanvasFxChange: (p: Partial<CanvasFxConfig>, strengthId?: string | null) => void
  onIntroOutroChange: (p: Partial<IntroOutroConfig>) => void
  onAudioChange: (p: Partial<AudioEngineConfig>) => void
  onBeatFxChange: (p: Partial<BeatFxConfig>) => void
  onVisualizerChange: (p: Partial<VisualizerConfig>) => void
  /** 1.2.0 音乐起点检测（返回前奏空白秒；无音频 → 0）；undefined = 未接线（按钮禁用） */
  onDetectMusicStart?: () => number
}

/** 自由正数输入（BPM / 周期秒：不做范围限制，仅校验 >0 且有限；空串=null 关闭） */
function FreeNumberField({
  label,
  value,
  placeholder,
  onCommit
}: {
  label: string
  value: number | null
  placeholder: string
  onCommit: (v: number | null) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState<string>(value == null ? '' : String(value))
  // 值同步：外部（段落/关键帧切换）更新时刷新显示（渲染期调整模式，避免陈旧值误导）
  const [prevValue, setPrevValue] = useState<number | null>(value)
  if (value !== prevValue) {
    setPrevValue(value)
    setDraft(value == null ? '' : String(value))
  }
  const commit = (): void => {
    const trimmed = draft.trim()
    if (trimmed === '') {
      onCommit(null)
      return
    }
    const n = Number(trimmed)
    if (Number.isFinite(n) && n > 0) {
      onCommit(n)
    } else {
      setDraft(value == null ? '' : String(value)) // 非法输入回退
    }
  }
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        step="any"
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
        }}
      />
    </label>
  )
}

const MASKS: { value: MainImageConfig['fx']['mask']; labelKey: string }[] = [
  { value: 'none', labelKey: 'fx.img.maskNone' },
  { value: 'circle', labelKey: 'fx.img.maskCircle' },
  { value: 'star', labelKey: 'fx.img.maskStar' }
]

export function EntryBlock({
  prefix,
  title,
  entry,
  onChange
}: {
  prefix: string
  title: string
  entry: TextLayerConfig['entry']
  onChange: (p: Partial<TextLayerConfig['entry']>) => void
}): React.JSX.Element {
  const { t } = useLocale()
  return (
    <div className="field">
      <span>{title}</span>
      <select value={entry.type} onChange={(e) => onChange({ type: e.target.value as EntryStyle })}>
        {ENTRY_TYPES.map((o) => (
          <option key={o.value} value={o.value}>
            {t(o.labelKey)}
          </option>
        ))}
      </select>
      <DeferredSlider
        label={(v) => t('fx.entry.durationSec', { v: Math.round(v * 10) / 10 })}
        previewPath={prefix + '.durationSec'}
        value={entry.durationSec}
        min={0.3}
        max={5}
        step={0.1}
        onCommit={(v) => onChange({ durationSec: v })}
      />
      <DeferredSlider
        label={(v) => t('fx.entry.delaySec', { v: Math.round(v * 10) / 10 })}
        previewPath={prefix + '.delaySec'}
        value={entry.delaySec}
        min={0}
        max={5}
        step={0.1}
        onCommit={(v) => onChange({ delaySec: v })}
      />
    </div>
  )
}

const SUBTABS: { id: 'motion' | 'music' | 'canvas' | 'proj'; labelKey: string }[] = [
  { id: 'motion', labelKey: 'fx.subMotion' },
  { id: 'music', labelKey: 'fx.subMusic' },
  { id: 'canvas', labelKey: 'fx.subCanvas' },
  { id: 'proj', labelKey: 'fx.subProj' }
]

/** 动效面板（0.5.0）：背景 / 主图 / 文本入场 / 全局后期 / 片头片尾（全部默认关闭）——
 * 内容较多 → 二级选项卡分栏（画面动效 / 音乐响应 / 后期特效 / 片头片尾与音频） */
export function FxPanel(props: FxPanelProps): React.JSX.Element {
  const { t } = useLocale()
  const {
    backgroundFx,
    imageFx,
    canvasFx,
    introOutro,
    beat,
    visualizer,
    audio,
    lyricZone: zone,
    onLyricZoneChange: setZone
  } = props
  const preview = useContext(EffectPreview)
  const muted = preview?.muted.has('*')
  const [subTab, setSubTab] = useState<'motion' | 'music' | 'canvas' | 'proj'>('motion')
  return (
    <section className="panel-section">
      {preview && (
        <div className="fx-compare">
          <button
            type="button"
            className="mini-btn"
            aria-pressed={muted}
            onClick={() => preview.toggle('*')}
          >
            {muted ? t('fx.resumePreview') : t('fx.comparePreview')}
          </button>
          <p className="panel-note">{t('fx.previewHint')}</p>
        </div>
      )}
      <div className="fx-subtabs">
        {SUBTABS.map((s) => (
          <button
            key={s.id}
            type="button"
            className={'fx-subtab' + (subTab === s.id ? ' active' : '')}
            onClick={() => setSubTab(s.id)}
          >
            {t(s.labelKey)}
          </button>
        ))}
      </div>
      {subTab === 'motion' && (
        <>
          <h2>{t('fx.bgTitle')}</h2>
          <DeferredSlider
            label={(v) => t('fx.bg.kenBurns', { v: Math.round(v * 100) })}
            unitScale={100}
            previewPath="background.fx.kenBurns"
            value={backgroundFx.kenBurns}
            min={0}
            max={1}
            step={0.01}
            kfPath="background.fx.kenBurns"
            kfHas={props.kfOps?.hasKeyframe('background.fx.kenBurns')}
            onKfAdd={props.kfOps?.addKeyframeAt}
            onCommit={(v) => props.onBgFxChange({ kenBurns: v })}
          />
          <DeferredSlider
            label={(v) => t('fx.bg.kenBurnsDuration', { v: Math.round(v) })}
            previewPath="background.fx.kenBurnsDuration"
            value={backgroundFx.kenBurnsDuration}
            min={5}
            max={120}
            step={1}
            onCommit={(v) => props.onBgFxChange({ kenBurnsDuration: Math.round(v) })}
          />
          <DeferredSlider
            label={(v) => t('fx.bg.bassBrightness', { v: Math.round(v * 100) })}
            unitScale={100}
            previewPath="background.fx.bassBrightness"
            value={backgroundFx.bassBrightness}
            min={0}
            max={1}
            step={0.01}
            onCommit={(v) => props.onBgFxChange({ bassBrightness: v })}
          />
          <DeferredSlider
            label={(v) => t('fx.bg.bassHue', { v: Math.round(v * 100) })}
            unitScale={100}
            previewPath="background.fx.bassHue"
            value={backgroundFx.bassHue}
            min={0}
            max={1}
            step={0.01}
            onCommit={(v) => props.onBgFxChange({ bassHue: v })}
          />

          <h2>{t('fx.imgTitle')}</h2>
          <DeferredSlider
            label={(v) => t('fx.img.breathe', { v: Math.round(v * 100) })}
            unitScale={100}
            previewPath="mainImage.fx.breathe"
            value={imageFx.breathe}
            min={0}
            max={1}
            step={0.01}
            kfPath="mainImage.fx.breathe"
            kfHas={props.kfOps?.hasKeyframe('mainImage.fx.breathe')}
            onKfAdd={props.kfOps?.addKeyframeAt}
            onCommit={(v) => props.onImageFxChange({ breathe: v })}
          />
          <DeferredSlider
            label={(v) => t('fx.img.breathePeriod', { v: Math.round(v * 10) / 10 })}
            previewPath="mainImage.fx.breathePeriod"
            value={imageFx.breathePeriod}
            min={1}
            max={16}
            step={0.1}
            onCommit={(v) => props.onImageFxChange({ breathePeriod: v })}
          />
          <DeferredSlider
            label={(v) => t('fx.img.rotateDeg', { v: Math.round(v * 10) / 10 })}
            previewPath="mainImage.fx.rotateDeg"
            value={imageFx.rotateDeg}
            min={0}
            max={10}
            step={0.1}
            kfPath="mainImage.fx.rotateDeg"
            kfHas={props.kfOps?.hasKeyframe('mainImage.fx.rotateDeg')}
            onKfAdd={props.kfOps?.addKeyframeAt}
            onCommit={(v) => props.onImageFxChange({ rotateDeg: v })}
          />
          <DeferredSlider
            label={(v) => t('fx.img.glowPulse', { v: Math.round(v * 100) })}
            unitScale={100}
            previewPath="mainImage.fx.glowPulse"
            value={imageFx.glowPulse}
            min={0}
            max={1}
            step={0.01}
            kfPath="mainImage.fx.glowPulse"
            kfHas={props.kfOps?.hasKeyframe('mainImage.fx.glowPulse')}
            onKfAdd={props.kfOps?.addKeyframeAt}
            onCommit={(v) => props.onImageFxChange({ glowPulse: v })}
          />
          {(['neon', 'chase', 'spin', 'shockwave'] as const).map((key) => {
            const path = 'mainImage.fx.' + key
            const spin = key === 'spin'
            return (
              <DeferredSlider
                key={key}
                label={(v) =>
                  t(`fx.img.${key}`, { v: spin ? Math.round(v * 10) / 10 : Math.round(v * 100) })
                }
                previewPath={path}
                value={imageFx[key] ?? 0}
                min={spin ? -30 : 0}
                max={spin ? 30 : 1}
                step={spin ? 0.1 : 0.01}
                unitScale={spin ? 1 : 100}
                kfPath={path}
                kfHas={props.kfOps?.hasKeyframe(path)}
                onKfAdd={props.kfOps?.addKeyframeAt}
                onCommit={(v) => props.onImageFxChange({ [key]: v })}
              />
            )
          })}
          <label className="field">
            <span>{t('fx.img.mask')}</span>
            <select
              value={imageFx.mask}
              onChange={(e) =>
                props.onImageFxChange({ mask: e.target.value as MainImageConfig['fx']['mask'] })
              }
            >
              {MASKS.map((o) => (
                <option key={o.value} value={o.value}>
                  {t(o.labelKey)}
                </option>
              ))}
            </select>
          </label>
          <DeferredSlider
            label={(v) => t('fx.img.border', { v: Math.round(v * 100) })}
            unitScale={100}
            previewPath="mainImage.fx.border"
            value={imageFx.border}
            min={0}
            max={0.02}
            step={0.0005}
            onCommit={(v) => props.onImageFxChange({ border: v })}
          />
          <label className="field">
            <span>{t('fx.img.borderColor')}</span>
            <input
              type="color"
              value={imageFx.borderColor}
              onInput={(e) => props.onImageFxChange({ borderColor: e.currentTarget.value })}
            />
          </label>

          <h2>{t('fx.entryTitle')}</h2>
          <EntryBlock
            title={t('textPanel.songTitle')}
            prefix="texts.songTitle.entry"
            entry={props.songTitleEntry}
            onChange={props.onSongTitleEntryChange}
          />
          <EntryBlock
            title={t('textPanel.artist')}
            prefix="texts.artist.entry"
            entry={props.artistEntry}
            onChange={props.onArtistEntryChange}
          />
        </>
      )}
      {subTab === 'canvas' && (
        <>
          <label className="lyric-toggle">
            <input
              type="checkbox"
              checked={zone.enabled}
              onChange={(e) => setZone({ enabled: e.target.checked })}
            />
            {t('fx.lyricTitle')}
          </label>
          {zone.enabled && (
            <>
              <label className="field">
                <span>{t('fx.lyricLines')}</span>
                <select
                  value={zone.lines === 2 && zone.height === 0.36 ? 'ruby' : zone.lines}
                  onChange={(e) => {
                    if (e.target.value === 'ruby') {
                      setZone({ lines: 2, height: 0.36 })
                      return
                    }
                    const lines = Number(e.target.value) as LyricZone['lines']
                    setZone({ lines, height: lines === 1 ? 0.14 : lines === 2 ? 0.24 : 0.36 })
                  }}
                >
                  {[1, 2, 3].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                  <option value="ruby">{t('fx.lyricRuby')}</option>
                </select>
              </label>
              <label className="lyric-toggle">
                <input
                  type="checkbox"
                  checked={zone.guides}
                  onChange={(e) => setZone({ guides: e.target.checked })}
                />
                {t('fx.lyricGuide')}
              </label>
              {(['height', 'dim', 'attenuation'] as const).map((key, i) => (
                <DeferredSlider
                  key={key}
                  label={(v) =>
                    t(['fx.lyricHeight', 'fx.lyricDim', 'fx.lyricAttenuation'][i]) +
                    ' ' +
                    Math.round(v * 100) +
                    '%'
                  }
                  previewPath={'lyricZone.' + key}
                  value={zone[key]}
                  unitScale={100}
                  min={key === 'height' ? 0.08 : 0}
                  max={key === 'height' ? 0.55 : 1}
                  step={0.01}
                  onCommit={(v) => setZone({ [key]: v })}
                />
              ))}
              <p className="panel-note">{t('fx.lyricHelp')}</p>
            </>
          )}
          <h2>{t('fx.canvasTitle')}</h2>
          {/* 1.2.0 特效列表：从全部类型添加 → 面板内调强度/移除（id 键控——关键帧路径稳定） */}
          <label className="field">
            <span>{t('fx.canvas.addEffect')}</span>
            <select
              value=""
              disabled={CANVAS_FX_TYPES.every((ty) =>
                Object.values(canvasFx.effects ?? {}).some((e) => e.type === ty)
              )}
              onChange={(e) => {
                const ty = e.currentTarget.value as CanvasFxType
                if (!ty) return
                const effects = { ...canvasFx.effects }
                const id = newFxId(ty, effects)
                effects[id] = {
                  type: ty,
                  strength: ['rgbSplit', 'glitch', 'bloom', 'shake'].includes(ty) ? 0.4 : 0
                }
                props.onCanvasFxChange({ effects }, null)
              }}
            >
              <option value="">{t('fx.canvas.chooseEffect')}</option>
              {CANVAS_FX_TYPES.filter(
                (ty) => !Object.values(canvasFx.effects ?? {}).some((e) => e.type === ty)
              ).map((ty) => (
                <option key={ty} value={ty}>
                  {t(`fx.effect.${ty}`)}
                </option>
              ))}
            </select>
          </label>
          {Object.keys(canvasFx.effects ?? {}).length === 0 && (
            <p className="panel-note">{t('fx.canvas.noEffects')}</p>
          )}
          {Object.entries(canvasFx.effects ?? {}).map(([id, item]) => {
            const path = 'canvasFx.effects.' + id + '.strength'
            const hidden = preview?.muted.has(path)
            return (
              <div key={id} className="fx-item-row">
                {preview && (
                  <button
                    className="fx-eye"
                    type="button"
                    title={t('fx.togglePreview')}
                    aria-label={t('fx.togglePreview') + ' · ' + t(`fx.effect.${item.type}`)}
                    aria-pressed={!hidden}
                    onClick={() => preview.toggle(path)}
                  >
                    {hidden ? '○' : '●'}
                  </button>
                )}
                <span className="fx-item-name">{t(`fx.effect.${item.type}`)}</span>
                <DeferredSlider
                  label={(v) => t('fx.canvas.strength', { v: Math.round(v * 100) })}
                  previewPath={path}
                  value={item.strength}
                  min={0}
                  max={1}
                  step={0.01}
                  unitScale={100}
                  onCommit={(v) =>
                    props.onCanvasFxChange(
                      {
                        effects: {
                          ...canvasFx.effects,
                          [id]: { ...item, strength: v }
                        }
                      },
                      id
                    )
                  }
                />
                <button
                  type="button"
                  className="mini-btn danger"
                  title={t('fx.canvas.removeEffect')}
                  onClick={() => {
                    const effects = { ...canvasFx.effects }
                    if (hidden) preview?.toggle(path)
                    delete effects[id]
                    props.onCanvasFxChange({ effects }, null)
                  }}
                >
                  ✕
                </button>
              </div>
            )
          })}
          <p className="panel-note">{t('fx.canvas.note')}</p>
        </>
      )}
      {subTab === 'proj' && (
        <>
          <h2>{t('fx.introTitle')}</h2>
          <DeferredSlider
            label={(v) => t('fx.introOutro.introFade', { v: Math.round(v * 10) / 10 })}
            previewPath="introOutro.introFade"
            value={introOutro.introFade}
            min={0}
            max={5}
            step={0.1}
            onCommit={(v) => props.onIntroOutroChange({ introFade: v })}
          />
          <DeferredSlider
            label={(v) => t('fx.introOutro.introTitleCard', { v: Math.round(v * 10) / 10 })}
            previewPath="introOutro.introTitleCard"
            value={introOutro.introTitleCard}
            min={0}
            max={10}
            step={0.1}
            onCommit={(v) => props.onIntroOutroChange({ introTitleCard: v })}
          />
          <DeferredSlider
            label={(v) => t('fx.introOutro.outroFade', { v: Math.round(v * 10) / 10 })}
            previewPath="introOutro.outroFade"
            value={introOutro.outroFade}
            min={0}
            max={5}
            step={0.1}
            onCommit={(v) => props.onIntroOutroChange({ outroFade: v })}
          />
          <label className="lyric-toggle">
            <input
              type="checkbox"
              checked={!!introOutro.finalComposite}
              onChange={(e) => props.onIntroOutroChange({ finalComposite: e.target.checked })}
            />
            {t('fx.introOutro.finalComposite')}
          </label>
          <p className="panel-note">{t('fx.introOutro.note')}</p>

          <h2>{t('fx.audioTitle')}</h2>
          <DeferredSlider
            label={(v) => t('fx.audio.leadMs', { v: Math.round(v) })}
            value={audio.leadMs}
            min={0}
            max={10000}
            step={100}
            onCommit={(v) => props.onAudioChange({ leadMs: Math.round(v) })}
          />
          <DeferredSlider
            label={(v) => t('fx.audio.fadeInSec', { v: Math.round(v * 10) / 10 })}
            value={audio.fadeInSec}
            min={0}
            max={10}
            step={0.1}
            onCommit={(v) => props.onAudioChange({ fadeInSec: v })}
          />
          <DeferredSlider
            label={(v) => t('fx.audio.fadeOutSec', { v: Math.round(v * 10) / 10 })}
            value={audio.fadeOutSec}
            min={0}
            max={10}
            step={0.1}
            onCommit={(v) => props.onAudioChange({ fadeOutSec: v })}
          />
        </>
      )}
      {subTab === 'music' && (
        <>
          <h2>{t('fx.beatTitle')}</h2>
          <FreeNumberField
            label={t('fx.beat.bpm')}
            value={visualizer.bpm}
            placeholder={t('fx.beat.bpmPlaceholder')}
            onCommit={(v) => props.onVisualizerChange({ bpm: v })}
          />
          <FreeNumberField
            label={t('fx.beat.interval')}
            value={visualizer.beatIntervalSec}
            placeholder={t('fx.beat.intervalPlaceholder')}
            onCommit={(v) => props.onVisualizerChange({ beatIntervalSec: v })}
          />
          <p className="panel-note">{t('fx.beat.note')}</p>
          {/* 1.2.0 节拍起点偏移：解决不同歌曲前奏空白导致踩点/闪光错位（自动检测 + 手动可调） */}
          <DeferredSlider
            label={(v) => t('fx.beat.beatLead', { v: Math.round(v * 10) / 10 })}
            previewPath="visualizer.beatLeadSec"
            value={visualizer.beatLeadSec ?? 0}
            min={0}
            max={20}
            step={0.1}
            onCommit={(v) => props.onVisualizerChange({ beatLeadSec: v })}
          />
          <div className="audio-row">
            <button
              type="button"
              className="mini-btn"
              disabled={!props.onDetectMusicStart}
              onClick={() => {
                const sec = props.onDetectMusicStart?.() ?? 0
                if (sec > 0) props.onVisualizerChange({ beatLeadSec: Math.round(sec * 10) / 10 })
              }}
            >
              {t('fx.beat.alignMusicStart')}
            </button>
          </div>
          <p className="panel-note">{t('fx.beat.beatLeadNote')}</p>
          {/* 无节拍源时粒子只有常速漂移、爆发不生效——提示需先设 BPM/周期（0.6.0 用户问"粒子爆发是什么"） */}
          {visualizer.bpm == null &&
            visualizer.beatIntervalSec == null &&
            (beat.particleDensity > 0 || beat.burst > 0) && (
              <p className="panel-note">{t('fx.beat.burstNote')}</p>
            )}
          <DeferredSlider
            label={(v) => t('fx.beat.pulse', { v: Math.round(v * 100) })}
            unitScale={100}
            previewPath="beat.pulse"
            value={beat.pulse}
            min={0}
            max={1}
            step={0.01}
            onCommit={(v) => props.onBeatFxChange({ pulse: v })}
          />
          <DeferredSlider
            label={(v) => t('fx.beat.burst', { v: Math.round(v * 100) })}
            unitScale={100}
            previewPath="beat.burst"
            value={beat.burst}
            min={0}
            max={1}
            step={0.01}
            onCommit={(v) => props.onBeatFxChange({ burst: v })}
          />
          <label className="field">
            <span>{t('fx.beat.particlePreset')}</span>
            <select
              value={beat.particlePreset}
              onChange={(e) =>
                props.onBeatFxChange({ particlePreset: e.target.value as ParticlePreset })
              }
            >
              {PARTICLE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {t(o.labelKey)}
                </option>
              ))}
            </select>
          </label>
          <DeferredSlider
            label={(v) => t('fx.beat.particleDensity', { v: Math.round(v * 100) })}
            unitScale={100}
            previewPath="beat.particleDensity"
            value={beat.particleDensity}
            min={0}
            max={1}
            step={0.01}
            onCommit={(v) => props.onBeatFxChange({ particleDensity: v })}
          />
        </>
      )}
    </section>
  )
}
