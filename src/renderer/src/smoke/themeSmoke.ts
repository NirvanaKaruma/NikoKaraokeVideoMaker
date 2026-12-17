import type Konva from 'konva'
import { THEME_IDS } from '@shared/themes'
import { prepareArt } from '../components/scene/themeArt'
import type { ProjectController } from '../hooks/projectTypes'
import { countDiffPixels, sleep, waitForSmokeState, type VisualCheckItem } from './helpers'

/** Run in the isolated smoke profile after the audio reset test. */
export async function checkThemes(
  project: React.RefObject<ProjectController>,
  stage: Konva.Stage
): Promise<VisualCheckItem[]> {
  const checks: VisualCheckItem[] = []
  const record = (label: string, pass: boolean, detail: string): void => {
    checks.push({ label, pass, detail })
  }
  const query = (sel: string): HTMLButtonElement => document.querySelector<HTMLButtonElement>(sel)!
  const tab = (): void => {
    document.querySelectorAll<HTMLButtonElement>('.tab-bar .tab')[6].click()
  }
  const pixels = (): Uint8ClampedArray => {
    const layer = stage.getLayers().find((l) => l.name() === 'background')!
    const c = layer.toCanvas({ pixelRatio: 0.25 })
    return c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
  }
  const key = 'niko.theme-library.v1'
  const previous = localStorage.getItem(key)
  try {
    localStorage.removeItem(key)
    tab()
    await waitForSmokeState(() => !!query('.theme-grid'))
    await Promise.all(THEME_IDS.map(prepareArt))
    const title = '月明かりに浮かぶ長いタイトル ‒ The Northern Lights 穿过整片星海'
    project.current.updateTextGlobal('songTitle', { text: title })
    await sleep(90)
    const before = project.current.layout
    const tile = query('[data-theme="orbit"].theme-tile')
    tile.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    const preview = await waitForSmokeState(() => !!stage.findOne('.theme-frame'))
    record('悬停只预览主题', preview && before === project.current.layout, 'preview=' + preview)
    tile.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
    await waitForSmokeState(() => !stage.findOne('.theme-frame'))
    let last = pixels()
    for (const id of THEME_IDS) {
      query('.theme-tile[data-theme="' + id + '"]').click()
      await waitForSmokeState(() => project.current.view.theme?.id === id)
      await sleep(100)
      const current = pixels()
      const diff = countDiffPixels(last, current)
      const layer = stage.getLayers().find((l) => l.name() === 'songTitle')!
      const text = layer.findOne('Text') as Konva.Text
      const height = text.height(),
        limit = project.current.view.texts.songTitle.rect.h * 1080
      record(
        '主题与长标题 ' + id,
        diff > 3000 &&
          height <= limit + 0.5 &&
          text.text().replaceAll('\n', '') === title &&
          project.current.view.texts.songTitle.text === title &&
          !/[a-z]\n[a-z]/i.test(text.text()) &&
          !!stage.findOne('.theme-progress'),
        '差异像素 ' + diff + '，高度 ' + height.toFixed(1) + ' / ' + limit.toFixed(1)
      )
      last = current
    }
    query('.theme-colors button:nth-child(3)').click()
    await waitForSmokeState(() => project.current.view.theme?.variant === 2)
    const input = document.querySelector<HTMLInputElement>('.theme-library input')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      'Snow QA'
    )
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await sleep(70)
    query('.theme-library button[type="submit"]').click()
    const saved = await waitForSmokeState(() => !!query('.theme-library-row'))
    record(
      '保存的模板排除曲目信息',
      saved && !localStorage.getItem(key)?.includes(title),
      String(saved)
    )
    document.querySelectorAll<HTMLButtonElement>('.tab-bar .tab')[0].click()
    await sleep(70)
    project.current.updateTextGlobal('songTitle', { text: '第二首' })
    tab()
    await waitForSmokeState(() => !!query('.theme-library-row'))
    query('.theme-tile[data-theme="dusk"]').click()
    await waitForSmokeState(() => project.current.view.theme?.id === 'dusk')
    query('.theme-library-row button').click()
    const applied = await waitForSmokeState(() => project.current.view.theme?.id === 'snow')
    record(
      '跨曲目重新套用模板',
      applied &&
        project.current.view.theme?.variant === 2 &&
        project.current.view.texts.songTitle.text === '第二首',
      String(applied)
    )
    query('.theme-library-row .danger').click()
    await sleep(70)
    query('.theme-library-row .danger').click()
    const deleted = await waitForSmokeState(() => !query('.theme-library-row'))
    record('删除个人模板', deleted && localStorage.getItem(key) === '[]', String(deleted))
    const id = project.current.addSegment(0, 3)
    project.current.updateSegmentLayout(id, {})
    const warned = await waitForSmokeState(() => !!query('.theme-target button'))
    if (warned) query('.theme-target button').click()
    const followed = await waitForSmokeState(() => project.current.editSegId === id)
    if (followed) query('.theme-tile[data-theme="orbit"]').click()
    const isolated = await waitForSmokeState(() => project.current.view.theme?.id === 'orbit')
    record(
      '主题切换到当前画面只编辑所在段落',
      warned && followed && isolated && project.current.layout.theme?.id === 'snow',
      String(project.current.view.theme?.id)
    )
  } catch (error) {
    record('主题交互', false, String(error))
  } finally {
    if (previous === null) localStorage.removeItem(key)
    else localStorage.setItem(key, previous)
    project.current.resetProject()
  }
  return checks
}
