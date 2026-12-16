import type Konva from 'konva'
import { DEFAULT_LAYOUT } from '@shared/layout'
import { drawFrameOverlay } from '@shared/frameAudio'
import { t } from '@shared/i18n'
import type { ProjectController } from '../hooks/projectTypes'
import type { PlaybackApi } from '../hooks/useAudioPlayback'
import { countDiffPixels, waitForSmokeState, type VisualCheckItem } from './helpers'

/** 逐项验证画面，避免“枚举和菜单都有，但绘制遗漏”通过回归。 */
export async function checkExpressiveFx(
  project: React.RefObject<ProjectController>,
  playback: React.RefObject<PlaybackApi>,
  stage: Konva.Stage
): Promise<VisualCheckItem[]> {
  const checks: VisualCheckItem[] = []
  const record = (label: string, pass: boolean, detail: string): void => {
    checks.push({ label, pass, detail })
  }
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 360
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const scene = structuredClone(DEFAULT_LAYOUT)
  const render = (time: number): Uint8ClampedArray => {
    ctx.fillStyle = '#0f1928'
    ctx.fillRect(0, 0, 640, 360)
    ctx.fillStyle = '#ffffff'
    for (let x = 0; x < 640; x += 65) ctx.fillRect(x, 0, 26, 360)
    ctx.fillStyle = '#dc4257'
    ctx.fillRect(220, 45, 100, 310)
    drawFrameOverlay(ctx, scene, null, time)
    return ctx.getImageData(0, 0, 640, 360).data
  }
  const base = render(0.45)
  for (const type of ['rgbSplit', 'glitch', 'bloom', 'shake'] as const) {
    scene.canvasFx.effects = { test: { type, strength: 1 } }
    const frame = render(0.45)
    const pixels = countDiffPixels(base, frame)
    render(1.6)
    record(
      type,
      pixels > 80 && countDiffPixels(frame, render(0.45)) === 0,
      '同一时刻重绘，效果差异像素 ' + pixels
    )
  }
  scene.beat.particleDensity = 1
  scene.canvasFx.effects = {}
  for (const particle of ['rain', 'firefly', 'spark', 'dust'] as const) {
    scene.beat.particlePreset = particle
    const a = render(0.45)
    const diff = countDiffPixels(a, render(1.25))
    record(particle, diff > 30 && countDiffPixels(a, base) > 15, '运动差异像素 ' + diff)
  }
  scene.canvasFx.effects = { test: { type: 'rgbSplit', strength: 1 } }
  scene.lyricZone = { ...scene.lyricZone, enabled: true, attenuation: 1 }
  const protectedFrame = render(0.45)
  const bottom = 640 * 300 * 4
  const remaining = countDiffPixels(base.subarray(bottom), protectedFrame.subarray(bottom))
  scene.lyricZone.dim = 0.5
  const dim = render(0.45)[bottom]
  record(
    '歌词区局部保护',
    remaining === 0 && countDiffPixels(base, protectedFrame) > 100 && Math.abs(dim - 127) < 2,
    '底部差异 ' + remaining + '，压暗后白色通道 ' + dim
  )

  const nextDraw = (): Promise<void> =>
    new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  const seek = async (time: number): Promise<void> => {
    playback.current.seek(time)
    await nextDraw()
  }
  const snapshot = (name: string): Uint8ClampedArray => {
    const layer = stage.getLayers().find((item) => item.name() === name)!
    const c = layer.toCanvas({ pixelRatio: 0.5 })
    return c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
  }
  const p = project.current
  const initial = project.current.layout
  await seek(0.45)
  const plain = snapshot('songTitle')
  for (const type of ['blurIn', 'charFade', 'shine'] as const) {
    p.updateTextEntry('songTitle', { type, durationSec: 1.2 })
    await nextDraw()
    const diff = countDiffPixels(snapshot('songTitle'), plain)
    await seek(1.7)
    const restored = countDiffPixels(plain, snapshot('songTitle'))
    record(type, diff > 8 && restored === 0, '动画中差异 ' + diff + '，完成后差异 ' + restored)
    await seek(0.45)
  }
  p.updateTextEntry('songTitle', { type: 'none' })
  const original = snapshot('main')
  for (const key of ['neon', 'chase', 'spin', 'shockwave'] as const) {
    p.updateImageFx({ [key]: key === 'spin' ? 12 : 1 })
    await nextDraw()
    const a = snapshot('main')
    await seek(0.94)
    const diff = countDiffPixels(original, a)
    const movement = countDiffPixels(a, snapshot('main'))
    record(
      key,
      diff > 50 && (key === 'neon' || movement > 40),
      '初始差异 ' + diff + '，运动差异 ' + movement
    )
    p.updateImageFx({ [key]: 0 })
    await seek(0.45)
  }
  for (const style of ['mirror', 'neon', 'doubleRing'] as const) {
    p.updateVisualizer({ style })
    await seek(0.45)
    const a = snapshot('visualizer')
    await seek(1.45)
    const diff = countDiffPixels(a, snapshot('visualizer'))
    record('频谱 ' + style, diff > 10, '双音调切换，差异像素 ' + diff)
  }
  p.updateVisualizer({ style: initial.visualizer.style })
  p.updateLyricZone({ enabled: true, lines: 3 })
  await nextDraw()
  record(
    '辅助线仅在预览显示',
    document.querySelectorAll('.lyric-guide>div').length === 3 &&
      stage.find('.lyric-guide').length === 0,
    '三行参考线'
  )
  p.updateLyricZone(initial.lyricZone)
  const tab = Array.from(document.querySelectorAll<HTMLButtonElement>('.tab-bar .tab')).find(
    (b) => b.textContent === t('tabs.fx')
  )
  tab?.click()
  await nextDraw()
  const findSub = (key: string): HTMLButtonElement | undefined =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('.fx-subtab')).find(
      (b) => b.textContent === t(key)
    )
  findSub('fx.subCanvas')?.click()
  await nextDraw()
  p.updateLyricZone({ enabled: true, lines: 1, height: 0.14, dim: 0.45, attenuation: 0.7 })
  await nextDraw()
  const preset = Array.from(
    document.querySelectorAll<HTMLSelectElement>('.side-panel select')
  ).find((item) => item.querySelector('option[value="ruby"]'))
  if (preset) {
    preset.value = 'ruby'
    preset.dispatchEvent(new Event('change', { bubbles: true }))
    await nextDraw()
  }
  const zone = project.current.layout.lyricZone
  record(
    '双行带注音预设',
    zone.lines === 2 && zone.height === 0.36 && zone.dim === 0.45 && zone.attenuation === 0.7,
    JSON.stringify(zone)
  )
  p.updateLyricZone(initial.lyricZone)
  await nextDraw()
  const row = document.querySelector<HTMLElement>('.fx-item-row')
  const slider = row?.querySelector<HTMLInputElement>('input[type=range]')
  const overlay = document.querySelector<HTMLCanvasElement>('canvas.fx-overlay')!.getContext('2d')!
  const alpha = (): number => overlay.getImageData(5, 5, 1, 1).data[3]
  if (slider) {
    const strength = (): number => project.current.layout.canvasFx.effects.vignette.strength
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '0.8')
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    const live = await waitForSmokeState(() => alpha() > 0 && strength() === 0)
    slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    const committed = await waitForSmokeState(() => strength() === 0.8)
    row?.querySelector<HTMLButtonElement>('.fx-eye')?.click()
    const bypass = await waitForSmokeState(() => alpha() === 0 && strength() === 0.8)
    document.querySelector<HTMLButtonElement>('.fx-restore')?.click()
    const restored = await waitForSmokeState(() => alpha() > 0)
    row?.querySelector<HTMLButtonElement>('.fx-reset')?.click()
    const reset = await waitForSmokeState(() => alpha() === 0 && strength() === 0)
    record(
      '实时预览、单次提交、临时开关、恢复与重置',
      live && committed && bypass && restored && reset,
      [live, committed, bypass, restored, reset].join('/')
    )
  } else record('动效滑块', false, '未找到动效面板')
  p.updateBeatFx({ particlePreset: 'spark', particleDensity: 1 })
  p.updateIntroOutro({ introFade: 0.3, introTitleCard: 0.9, outroFade: 0.5, finalComposite: true })
  await nextDraw()
  await seek(0.1)
  const solid = (): boolean => stage.findOne('.fx-title-background')?.opacity() === 1
  const opening = solid()
  await seek(0.75)
  const card = solid()
  await seek(1.3)
  const gone = stage.findOne('.fx-title-background')?.opacity() === 0
  record(
    '黑场直接淡入独立标题卡，再露出主画面',
    opening && card && gone,
    [opening, card, gone].join('/')
  )
  await seek(playback.current.duration)
  const black = await waitForSmokeState(
    () => stage.findOne('.fx-black')?.opacity() === 1 && alpha() === 255
  )
  const pixels = overlay.getImageData(0, 0, overlay.canvas.width, overlay.canvas.height).data
  let peak = 0
  for (let i = 0; i < pixels.length; i += 4)
    peak = Math.max(peak, pixels[i], pixels[i + 1], pixels[i + 2])
  record('全黑片尾盖住火花', black && peak === 0, '峰值 ' + peak)
  p.updateBeatFx(initial.beat)
  p.updateIntroOutro(initial.introOutro)
  await nextDraw()
  return checks
}
