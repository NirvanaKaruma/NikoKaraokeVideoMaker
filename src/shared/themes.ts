import { lastFrameTime } from './frameTime'
import {
  DEFAULT_LAYOUT,
  type NormRect,
  type SceneLayout,
  type ProjectLayout,
  type TextLayerConfig,
  type VisualizerConfig
} from './layout'

export const THEME_IDS = ['orbit', 'dusk', 'ocean', 'clock', 'neon', 'snow'] as const
export type ThemeId = (typeof THEME_IDS)[number]
export interface ThemeSettings {
  id: ThemeId
  variant: number
  caption: string
  accent: string
  speed: number
  density: number
  seed: number
  decoration: number
  useArtwork: boolean
  spectrum: 'classic' | 'light' | 'wave' | 'meter' | 'wings'
  baseline: number
  edgeFade: number
  reflection: number
  falloff: number
  glow: number
  progress: boolean
  start: number
  end: number
  y: number
  thickness: number
  ticks: number
  halo: number
  track: string
}
type Palette = [hue: number, accent: string, left: string, middle: string, right: string]
export const PALETTES: Record<ThemeId, Palette[]> = {
  orbit: [
    [0, '#ffdd9c', '#55ceff', '#be8aff', '#8deaff'],
    [53, '#ffc0e4', '#a18aff', '#fc96d8', '#8fbfff'],
    [-50, '#fff0b5', '#58f7d8', '#7ccaff', '#84ffe2'],
    [135, '#ffe47a', '#ff9338', '#ffe7ba', '#ff8d8a']
  ],
  dusk: [
    [0, '#ffe4b1', '#ff9264', '#fff6cb', '#ffad86'],
    [-38, '#ffdae9', '#ff90b6', '#fff3ff', '#ffbaea'],
    [33, '#fff8cd', '#ffce73', '#ffffec', '#ffbc9e'],
    [-107, '#e8dcff', '#93adff', '#f3e8ff', '#aa87ff']
  ],
  ocean: [
    [0, '#affff4', '#44e3e8', '#dcfff5', '#56dcff'],
    [38, '#c7d8ff', '#5ba7ff', '#f1f6ff', '#84b0ff'],
    [-35, '#fff5be', '#6df4b0', '#f9fff7', '#72e6b4'],
    [92, '#f5d6ff', '#be8eff', '#fff5fe', '#da96ff']
  ],
  clock: [
    [0, '#ffda86', '#e68c36', '#fff5b5', '#efbb57'],
    [63, '#c6dfff', '#78b6ff', '#f5f8ff', '#acbfff'],
    [149, '#ffc2c0', '#de868e', '#ffecd3', '#f5a691'],
    [-100, '#fff1c4', '#d5945e', '#fff6bf', '#f3ab6b']
  ],
  neon: [
    [0, '#54ecff', '#00eaff', '#ac66ff', '#ff289c'],
    [-85, '#97ff81', '#a5ff58', '#16ffff', '#4199ff'],
    [56, '#ff83df', '#f345ff', '#ff3984', '#ffba59'],
    [142, '#ffe362', '#ff573d', '#ffe98e', '#9aff42']
  ],
  snow: [
    [0, '#ac7729', '#4675ac', '#7faacc', '#3f679b'],
    [60, '#735691', '#6460a8', '#b8a2d9', '#69539e'],
    [-45, '#406b65', '#337874', '#85b5b1', '#277375'],
    [156, '#91552d', '#a25c3d', '#c69a73', '#904d40']
  ]
}
const rect = (x: number, y: number, w: number, h: number): NormRect => ({ x, y, w, h })
const square = (x: number, y: number, h: number): NormRect => rect(x, y, (h * 9) / 16, h)
const compositions = {
  orbit: {
    caption: 'STELLAR ORBIT',
    cover: square(0.05, 0.073, 0.53),
    title: rect(0.412, 0.146, 0.52, 0.131),
    artist: rect(0.414, 0.287, 0.511, 0.058),
    viz: rect(0.406, 0.366, 0.531, 0.157),
    y: 0.56
  },
  dusk: {
    caption: 'AFTERGLOW',
    cover: square(0.667, 0.069, 0.478),
    title: rect(0.084, 0.115, 0.494, 0.128),
    artist: rect(0.09, 0.256, 0.47, 0.055),
    viz: rect(0.08, 0.322, 0.485, 0.15),
    y: 0.501
  },
  ocean: {
    caption: 'PELAGIC ECHO',
    cover: rect(0.481, 0.075, 0.512, 0.506),
    title: rect(0.067, 0.139, 0.398, 0.12),
    artist: rect(0.071, 0.272, 0.375, 0.052),
    viz: rect(0.045, 0.34, 0.433, 0.157),
    y: 0.539
  },
  clock: {
    caption: 'ASTRAL CLOCK',
    cover: square(0.646, 0.165, 0.329),
    title: rect(0.053, 0.139, 0.474, 0.118),
    artist: rect(0.06, 0.271, 0.46, 0.059),
    viz: rect(0.064, 0.342, 0.452, 0.157),
    y: 0.55
  },
  neon: {
    caption: 'NEON DRIVE',
    cover: square(0.052, 0.07, 0.53),
    title: rect(0.414, 0.125, 0.526, 0.139),
    artist: rect(0.42, 0.283, 0.501, 0.056),
    viz: rect(0.413, 0.358, 0.528, 0.16),
    y: 0.564
  },
  snow: {
    caption: 'WINTER GLOW',
    cover: square(0.415625, 0.043, 0.3),
    title: rect(0.174, 0.402, 0.652, 0.093),
    artist: rect(0.184, 0.504, 0.632, 0.045),
    viz: rect(0.061, 0.156, 0.878, 0.145),
    y: 0.593
  }
}

