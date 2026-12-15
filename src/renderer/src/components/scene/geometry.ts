import type Konva from 'konva'
import { type CanvasSize, CJK_FONT_STACK } from '@shared/layout'
import { snapPosition, type SnapRect } from '@shared/snap'
import type { CanvasImageElement } from '../../hooks/useProject'
import type { SnapCtx } from './types'

/** 拖动中吸附（0.9.0）：位置按阈值对齐目标线 + 画线；关/无命中保持原位 */
export function snapDragNode(node: Konva.Group, ctx: SnapCtx | null, canvas: CanvasSize): void {
  if (!ctx) return
  const pos = node.position()
  const w = node.width() * node.scaleX()
  const h = node.height() * node.scaleY()
  const move: SnapRect = { x: pos.x, y: pos.y, w, h }
  const r = ctx.enabled
    ? snapPosition(move, ctx.targets, { width: canvas.width, height: canvas.height })
    : { x: pos.x, y: pos.y, lines: [] }
  node.position({ x: r.x, y: r.y })
  ctx.setGuides(r.lines)
}

/** 图像源尺寸（Image 用 naturalWidth，Canvas 用 width） */
export function imgW(el: CanvasImageElement): number {
  return (el as HTMLImageElement).naturalWidth || el.width
}
export function imgH(el: CanvasImageElement): number {
  return (el as HTMLImageElement).naturalHeight || el.height
}

export const SELECT_BORDER = '#ff5f9e'

/** 描边字体栈修正（1.2.0）：选中不含中文字形的字体（如 Britannic/Wingdings/Corbel）时，
 * canvas strokeText 会把回退字形描成错误的形状（与 fillText 不一致 → 描边碎裂）；
 * 显式追加 CJK 回退栈后 fill/stroke 解析到同一字体。必须在渲染层统一追加
 * （面板存原始字体名，老项目文件无需迁移）。
 * ⚠ 系统字体值形如 '"Corbel", sans-serif'——必须先把末尾通用族（sans-serif/serif）挪走：
 * 通用族会先命中系统默认字体（无中文字形），strokeText 的回退解析会重新碎裂。 */
export function textFontStack(family: string): string {
  if (!family) return family
  const base = family.replace(/,?\s*(sans-serif|serif|monospace)\s*$/i, '').trim()
  if (/(Microsoft YaHei|SimSun|SimHei|KaiTi|PingFang|Noto Sans CJK)/i.test(base)) return base
  return base ? base + ', ' + CJK_FONT_STACK : CJK_FONT_STACK
}

/**
 * 拖动边界：自由移动（元素可部分超出画布，所见即所得），
 * 只保证至少 60px 可见，避免完全拖丢（尤其元素接近/超过画布大小时）。
 */
export function clampPos(
  pos: { x: number; y: number },
  w: number,
  h: number,
  canvas: CanvasSize
): { x: number; y: number } {
  const MIN_VISIBLE = 60
  return {
    x: Math.min(Math.max(pos.x, -(w - MIN_VISIBLE)), canvas.width - MIN_VISIBLE),
    y: Math.min(Math.max(pos.y, -(h - MIN_VISIBLE)), canvas.height - MIN_VISIBLE)
  }
}
