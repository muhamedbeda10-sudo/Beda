// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'

const useOrderChanges = vi.fn((_q: Record<string, unknown>) => ({ data: { changes: [], more: false }, error: null, isLoading: false, refetch: vi.fn() }))
vi.mock('@/services/planning', () => ({
  useOrderChanges: (q: Record<string, unknown>) => useOrderChanges(q),
  useOrderChangeBatches: () => ({ data: { batches: [], more: false }, error: null, isLoading: false, refetch: vi.fn() }),
  usePlans: () => ({ data: [] }),
}))
vi.mock('@/store/AuthContext', () => ({ useAuth: () => ({ factoryTimeZone: 'Africa/Cairo', profile: { id: 'u1' } }) }))

const { ChangesSection } = await import('./ChangesSection')

it('Raw material shows only the material changes in one tap, and a second tap clears it', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={['/planning/changes?view=changes']}>
        <ChangesSection />
      </MemoryRouter>,
    ),
  )
  const button = () => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Raw material')!
  const fieldSelect = () => host.querySelector<HTMLSelectElement>('select[aria-label="Field"]')!
  const lastQuery = () => useOrderChanges.mock.calls.at(-1)![0]

  expect(button().getAttribute('aria-pressed')).toBe('false')
  expect(lastQuery().field).toBeUndefined()

  await act(async () => button().click())
  expect(button().getAttribute('aria-pressed')).toBe('true')
  expect(lastQuery().field).toBe('material')
  expect(fieldSelect().value).toBe('material')

  await act(async () => button().click())
  expect(button().getAttribute('aria-pressed')).toBe('false')
  expect(lastQuery().field).toBeUndefined()
  expect(fieldSelect().value).toBe('')
  await act(async () => root.unmount())
})

it('Hide quantities leaves the quantities out, and gives way to a quantity picked as the field', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={['/planning/changes?view=changes&field=finishedQty']}>
        <ChangesSection />
      </MemoryRouter>,
    ),
  )
  const button = () => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Hide quantities')!
  const lastQuery = () => useOrderChanges.mock.calls.at(-1)![0]
  const pick = (value: string) =>
    act(async () => {
      const select = host.querySelector<HTMLSelectElement>('select[aria-label="Field"]')!
      select.value = value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })

  expect(lastQuery()).toMatchObject({ field: 'finishedQty', hideQuantities: undefined })
  await act(async () => button().click())
  expect(button().getAttribute('aria-pressed')).toBe('true')
  expect(lastQuery()).toMatchObject({ field: undefined, hideQuantities: 'true' })
  await pick('material')
  expect(lastQuery()).toMatchObject({ field: 'material', hideQuantities: 'true' })
  await pick('stockQty')
  expect(lastQuery()).toMatchObject({ field: 'stockQty', hideQuantities: undefined })
  await act(async () => root.unmount())
})
