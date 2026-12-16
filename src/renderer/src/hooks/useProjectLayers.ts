import type { AssetStore } from './useProjectAssets'
import { useCallback } from 'react'
import {
  type LayerItem,
  CJK_FONT_STACK,
  type OverlayLayerConfig,
  type ProjectLayout,
  type TextLayerConfig,
  defaultLayerOrder,
  sceneOf
} from '@shared/layout'
import { overlayPathPrefix, type PropertyTrack } from '@shared/timeline'
import { t } from '@shared/i18n'
import type { ProjectController, LayoutActions } from './projectTypes'

export function useProjectLayers(
  { layoutRef, applyLayout, pushHistory, commit }: LayoutActions,
  loadOverlayUrl: AssetStore['loadOverlayUrl']
): Pick<
  ProjectController,
  | 'addOverlayLayer'
  | 'updateOverlayLayer'
  | 'removeOverlayLayer'
  | 'moveOverlayLayer'
  | 'addTextLayer'
  | 'updateTextLayer'
  | 'removeTextLayer'
  | 'updateLayerState'
  | 'moveLayerState'
> {
  const overlayDefaults = useCallback((): OverlayLayerConfig => {
    return {
      id: crypto.randomUUID(),
      // 默认落位：右下角（水印位），用户可拖/摆位
      rect: { x: 0.7, y: 0.66, w: 0.2, h: 0.15 },
      opacity: 1,
      fx: {
        breathe: 0,
        breathePeriod: 4,
        rotateDeg: 0,
        glowPulse: 0,
        mask: 'none',
        border: 0,
        borderColor: '#ffffff'
      },
      entry: { type: 'none', durationSec: 1.2, delaySec: 0 },
      fillMode: 'contain'
    }
  }, [])

  /** 图层清单物化（0.9.0）：layers=null 时按默认序展开；已有清单则补入缺失项（如新附加层/新文本） */
  const materializeLayers = useCallback((cur: ProjectLayout): LayerItem[] => {
    const def = defaultLayerOrder(
      (cur.overlayLayers ?? []).map((o) => 'overlay:' + o.id),
      Object.keys(cur.texts.extraTexts ?? {}).map((id) => 'text:' + id)
    )
    if (!cur.layers) return def.map((id) => ({ id, hidden: false, locked: false }))
    const ids = new Set(cur.layers.map((x) => x.id))
    const missing = def.filter((id) => !ids.has(id))
    if (missing.length === 0) return cur.layers
    const out = [...cur.layers]
    const mi = out.findIndex((x) => x.id === 'main')
    out.splice(
      mi < 0 ? out.length : mi + 1,
      0,
      ...missing.map((id) => ({ id, hidden: false, locked: false }))
    )
    return out
  }, [])

  /**
   * P1 结构操作全局化（用户 #5）：图层的增/删/排序 = 全局结构（各段快照同步镜像），
   * 不再随段级编辑目标路由——删除不再"只删本段"导致跨段残留/资产泄漏。
   * 隐藏/锁定/参数值仍保持段级可差异化。
   */
  const mirrorSegments = useCallback(
    (fn: (l: ProjectLayout) => ProjectLayout): ProjectLayout['timeline'] | undefined => {
      const cur = layoutRef.current
      if (!cur.timeline?.segments?.length) return undefined
      const hasMat = cur.timeline.segments.some((s) => s.layout != null)
      if (!hasMat) return undefined
      return {
        ...cur.timeline,
        segments: cur.timeline.segments.map((s) =>
          s.layout ? { ...s, layout: sceneOf(fn({ ...s.layout, timeline: cur.timeline })) } : s
        )
      }
    },
    [layoutRef]
  )

  const addOverlayLayer = useCallback((): string => {
    const layer = overlayDefaults()
    pushHistory()
    const cur = layoutRef.current
    const addTo = (l: ProjectLayout): ProjectLayout => ({
      ...l,
      overlayLayers: [...l.overlayLayers, layer],
      layers: l.layers
        ? materializeLayers({ ...l, overlayLayers: [...l.overlayLayers, layer] })
        : null
    })
    const next = addTo(cur)
    const tl = mirrorSegments(addTo)
    applyLayout(tl ? { ...next, timeline: tl } : next)
    return layer.id
  }, [layoutRef, mirrorSegments, applyLayout, materializeLayers, overlayDefaults, pushHistory])

  const updateOverlayLayer = useCallback(
    (id: string, patch: Partial<OverlayLayerConfig>) => {
      commit((l) => ({
        ...l,
        overlayLayers: l.overlayLayers.map((o) => (o.id === id ? { ...o, ...patch, id: o.id } : o))
      }))
    },
    [commit]
  )

  const removeOverlayLayer = useCallback(
    (id: string) => {
      pushHistory()
      const cur = layoutRef.current
      const strip = (l: ProjectLayout): ProjectLayout => ({
        ...l,
        overlayLayers: l.overlayLayers.filter((o) => o.id !== id),
        layers: l.layers ? l.layers.filter((x) => x.id !== 'overlay:' + id) : null
      })
      const next = strip(cur)
      const tl = mirrorSegments(strip) ?? cur.timeline
      const keep = (tr: PropertyTrack): boolean => !tr.path.startsWith(overlayPathPrefix(id))
      applyLayout({
        ...next,
        timeline: {
          ...tl,
          keyframes: tl.keyframes?.filter(keep),
          segments: tl.segments.map((s) => ({ ...s, keyframes: (s.keyframes ?? []).filter(keep) }))
        }
      })
      loadOverlayUrl(id, null, null)
    },
    [layoutRef, mirrorSegments, applyLayout, pushHistory, loadOverlayUrl]
  )

  const moveOverlayLayer = useCallback(
    (id: string, dir: -1 | 1) => {
      const mover = (cur: ProjectLayout): ProjectLayout => {
        const arr = [...cur.overlayLayers]
        const i = arr.findIndex((o) => o.id === id)
        const j = i + dir
        if (i < 0 || j < 0 || j >= arr.length) return cur
        const tmp = arr[i]
        arr[i] = arr[j]
        arr[j] = tmp
        // 已物化图层清单：同步交换两个附加层条目（保持与 overlayLayers 数组序一致）
        let layers = cur.layers
        if (layers) {
          const la = layers.findIndex((x) => x.id === 'overlay:' + arr[i].id)
          const lb = layers.findIndex((x) => x.id === 'overlay:' + arr[j].id)
          if (la >= 0 && lb >= 0) {
            const out = [...layers]
            const tt = out[la]
            out[la] = out[lb]
            out[lb] = tt
            layers = out
          }
        }
        return { ...cur, overlayLayers: arr, layers }
      }
      pushHistory()
      const cur = layoutRef.current
      const next = mover(cur)
      const tl = mirrorSegments(mover)
      applyLayout(tl ? { ...next, timeline: tl } : next)
    },
    [layoutRef, mirrorSegments, applyLayout, pushHistory]
  )

  // ── 1.1.1 自定义文本框（texts.extraTexts: Record<id, TextLayerConfig>）──
  // 新文本框默认位：歌名下方（y≈0.36 右侧），样式与作者一致（易辨、可直接拖调）；
  // id 用短随机（crypto.randomUUID 太长——关键帧路径/图层 id 都不需要全局唯一碰撞防御）
  const addTextLayer = useCallback((): string => {
    pushHistory()
    const id = 'tx-' + Math.random().toString(36).slice(2, 8)
    const cfg: TextLayerConfig = {
      text: t('textPanel.defaultCustomText'),
      style: {
        fontFamily: CJK_FONT_STACK,
        fontSize: 0.05,
        color: '#ffffff',
        strokeColor: '#000000',
        strokeWidth: 0.002,
        glowColor: '#000000',
        glowBlur: 0.008,
        glowEnabled: true,
        bold: false,
        align: 'left'
      },
      rect: { x: 0.54, y: 0.36, w: 0.4, h: 0.07 },
      entry: { type: 'none', durationSec: 1.2, delaySec: 0 }
    }
    const addTo = (l: ProjectLayout): ProjectLayout => ({
      ...l,
      texts: { ...l.texts, extraTexts: { ...l.texts.extraTexts, [id]: cfg } },
      // 已物化图层清单：把新文本插入歌名前（文本区整体在附加层与可视化之间）
      layers: l.layers
        ? materializeLayers({
            ...l,
            texts: { ...l.texts, extraTexts: { ...l.texts.extraTexts, [id]: cfg } }
          })
        : null
    })
    const next = addTo(layoutRef.current)
    const tl = mirrorSegments(addTo)
    applyLayout(tl ? { ...next, timeline: tl } : next)
    return id
  }, [layoutRef, mirrorSegments, applyLayout, materializeLayers, pushHistory])

  const updateTextLayer = useCallback(
    (id: string, patch: Partial<TextLayerConfig>, entryKey?: keyof TextLayerConfig['entry']) => {
      commit(
        (l) => {
          const cur = l.texts.extraTexts[id]
          if (!cur) return l
          const text =
            entryKey && patch.entry
              ? { ...cur, entry: { ...cur.entry, [entryKey]: patch.entry[entryKey] } }
              : { ...cur, ...patch }
          return {
            ...l,
            texts: { ...l.texts, extraTexts: { ...l.texts.extraTexts, [id]: text } }
          }
        },
        entryKey ? 'texts.extraTexts.' + id + '.entry.' + entryKey : undefined
      )
    },
    [commit]
  )

  const removeTextLayer = useCallback(
    (id: string) => {
      pushHistory()
      const strip = (l: ProjectLayout): ProjectLayout => {
        const next: Record<string, TextLayerConfig> = {}
        for (const [k, v] of Object.entries(l.texts.extraTexts)) {
          if (k !== id) next[k] = v
        }
        return {
          ...l,
          texts: { ...l.texts, extraTexts: next },
          layers: l.layers ? l.layers.filter((x) => x.id !== 'text:' + id) : null
        }
      }
      const cur = layoutRef.current
      const next = strip(cur)
      const tl = mirrorSegments(strip)
      applyLayout(tl ? { ...next, timeline: tl } : next)
    },
    [layoutRef, mirrorSegments, applyLayout, pushHistory]
  )

  /** 0.9.0：图层隐藏/锁定（首次编辑物化清单） */
  const updateLayerState = useCallback(
    (id: string, patch: Partial<Pick<LayerItem, 'hidden' | 'locked'>>) => {
      commit((cur) => {
        const next = materializeLayers(cur).map((item) => ({ ...item }))
        const hit = next.find((x) => x.id === id)
        if (hit) {
          Object.assign(hit, patch)
        } else {
          next.push({ id, hidden: patch.hidden ?? false, locked: patch.locked ?? false })
        }
        return { ...cur, layers: next }
      })
    },
    [commit, materializeLayers]
  )

  /** 0.9.0：图层 z 序上移/下移 */
  const moveLayerState = useCallback(
    (id: string, dir: -1 | 1) => {
      commit((cur) => {
        const arr = [...materializeLayers(cur)]
        const i = arr.findIndex((x) => x.id === id)
        const j = i + dir
        if (i < 0 || j < 0 || j >= arr.length) return cur
        const tmp = arr[i]
        arr[i] = arr[j]
        arr[j] = tmp
        return { ...cur, layers: arr }
      })
    },
    [commit, materializeLayers]
  )

  return {
    addOverlayLayer,
    updateOverlayLayer,
    removeOverlayLayer,
    moveOverlayLayer,
    addTextLayer,
    updateTextLayer,
    removeTextLayer,
    updateLayerState,
    moveLayerState
  }
}
