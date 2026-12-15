import { useCallback, useRef, useState, useEffect, type RefObject } from 'react'
import { t } from '@shared/i18n'
import { EMPTY_ASSETS, releaseAssets, type ProjectAssets } from './projectAssets'
import type { ProjectController, LayoutActions } from './projectTypes'

export const COVER_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp']
/** 音频 + 可提取音轨的视频（预览解码由 Chromium 支持，导出由 ffmpeg 提取音轨） */
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'mp4', 'm4v', 'mov', 'webm']

/** 大图解码上限（长边像素）：超过则在解码后缩放一次——12MP 原图直接给 Konva
 * 会造成纹理上传/绘制卡顿（导入冻结）。3200px 覆盖 2K（2560）无缩放损失，
 * 仅对 4K 导出有轻微收紧（4K 图源本就常需放大，视觉影响可忽略）。 */
const MAX_IMAGE_EDGE = 3200

/** 解码后按上限缩放（保持透明通道；≤上限则原样返回） */
function capImage(img: HTMLImageElement): HTMLImageElement | HTMLCanvasElement {
  const iw = img.naturalWidth || img.width
  const ih = img.naturalHeight || img.height
  if (Math.max(iw, ih) <= MAX_IMAGE_EDGE || iw <= 0 || ih <= 0) return img
  const s = MAX_IMAGE_EDGE / Math.max(iw, ih)
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(iw * s))
  c.height = Math.max(1, Math.round(ih * s))
  const ctx = c.getContext('2d')
  if (ctx) ctx.drawImage(img, 0, 0, c.width, c.height)
  return c
}

export interface AssetStore extends Pick<
  ProjectController,
  | 'assets'
  | 'fileError'
  | 'setCoverFile'
  | 'setCoverFromUrl'
  | 'setOverlayFromUrl'
  | 'setAudioFile'
  | 'setFontFile'