function settings(id: ThemeId, variant: number): ThemeSettings {
  const { caption, y, viz } = compositions[id]
  return {
    id,
    variant,
    caption,
    accent: PALETTES[id][variant][1],
    speed: 1,
    density: 0.56,
    seed: 1337,
    decoration: 1,
    useArtwork: id === 'ocean',
    spectrum: id === 'snow' ? 'wings' : id === 'ocean' ? 'wave' : id === 'neon' ? 'meter' : 'light',
    baseline: 0.037,
    edgeFade: 0.12,
    reflection: id === 'neon' ? 0.3 : 0.56,
    falloff: 0.46,
    glow: id === 'neon' ? 0.85 : 0.43,
    progress: true,
    start: id === 'snow' ? 0.22 : viz.x,
    end: id === 'snow' ? 0.78 : viz.x + viz.w,
    y,
    thickness: id === 'neon' ? 3 : 1.7,
    ticks: id === 'dusk' ? 7 : id === 'clock' ? 24 : 0,
    halo: 0.83,
    track: id === 'snow' ? '#415f87' : '#ffffff'
  }
}

export function restoreTheme(value: unknown): ThemeSettings | undefined {
  if (!value || typeof value !== 'object') return
  const raw = value as Partial<ThemeSettings>
  if (!raw.id || !THEME_IDS.includes(raw.id)) return
  const t = settings(raw.id, [0, 1, 2, 3].includes(raw.variant ?? -1) ? raw.variant! : 0)
  const limits: Partial<Record<keyof ThemeSettings, number>> = {
    speed: 3,
    seed: 99999,
    ticks: 120,
    thickness: 12
  }
  for (const key of Object.keys(t) as (keyof ThemeSettings)[]) {
    const v = raw[key]
    if (key === 'variant' || key === 'id') continue
    if (typeof t[key] === 'number' && typeof v === 'number' && Number.isFinite(v)) {
      Object.assign(t, {
        [key]: Math.min(limits[key] ?? 1, Math.max(key === 'thickness' ? 0.5 : 0, v))
      })
    } else if (typeof t[key] === 'boolean' && typeof v === 'boolean') Object.assign(t, { [key]: v })
    else if (
      (key === 'track' || key === 'accent') &&
      typeof v === 'string' &&
      /^#[0-9a-f]{6}$/i.test(v)
    )
      t[key] = v
  }
  if (typeof raw.caption === 'string') t.caption = raw.caption.slice(0, 60)
  if (raw.spectrum && ['light', 'classic', 'wave', 'wings', 'meter'].includes(raw.spectrum))
    t.spectrum = raw.spectrum
  return t
}

type Typography = Omit<TextLayerConfig, 'text'>
type SpectrumDesign = Omit<VisualizerConfig, 'bpm' | 'beatIntervalSec' | 'beatLeadSec' | 'offsetMs'>
export interface ThemeTemplate extends Pick<SceneLayout, 'background' | 'mainImage' | 'lyricZone'> {
  theme?: ThemeSettings
  songTitle: Typography
  artist: Typography
  visualizer: SpectrumDesign
}

export function captureTheme(scene: SceneLayout): ThemeTemplate {
  const typography = ({ rect, style, entry }: TextLayerConfig): Typography => ({
    rect,
    style,
    entry
  })
  const v = scene.visualizer
  const visualizer: SpectrumDesign = {
    style: v.style,
    rect: v.rect,
    barCount: v.barCount,
    freqMin: v.freqMin,
    freqMax: v.freqMax,
    barWidthRatio: v.barWidthRatio,
    gapRatio: v.gapRatio,
    heightRatio: v.heightRatio,
    colors: v.colors,
    roundness: v.roundness,
    smoothing: v.smoothing,
    attack: v.attack,
    decay: v.decay,
    peakFall: v.peakFall,
    sensitivity: v.sensitivity,
    flowWave: v.flowWave
  }
  return structuredClone({
    theme: scene.theme,
    background: scene.background,
    mainImage: scene.mainImage,
    lyricZone: scene.lyricZone,
    songTitle: typography(scene.texts.songTitle),
    artist: typography(scene.texts.artist),
    visualizer
  })
}

