import { segmentAt } from '@shared/timeline'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  builtinTheme,
  captureTheme,
  colorTheme,
  PALETTES,
  restoreTheme,
  THEME_IDS,
  type ThemeId,
  type ThemeTemplate,
  type ThemeSettings
} from '@shared/themes'
import { normToPixel } from '@shared/layout'
import type { ProjectController } from '../../hooks/projectTypes'
import { useLocale } from '../../hooks/useLocale'
import { DeferredSlider } from '../DeferredSlider'
import { useThemeArt } from '../scene/themeArt'
import { drawThemeSpectrum } from '../scene/themeSpectrum'
import { drawFrame, drawProgress } from '../scene/themeShapes'
import { drawAtmosphere } from '../scene/themeAtmosphere'

type Preview = (value: ThemeTemplate | null) => void
interface Props {
  project: ProjectController
  target: string
  time: number
  onTarget: (id: string | null) => void
  preview: Preview
  samples: boolean
  showSamples: (show: boolean) => void
}

function ThemeTile({
  id,
  active,
  apply,
  preview
}: {
  id: ThemeId
  active: boolean
  apply: (v: ThemeTemplate) => void
  preview: Preview
}): React.JSX.Element {
  const { t } = useLocale()
  const ref = useRef<HTMLCanvasElement>(null)
  const style = useMemo(() => builtinTheme(id), [id])
  const art = useThemeArt(style.theme)
  const [moving, setMoving] = useState(false)
  useEffect(() => {
    const c = ref.current?.getContext('2d')
    if (!c || !art) return
    const theme = style.theme!
    const size = { width: 1920, height: 1080 }
    const box = normToPixel(style.mainImage.rect, size)
    const v = normToPixel(style.visualizer.rect, size)
    let animation = 0,
      last = -100
    const paint = (now: number): void => {
      if (moving) animation = requestAnimationFrame(paint)
      if (now - last < 55) return
      last = now
      const time = now / 1000
      c.save()
      c.scale(0.2, 0.2)
      c.drawImage(art.plate, 0, 0, 1920, 1080)
      drawAtmosphere(c, theme, time, 0.33)
      const bars = Array.from(
        { length: 120 },
        (_, i) => 0.24 + 0.62 * Math.sin(i * 0.17 + time * 4) ** 2 * Math.cos(i * 5 + time) ** 2
      )
      drawFrame(c, style, theme, time, bars)
      c.drawImage(art.whale ?? art.sleeve, box.x, box.y, box.w, box.h)
      const name = normToPixel(style.songTitle.rect, size)
      c.fillStyle = style.songTitle.style.color
      c.textAlign = style.songTitle.style.align
      c.font = 'bold 57px Georgia'
      c.fillText(
        theme.caption,
        name.x + (c.textAlign === 'center' ? name.w / 2 : 0),
        name.y + 64,
        name.w
      )
      drawProgress(c, theme, (0.33 + time / 15) % 1)
      c.translate(v.x, v.y)
      drawThemeSpectrum(c, theme, style.visualizer, bars, v.w, v.h, time)
      c.restore()
    }
    paint(0)
    return () => cancelAnimationFrame(animation)
  }, [art, style, moving])
  return (
    <button
      type="button"
      data-theme={id}
      className="mini-btn theme-tile"
      aria-pressed={active}
      onMouseEnter={() => {
        setMoving(true)
        preview(style)
      }}
      onMouseLeave={() => {
        setMoving(false)
        preview(null)
      }}
      onClick={() => {
        preview(null)
        apply(style)
      }}
    >
      <canvas ref={ref} width={384} height={216} aria-hidden />
      <span>{t(`themes.${id}`)}</span>
    </button>
  )
}

type Saved = { name: string; style: ThemeTemplate }
const key = 'niko.theme-library.v1'
function library(): Saved[] {
  try {
    const list: Saved[] = JSON.parse(localStorage.getItem(key) ?? '[]')
    return list
      .filter(
        ({ name, style }) =>
          typeof name === 'string' &&
          style?.mainImage?.rect &&
          style?.background?.fx &&
          style?.lyricZone &&
          style?.artist?.style &&
          style?.songTitle?.style &&
          Array.isArray(style?.visualizer?.colors) &&
          (!style.theme || restoreTheme(style.theme))
      )
      .map(({ name, style }) => ({ name, style: { ...style, theme: restoreTheme(style.theme) } }))
  } catch {
    return []
  }
}

