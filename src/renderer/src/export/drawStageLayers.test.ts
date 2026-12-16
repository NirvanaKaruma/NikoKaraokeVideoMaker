import { expect, it, vi } from 'vitest'
import type Konva from 'konva'
import { drawStageLayers } from './drawStageLayers'

function fakeLayer(name: string, visible = true, opacity = 1): Konva.Layer {
  return {
    name: () => name,
    isVisible: () => visible,
    getChildren: () => [{ opacity: () => opacity }],
    getCanvas: () => ({ getPixelRatio: () => 2 }),
    getNativeCanvasElement: () => ({ name, width: 3840, height: 2160 }),
    x: () => 1,
    y: () => 2,
    drawScene: vi.fn()
  } as unknown as Konva.Layer
}

it('静态底图不含频谱和透明片头，后续只更新频谱，并按逻辑尺寸绘制', () => {
  const drawImage = vi.fn()
  const ctx = { drawImage } as unknown as CanvasRenderingContext2D
  const layers = [fakeLayer('main'), fakeLayer('visualizer'), fakeLayer('fx', true, 0)]
  drawStageLayers(ctx, layers, 'static')
  expect(drawImage).toHaveBeenCalledTimes(1)
  expect(drawImage).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'main' }),
    1,
    2,
    1920,
    1080
  )
  drawStageLayers(ctx, layers, 'visualizer')
  expect(drawImage).toHaveBeenCalledTimes(2)
  expect(layers[0].drawScene).toHaveBeenCalledTimes(1)
  expect(layers[1].drawScene).toHaveBeenCalledTimes(1)
  expect(layers[2].drawScene).not.toHaveBeenCalled()
})
it('动态合成保留用户图层顺序，跳过隐藏图层和完全透明的片头片尾', () => {
  const drawImage = vi.fn()
  const ctx = { drawImage } as unknown as CanvasRenderingContext2D
  const layers = [
    fakeLayer('visualizer'),
    fakeLayer('main', false),
    fakeLayer('overlay'),
    fakeLayer('fx', true, 0)
  ]
  drawStageLayers(ctx, layers, 'full')
  layers[3] = fakeLayer('fx', true, 0.01)
  drawStageLayers(ctx, layers, 'full')
  expect(drawImage.mock.calls.map(([c]) => c.name)).toEqual([
    'visualizer',
    'overlay',
    'visualizer',
    'overlay',
    'fx'
  ])
})

it('独立片头片尾只在后期完成后绘制一次，保留场景内部的图层顺序', () => {
  const drawImage = vi.fn()
  const ctx = { drawImage } as unknown as CanvasRenderingContext2D
  const layers = [fakeLayer('visualizer'), fakeLayer('songTitle'), fakeLayer('fx')]
  drawStageLayers(ctx, layers, 'scene')
  expect(drawImage.mock.calls.map(([c]) => c.name)).toEqual(['visualizer', 'songTitle'])
  drawStageLayers(ctx, layers, 'finish')
  expect(drawImage.mock.calls.map(([c]) => c.name)).toEqual(['visualizer', 'songTitle', 'fx'])
  for (const l of layers) expect(l.drawScene).toHaveBeenCalledTimes(1)
  drawStageLayers(ctx, [fakeLayer('fx', true, 0)], 'finish')
  expect(drawImage).toHaveBeenCalledTimes(3)
})
