// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'

const mutateAsync = vi.fn(async (body: Record<string, unknown>) => body)
vi.mock('@/services/outsource', () => ({
  useDecideOutsource: () => ({ mutateAsync, isPending: false }),
  useSetOutsourceItemStatus: () => ({ mutateAsync, isPending: false }),
}))
vi.mock('@/store/AppContext', () => ({ useApp: () => ({ toast: vi.fn() }) }))
vi.mock('@/store/AuthContext', () => ({ useAuth: () => ({ profile: { id: 'u1' } }) }))

const { DecideDialog } = await import('./DecideDialogs')

afterEach(() => { mutateAsync.mockClear(); document.body.innerHTML = '' })

const visit = (version: number, hold: number) => ({ id: 'v1', version, counts: { accepted: 3, rejected: 0, hold, concession: 0 }, concessionBy: '', inspectedOn: '2026-12-20', process: 'painting' as const })
const button = (text: string) => Array.from(document.querySelectorAll('button')).find((b) => (b.getAttribute('aria-label') ?? b.textContent) === text) as HTMLButtonElement
function type(el: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

it('decides the held pieces once why is written, against the version it was opened on', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(<DecideDialog visit={visit(1, 5)} itemName="Beam" from="hold" onClose={() => undefined} />))
  expect(button('Save decision').disabled).toBe(true)
  await act(async () => button('All 5 accepted').click())
  expect(document.body.textContent).toContain('Every piece decided')
  // The pieces alone are not enough: why is asked.
  expect(button('Save decision').disabled).toBe(true)
  await act(async () => type(document.querySelector('textarea')!, 'DFT passed'))
  // Someone else's save arrives meanwhile: this form still sends what it was opened on, and the server refuses it.
  await act(async () => root.render(<DecideDialog visit={visit(2, 1)} itemName="Beam" from="hold" onClose={() => undefined} />))
  await act(async () => button('Save decision').click())
  expect(mutateAsync).toHaveBeenCalledTimes(1)
  expect(mutateAsync.mock.calls[0][0]).toMatchObject({ id: 'v1', version: 1, from: 'hold', to: { accepted: 5, rejected: 0, concession: 0 }, reason: 'DFT passed' })
  await act(async () => root.unmount())
})