function MyThemes({ project, preview }: Pick<Props, 'project' | 'preview'>): React.JSX.Element {
  const { t } = useLocale()
  const [list, setList] = useState(library)
  const [name, setName] = useState('')
  const [deleting, setDeleting] = useState('')
  const [error, setError] = useState('')
  const save = (next: Saved[]): void => {
    try {
      localStorage.setItem(key, JSON.stringify(next))
      setList(next)
      setError('')
      setName('')
      setDeleting('')
      preview(null)
    } catch {
      setError(t('themes.failed'))
    }
  }
  return (
    <div className="theme-library">
      <h3>{t('themes.personal')}</h3>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim()) return
          if (list.some((item) => item.name === name.trim())) {
            setError(t('themes.exists'))
            return
          }
          save([...list, { name: name.trim(), style: captureTheme(project.view) }])
        }}
      >
        <input
          type="text"
          placeholder={t('themes.name')}
          aria-label={t('themes.name')}
          maxLength={64}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError('')
          }}
        />
        <button className="mini-btn" type="submit" disabled={!name.trim()}>
          {t('themes.save')}
        </button>
      </form>
      {error && <div role="alert">{error}</div>}
      {list.map((item) => (
        <div key={item.name} className="theme-library-row">
          <button
            className="mini-btn"
            type="button"
            onMouseEnter={() => preview(item.style)}
            onMouseLeave={() => preview(null)}
            onClick={() => {
              preview(null)
              project.applyTheme(item.style)
            }}
          >
            {item.name}
          </button>
          <button
            type="button"
            className="mini-btn danger"
            onBlur={() => setDeleting('')}
            onClick={() =>
              deleting === item.name
                ? save(list.filter((other) => item !== other))
                : setDeleting(item.name)
            }
          >
            {t(deleting === item.name ? 'themes.confirm' : 'themes.remove')}
          </button>
        </div>
      ))}
      <p className="theme-note">{t('themes.privacy')}</p>
    </div>
  )
}

