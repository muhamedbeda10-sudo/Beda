// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { OutsourceInspection, OutsourceItem } from '@qc/shared/outsource'

const mutateAsync = vi.fn(async (body: Record<string, unknown>) => ({ ...body, id: 'i1' }))
vi.mock('@/services/outsource', () => ({
  useSaveOutsourceItem: () => ({ mutateAsync, isPending: false }),
  useSaveOutsourceProject: () => ({ mutateAsync, isPending: false }),
  useSaveOutsourceInspection: () => ({ mutateAsync, isPending: false }),
  useOutsourcePeople: () => ({ data: [] }),
  useInvalidateOutsource: () => async () => undefined,
  uploadOutsourceFile: vi.fn(),
}))
vi.mock('@/store/AppContext', () => ({ useApp: () => ({ toast: vi.fn() }) }))
vi.mock('@/store/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'u1' } }) }))

vi.mock('@/components/ai/FormAssistant', () => ({ FormAssistant: () => null }))

const { InspectionDialog, ItemDialog } = await import('./OutsourceDialogs')

afterEach(() => {
  mutateAsync.mockClear()
  document.body.innerHTML = ''
})

const item = (version: number, name: string): OutsourceItem => ({ id: 'i1', projectId: 'p1', name, drawingNo: '', drawingRev: '', totalQty: null, status: 'open', notes: '', version } as unknown as OutsourceItem)

it('saves with the version the form was filled from, not one a refetch brought in meanwhile', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  await act(async () => root.render(<ItemDialog projectId="p1" item={item(1, 'Beam')} onClose={() => undefined} />))
  // Someone else saved the item; the page's refetch hands the open form the newer row.
  await act(async () => root.render(<ItemDialog projectId="p1" item={item(2, 'Beam (theirs)')} onClose={() => undefined} />))
  const save = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Save')!
  await act(async () => save.click())
  expect(mutateAsync).toHaveBeenCalledTimes(1)
  // The server sees version 1 and answers 409, instead of this form's old data overwriting theirs.
  expect(mutateAsync.mock.calls[0][0]).toMatchObject({ name: 'Beam', version: 1 })
  await act(async () => root.unmount())
})

it('says when a stage passes the item’s quantity, and still saves', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const visits = [
    { id: 'v1', process: 'painting', inspected: 80 },
    { id: 'v2', process: 'manufacturing', inspected: 100 },
  ] as OutsourceInspection[]
  await act(async () => root.render(<InspectionDialog itemId="i1" itemName="Beam" projectProcesses={['painting']} totalQty={100} visits={visits} today="2026-12-24" onClose={() => undefined} />))
  const [inspected, accepted] = Array.from(document.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]'))
  const type = (el: HTMLInputElement, v: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const over = () => document.body.textContent!.includes('comes to')
  await type(inspected, '20')
  await type(accepted, '20')
  expect(over()).toBe(false)
  await type(inspected, '30')
  await type(accepted, '30')
  expect(document.body.textContent).toContain('With this visit Painting comes to 110 pieces, but the item has 100.')
  const save = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Save')!
  await act(async () => save.click())
  expect(mutateAsync.mock.calls[0][0]).toMatchObject({ process: 'painting', inspected: 30 })
  await act(async () => root.unmount())
})
