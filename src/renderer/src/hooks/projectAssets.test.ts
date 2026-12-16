import { expect, it } from 'vitest'
import { DEFAULT_LAYOUT, sceneOf } from '@shared/layout'
import { restoreLayout } from './projectAssets'

it('旧工程逐场景保留启用过的片头片尾，显式选项在保存重开后仍有效', () => {
  const legacy = structuredClone(DEFAULT_LAYOUT)
  delete legacy.introOutro.finalComposite
  const active = sceneOf(structuredClone(legacy))
  active.introOutro.introTitleCard = 1.75
  legacy.timeline.segments = [{ id: 'card', startSec: 0, endSec: 5, layout: active, keyframes: [] }]
  const migrated = restoreLayout(legacy)
  expect(migrated.introOutro.finalComposite).toBe(true)
  expect(migrated.timeline.segments[0].layout?.introOutro.finalComposite).toBe(false)
  migrated.introOutro.finalComposite = false
  migrated.timeline.segments[0].layout!.introOutro.finalComposite = true
  const reopened = restoreLayout(JSON.parse(JSON.stringify(migrated)))
  expect(reopened.introOutro.finalComposite).toBe(false)
  expect(reopened.timeline.segments[0].layout?.introOutro.finalComposite).toBe(true)
  legacy.introOutro.outroFade = 1
  expect(restoreLayout(legacy).introOutro.finalComposite).toBe(false)
})