export function ThemePanel({
  project,
  target,
  time,
  onTarget,
  preview,
  samples,
  showSamples
}: Props): React.JSX.Element {
  const { t } = useLocale()
  const { theme, visualizer, lyricZone } = project.view
  const timeline = project.layout.timeline
  const active = segmentAt(timeline, time)
  const differentTarget =
    active?.id !== project.editSegId && !!(active?.layout || project.editSegId)
  const activeName = active
    ? t('timeline.editSegment', { i: timeline.segments.indexOf(active) + 1 })
    : t('timeline.editGlobal')
  const change = project.updateTheme
  useEffect(
    () => () => {
      preview(null)
      showSamples(false)
    },
    [preview, showSamples]
  )
  const slider = (field: keyof ThemeSettings, max = 1, step = 0.01, min = 0): React.JSX.Element => (
    <DeferredSlider
      value={theme![field] as number}
      min={min}
      max={max}
      step={step}
      label={() => t(`themes.${field}`)}
      previewPath={'theme.' + field}
      onCommit={(v) => change({ [field]: v })}
    />
  )
  const color = (field: 'accent' | 'track'): React.JSX.Element => (
    <label className="field">
      <span>{t(`themes.${field}`)}</span>
      <input
        type="color"
        value={theme![field]}
        onChange={(e) => change({ [field]: e.target.value })}
      />
    </label>
  )
  return (
    <section className="panel-section theme-panel">
      <h2>{t('themes.title')}</h2>
      <p className="theme-note">{t('themes.hint', { target })}</p>
      {differentTarget && (
        <div className="theme-row theme-target">
          <span className="theme-note">{t('themes.visible', { name: activeName })}</span>
          <button type="button" className="mini-btn" onClick={() => onTarget(active?.id ?? null)}>
            {t('themes.follow')}
          </button>
        </div>
      )}
      <div className="theme-grid">
        {THEME_IDS.map((id) => (
          <ThemeTile
            key={id}
            id={id}
            active={theme?.id === id}
            apply={project.applyTheme}
            preview={preview}
          />
        ))}
      </div>
      {theme && (
        <>
          <div className="theme-row">
            <strong>{t(`themes.${theme.id}`)}</strong>
            <button className="mini-btn" type="button" onClick={() => project.applyTheme(null)}>
              {t('themes.reset')}
            </button>
          </div>
          <div className="theme-colors">
            {PALETTES[theme.id].map((p, i) => (
              <button
                type="button"
                key={i}
                aria-label={t('themes.palette') + ' ' + (i + 1)}
                className="mini-btn"
                aria-pressed={theme.variant === i}
                onClick={() => project.applyTheme(colorTheme(captureTheme(project.view), i))}
              >
                <span
                  style={{ background: 'linear-gradient(110deg,' + p.slice(2).join(',') + ')' }}
                />
              </button>
            ))}
          </div>
          <label className="check-row">
            <input
              type="checkbox"
              checked={theme.useArtwork}
              onChange={(e) => change({ useArtwork: e.target.checked })}
            />
            {t('themes.artwork')}
          </label>
          <button
            type="button"
            className="mini-btn"
            onClick={() => {
              if (
                !samples &&
                (!lyricZone.enabled ||
                  !lyricZone.guides ||
                  lyricZone.lines !== 2 ||
                  lyricZone.height < 0.36)
              )
                project.updateLyricZone({ enabled: true, guides: true, lines: 2, height: 0.36 })
              showSamples(!samples)
            }}
          >
            {t(samples ? 'themes.lyricsOff' : 'themes.lyrics')}
          </button>
          {project.layout.timeline.segments.length > 0 && (
            <button
              type="button"
              className="mini-btn"
              onClick={() => project.applyThemeToAll(captureTheme(project.view))}
            >
              {t('themes.toAll')}
            </button>
          )}
          <details open>
            <summary>{t('themes.scene')}</summary>
            <label className="field">
              <span>{t('themes.caption')}</span>
              <input
                type="text"
                value={theme.caption}
                maxLength={60}
                onChange={(e) => change({ caption: e.target.value })}
              />
            </label>
            {color('accent')}
            {slider('speed', 3, 0.05)}
            {slider('decoration')}
            {slider('density')}
            {slider('seed', 99999, 1)}
          </details>
          <details>
            <summary>{t('themes.spectrum')}</summary>
            {visualizer.style !== 'bars' && <p className="theme-note">{t('themes.classicHint')}</p>}
            <label className="field">
              <span>{t('themes.spectrum')}</span>
              <select
                value={visualizer.style === 'bars' ? theme.spectrum : ''}
                onChange={(e) => {
                  const template = captureTheme(project.view)
                  template.visualizer.style = 'bars'
                  template.theme!.spectrum = e.target.value as ThemeSettings['spectrum']
                  project.applyTheme(template)
                }}
              >
                {visualizer.style !== 'bars' && (
                  <option value="" disabled>
                    {visualizer.style}
                  </option>
                )}
                {['classic', 'light', 'wave', 'meter', 'wings'].map((id) => (
                  <option key={id} value={id}>
                    {t(`themes.${id}`)}
                  </option>
                ))}
              </select>
            </label>
            {theme.spectrum !== 'classic' && visualizer.style === 'bars' && (
              <>
                {slider('baseline')}
                {slider('edgeFade')}
                {slider('reflection')}
                {slider('falloff')}
                {slider('glow')}
              </>
            )}
          </details>
          <details>
            <summary>{t('themes.progress')}</summary>
            <label className="check-row">
              <input
                type="checkbox"
                checked={theme.progress}
                onChange={(e) => change({ progress: e.target.checked })}
              />
              {t('themes.enable')}
            </label>
            {theme.progress && (
              <>
                {color('track')}
                {slider('start')}
                {slider('end')}
                {slider('y')}
                {slider('thickness', 12, 0.1, 0.5)}
                {slider('ticks', 120, 1)}
                {slider('halo')}
              </>
            )}
          </details>
        </>
      )}
      <MyThemes project={project} preview={preview} />
    </section>
  )
}
