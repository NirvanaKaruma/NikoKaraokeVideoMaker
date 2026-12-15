import { expect, it } from 'vitest'
import { CJK_FONT_STACK } from '@shared/layout'
import { clampPos, imgW, imgH, textFontStack } from './geometry'

it('主图、文本和附加层允许部分越界，但至少保留 60 像素可见区域', () => {
  const canvas = { width: 1920, height: 1080 }
  expect(clampPos({ x: -2000, y: 2000 }, 500, 300, canvas)).toEqual({ x: -440, y: 1020 })
  expect(clampPos({ x: 2000, y: -2000 }, 500, 300, canvas)).toEqual({ x: 1860, y: -240 })
  expect(clampPos({ x: -1, y: 300 }, 500, 300, canvas)).toEqual({ x: -1, y: 300 })
})
it('系统字体描边先用中文回退字体，已有中文字体不重复追加', () => {
  expect(textFontStack('"Corbel", sans-serif')).toBe('"Corbel", ' + CJK_FONT_STACK)
  expect(textFontStack('Microsoft YaHei, sans-serif')).toBe('Microsoft YaHei')
})
it('解码的图片取自然尺寸，离屏画布取实际像素尺寸', () => {
  const image = { naturalWidth: 640, naturalHeight: 480, width: 64, height: 48 } as HTMLImageElement
  const canvas = { width: 1280, height: 720 } as HTMLCanvasElement
  expect([imgW(image), imgH(image)]).toEqual([640, 480])
  expect([imgW(canvas), imgH(canvas)]).toEqual([1280, 720])
})
