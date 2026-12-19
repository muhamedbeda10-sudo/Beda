import { expect, it } from 'vitest'
import { defaultDashboardLayouts } from '@qc/shared/kpi'
import { dashboardChanges } from './dashboardChanges'

it('changes a personal layout atomically, including independent custom tabs', () => {
  const base = defaultDashboardLayouts()
  const actions = [
    { action: 'create', tab: 'Trend', page: 'general' },
    { action: 'add', tab: 'Trend', id: 'g.trend', w: 12 },
    { action: 'edit', tab: 'Trend', id: 'g.trend', title: 'Monthly' },
    { action: 'remove', id: 'g.trend' },
  ]
  const { layouts } = dashboardChanges(base, JSON.stringify(actions))
  expect(layouts.tabs?.[0].items).toMatchObject([{ i: 'g.trend', w: 12, title: 'Monthly' }])
  expect(layouts.general[0].hidden).toBe(true)
  expect(() => dashboardChanges(base, JSON.stringify([...actions, { action: 'add', tab: 'Trend', id: 'd.onHold' }]))).toThrow()
  expect(base).toEqual(defaultDashboardLayouts())
  const restored = dashboardChanges(layouts, JSON.stringify([{ action: 'delete', tab: 'Trend' }, { action: 'add', id: 'g.trend' }]))
  expect(restored.layouts).toEqual(base)
})