export function colorTheme(template: ThemeTemplate, variant: number): ThemeTemplate {
  const t = template.theme
  if (!t || !PALETTES[t.id][variant]) return template
  const [, accent, ...colors] = PALETTES[t.id][variant]
  return {
    ...template,
    theme: { ...t, variant, accent },
    visualizer: { ...template.visualizer, colors }
  }
}

export function builtinTheme(id: ThemeId, variant = 0): ThemeTemplate {
  const { cover, title, artist, viz } = compositions[id]
  const theme = settings(id, 0)
  const isSnow = id === 'snow',
    isNeon = id === 'neon',
    isDusk = id === 'dusk'
  const center = isSnow || id === 'clock'
  const base = captureTheme(DEFAULT_LAYOUT)
  function typography(target: Typography, r: NormRect, heading: boolean): Typography {
    return {
      ...target,
      rect: r,
      style: {
        ...target.style,
        fontFamily: isNeon
          ? '"Arial Black", "Microsoft YaHei", sans-serif'
          : isDusk && heading
            ? 'KaiTi, STKaiti, "Yu Mincho", serif'
            : '"Yu Mincho", SimSun, "Noto Serif CJK SC", serif',
        fontSize: r.h * (heading ? 0.87 : 0.78),
        italic: isNeon || (!heading && (isDusk || id === 'ocean')),
        bold: heading && (isNeon || isDusk || id === 'orbit' || id === 'clock'),
        align: center ? 'center' : 'left',
        color: isSnow
          ? '#193559'
          : isDusk
            ? '#fff2df'
            : id === 'clock'
              ? '#ffedbb'
              : isNeon && !heading
                ? '#71f5ff'
                : '#f8fcff',
        glowColor: isSnow ? '#ffffff' : isNeon ? '#162a79' : '#03132c',
        glowBlur: 0.009,
        strokeWidth: 0,
        autoFit: true,
        letterSpacing: isNeon ? 0.036 : heading ? 0.116 : 0.175,
        lineHeight: 1.06
      }
    }
  }
  base.theme = theme
  base.background = {
    ...base.background,
    imageSource: 'theme',
    color: isSnow ? '#d7ebfc' : '#070d22',
    blur: 0,
    dimOpacity: isSnow ? 0 : isDusk ? 0.13 : isNeon ? 0.19 : 0.06,
    fx: { ...base.background.fx, kenBurns: isDusk ? 0 : 0.035, kenBurnsDuration: 42 }
  }
  base.mainImage = {
    ...base.mainImage,
    rect: { ...cover },
    fillMode: 'contain'
  }
  base.songTitle = typography(base.songTitle, { ...title }, true)
  base.artist = typography(base.artist, { ...artist }, false)
  base.visualizer = {
    ...base.visualizer,
    rect: { ...viz },
    barCount: 120,
    sensitivity: 9,
    freqMax: 12500,
    barWidthRatio: isNeon ? 0.78 : 0.52,
    gapRatio: isNeon ? 0.22 : 0.48,
    peakFall: isNeon ? 0.021 : 0
  }
  base.lyricZone = {
    enabled: true,
    guides: true,
    lines: 2,
    height: 0.36,
    dim: isSnow ? 0 : 0.18,
    attenuation: 0.85
  }
  return colorTheme(base, variant)
}

export function installTheme(layout: ProjectLayout, template: ThemeTemplate | null): ProjectLayout {
  const next = template ? structuredClone(template) : captureTheme(DEFAULT_LAYOUT)
  const { theme, mainImage, background, lyricZone, songTitle, artist } = next
  const { bpm, beatIntervalSec, beatLeadSec, offsetMs } = layout.visualizer
  return {
    ...layout,
    theme,
    mainImage,
    background,
    lyricZone,
    texts: {
      ...layout.texts,
      songTitle: { ...songTitle, text: layout.texts.songTitle.text },
      artist: { ...artist, text: layout.texts.artist.text }
    },
    visualizer: { ...next.visualizer, bpm, beatIntervalSec, beatLeadSec, offsetMs }
  }
}

/** Progress follows the source audio, independent of FFT offset, tempo and cuts. */
export function songProgress(audioSec: number, duration: number, fps: number, lead = 0): number {
  if (!(audioSec > 0) || !(duration > 0)) return 0
  const rate = Math.max(1, fps)
  const lastFrame = lastFrameTime(duration, lead, rate)
  return audioSec + lead >= lastFrame - 1e-7 ? 1 : Math.min(1, audioSec / duration)
}