> {
  assetsRef: RefObject<ProjectAssets>
  setAssets: (change: (prev: ProjectAssets) => ProjectAssets) => void
  setFileError: (message: string | null) => void
  loadCoverUrl: (url: string, file: File | null, name?: string) => void
  loadBgUrl: (url: string | null, file: File | null, name?: string) => void
  loadOverlayUrl: (id: string, url: string | null, file: File | null, name?: string) => void
}
export function useProjectAssets(): AssetStore {
  const [assets, setAssetState] = useState<ProjectAssets>(EMPTY_ASSETS)
  const [fileError, setFileError] = useState<string | null>(null)
  const assetsRef = useRef(assets)
  const setAssets = useCallback((change: (prev: ProjectAssets) => ProjectAssets) => {
    const next = change(assetsRef.current)
    assetsRef.current = next
    setAssetState(next)
  }, [])
  useEffect(() => () => releaseAssets(assetsRef.current), [])
  const loadCoverUrl = useCallback(
    (url: string, file: File | null, name = file?.name ?? 'cover.png') => {
      setAssets((prev) => {
        if (prev.coverUrl?.startsWith('blob:')) URL.revokeObjectURL(prev.coverUrl)
        return { ...prev, coverUrl: url, coverFile: file, coverName: name, coverElement: null }
      })
      const img = new Image()
      img.onload = () => {
        if (assetsRef.current.coverUrl === url)
          setAssets((prev) => ({ ...prev, coverElement: capImage(img) }))
      }
      img.onerror = () => {
        if (assetsRef.current.coverUrl === url) setFileError(t('project.coverLoadFail'))
      }
      img.src = url
    },
    [setAssets]
  )

  const loadBgUrl = useCallback(
    (url: string | null, file: File | null, name = file?.name ?? 'background.png') => {
      setAssets((prev) => {
        if (prev.bgUrl?.startsWith('blob:')) URL.revokeObjectURL(prev.bgUrl)
        return { ...prev, bgUrl: url, bgFile: file, bgName: name, bgElement: null }
      })
      if (!url) return
      const img = new Image()
      img.onload = () => {
        if (assetsRef.current.bgUrl === url)
          setAssets((prev) => ({ ...prev, bgElement: capImage(img) }))
      }
      img.onerror = () => {
        if (assetsRef.current.bgUrl === url) setFileError(t('project.bgLoadFail'))
      }
      img.src = url
    },
    [setAssets]
  )

  const setCoverFile = useCallback(
    (file: File | null) => {
      if (!file) return
      const ext = (file.name.split('.').pop() ?? '').toLowerCase()
      if (!COVER_EXTENSIONS.includes(ext)) {
        setFileError(t('project.coverType', { ext }))
        return
      }
      setFileError(null)
      loadCoverUrl(URL.createObjectURL(file), file)
    },
    [loadCoverUrl]
  )

  const setCoverFromUrl = useCallback(
    (url: string) => {
      setFileError(null)
      loadCoverUrl(url, null)
    },
    [loadCoverUrl]
  )

  // ── 0.8.0 附加图像层：资产（id 平行存放）与层 CRUD（z 序=数组序）──

  const loadOverlayUrl = useCallback(
    (id: string, url: string | null, file: File | null, name = file?.name ?? 'overlay.png') => {
      setAssets((prev) => {
        const old = prev.overlayImages[id]
        if (old?.url.startsWith('blob:')) URL.revokeObjectURL(old.url)
        const overlayImages = { ...prev.overlayImages }
        if (url) overlayImages[id] = { url, file, name, element: null }
        else delete overlayImages[id]
        return { ...prev, overlayImages }
      })
      if (!url) return
      const img = new Image()
      img.onload = () => {
        const entry = assetsRef.current.overlayImages[id]
        if (entry?.url === url)
          setAssets((prev) => ({
            ...prev,
            overlayImages: { ...prev.overlayImages, [id]: { ...entry, element: capImage(img) } }
          }))
      }
      img.onerror = () => {
        if (assetsRef.current.overlayImages[id]?.url === url)
          setFileError(t('project.overlayLoadFail'))
      }
      img.src = url
    },
    [setAssets]
  )

  const setOverlayFromUrl = useCallback(
    (id: string, url: string) => loadOverlayUrl(String(id), url, null),
    [loadOverlayUrl]
  )

  const setAudioFile = useCallback(
    (file: File | null) => {
      if (!file) return
      const ext = (file.name.split('.').pop() ?? '').toLowerCase()
      if (!AUDIO_EXTENSIONS.includes(ext)) {
        setFileError(t('project.audioType', { ext }))
        return
      }
      setFileError(null)
      setAssets((prev) => {
        if (prev.audioUrl) URL.revokeObjectURL(prev.audioUrl)
        return {
          ...prev,
          audioUrl: URL.createObjectURL(file),
          audioFile: file,
          audioSource: { name: file.name, path: window.api.getFilePath(file) }
        }
      })
    },
    [setAssets]
  )

  /** 自定义字体（0.8.0）：ttf/otf；路径引用（注册由 useCustomFont 完成） */
  const setFontFile = useCallback(
    (file: File | null) => {
      setFileError(null)
      setAssets((prev) => ({
        ...prev,
        fontFile: file,
        fontSource: file ? { name: file.name, path: window.api.getFilePath(file) } : null
      }))
    },
    [setAssets]
  )

  return {
    assets,
    fileError,
    setCoverFile,
    setCoverFromUrl,
    setOverlayFromUrl,
    setAudioFile,
    setFontFile,
    assetsRef,
    setAssets,
    setFileError,
    loadCoverUrl,
    loadBgUrl,
    loadOverlayUrl
  }
}

// 背景与附加图层的替换需要同步登记撤销历史。
export function useAssetEdits(
  { loadBgUrl, loadOverlayUrl, setFileError }: AssetStore,
  { pushHistory, commit }: LayoutActions
): Pick<ProjectController, 'setOverlayFile' | 'setBgFile' | 'clearBgImage'> {
  const setOverlayFile = useCallback(
    (id: string, file: File | null) => {
      const iid = String(id)
      if (!file) {
        pushHistory()
        loadOverlayUrl(id, null, null)
        return
      }
      const ext = (file.name.split('.').pop() ?? '').toLowerCase()
      if (!COVER_EXTENSIONS.includes(ext)) {
        setFileError(t('project.overlayType', { ext }))
        return
      }
      setFileError(null)
      pushHistory()
      loadOverlayUrl(iid, URL.createObjectURL(file), file)
    },
    [loadOverlayUrl, pushHistory, setFileError]
  )

  const setBgFile = useCallback(
    (file: File | null) => {
      if (!file) return
      const ext = (file.name.split('.').pop() ?? '').toLowerCase()
      if (!COVER_EXTENSIONS.includes(ext)) {
        setFileError(t('project.bgType', { ext }))
        return
      }
      setFileError(null)
      commit((l) => ({ ...l, background: { ...l.background, imageSource: 'custom' } }))
      loadBgUrl(URL.createObjectURL(file), file)
    },
    [commit, loadBgUrl, setFileError]
  )
  const clearBgImage = useCallback(() => {
    commit((l) => ({ ...l, background: { ...l.background, imageSource: 'cover' } }))
    loadBgUrl(null, null)
  }, [commit, loadBgUrl])

  return { setOverlayFile, setBgFile, clearBgImage }
}
