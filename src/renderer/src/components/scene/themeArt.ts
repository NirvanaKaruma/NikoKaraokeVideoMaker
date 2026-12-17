import { imgW, imgH } from './geometry'
import type { CanvasImageElement } from '../../hooks/projectAssets'
import { useEffect, useMemo, useState } from 'react'
import { type ProjectLayout } from '@shared/layout'
import { THEME_IDS, PALETTES, type ThemeId, type ThemeSettings } from '@shared/themes'

const sources = import.meta.glob<string>('../../assets/themes/*.png', {
  eager: true,
  query: '?url',
  import: 'default'
})
const pending = new Map<string, Promise<HTMLImageElement>>()
const ready = new Map<
  ThemeId,
  { plate: HTMLImageElement; sleeve: HTMLCanvasElement; whale?: HTMLImageElement }
>()

function load(id: string): Promise<HTMLImageElement> {
  const known = pending.get(id)
  if (known) return known
  const img = new Image()
  img.src = sources['../../assets/themes/' + id + '.png']
  const task = img
    .decode()
    .then(() => img)
    .catch((error) => {
      pending.delete(id)
      throw error
    })
  pending.set(id, task)
  return task
}

export async function prepareArt(id: ThemeId): Promise<void> {
  if (ready.has(id)) return
  const [plate, sheet, whale] = await Promise.all([
    load(id),
    load('sleeves'),
    id === 'ocean' ? load('whale') : undefined
  ])
  if (ready.has(id)) return
  const index = THEME_IDS.indexOf(id)
  const sleeve = document.createElement('canvas')
  sleeve.width = sleeve.height = 508
  sleeve
    .getContext('2d')!
    .drawImage(
      sheet,
      512 * (index % 3) + 2,
      Math.floor(index / 3) * 512 + 2,
      508,
      508,
      0,
      0,
      508,
      508
    )
  ready.set(id, { plate, sleeve, whale })
}

export async function prepareThemeScenes(
  layout: Pick<ProjectLayout, 'theme' | 'timeline'>
): Promise<void> {
  const ids = new Set([
    layout.theme?.id,
    ...layout.timeline.segments.map((s) => s.layout?.theme?.id)
  ])
  await Promise.all(Array.from(ids, (id) => id && prepareArt(id)))
}

// A scene switch during synchronous export must see the already decoded artwork on its first render.
export function useThemeArt(theme?: ThemeSettings):
  | {
      plate: HTMLImageElement | HTMLCanvasElement
      sleeve: HTMLCanvasElement
      whale?: HTMLImageElement
    }
  | undefined {
  const id = theme?.id,
    variant = theme?.variant ?? 0
  const [, notify] = useState(0)
  const art = id && ready.get(id)
  useEffect(() => {
    if (!id || art) return
    let active = true
    void prepareArt(id)
      .then(() => {
        if (active) notify((n) => n + 1)
      })
      .catch(console.error)
    return () => {
      active = false
    }
  }, [id, art])
  return useMemo(() => {
    if (!id || !art) return
    const hue = PALETTES[id][variant][0]
    if (!hue) return art
    const plate = document.createElement('canvas')
    plate.width = art.plate.naturalWidth
    plate.height = art.plate.naturalHeight
    const ctx = plate.getContext('2d')!
    ctx.filter = 'hue-rotate(' + hue + 'deg)'
    ctx.drawImage(art.plate, 0, 0)
    return { ...art, plate }
  }, [art, id, variant])
}

/** A low-res colour wash behind a non-square sleeve. The foreground remains at source resolution. */
export function coverMatte(image: CanvasImageElement): HTMLCanvasElement {
  const w = imgW(image),
    h = imgH(image)
  const matte = document.createElement('canvas')
  matte.width = matte.height = 256
  const c = matte.getContext('2d')!
  c.fillStyle = '#0c1625'
  c.fillRect(0, 0, 256, 256)
  const side = Math.min(w, h)
  c.filter = 'blur(13px) brightness(0.57)'
  c.drawImage(image, (w - side) / 2, (h - side) / 2, side, side, -32, -32, 320, 320)
  return matte
}
