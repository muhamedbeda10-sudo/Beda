// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { OutsourceItem } from '@qc/shared/outsource'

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

const { ItemDialog } = await import('./OutsourceDialogs')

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
