// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { AiControls } from './AiAssistantProvider'
import { FormAssistant } from './FormAssistant'

const form: AiControls['form'] = { current: null }
const openAt = vi.fn()
vi.mock('./AiAssistantProvider', () => ({ useOptionalAi: () => ({ enabled: true, open: true, form, openAt }) }))

it('shares on request, invalidates stale previews and saves only after explicit Apply', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const host = document.createElement('div')
  const root = createRoot(host)
  const apply = vi.fn(async () => {})
  const render = (notes: string) => act(async () => root.render(
    <FormAssistant page="receiving" ids={{ note: 'a' }} values={{ notes }} disabled={false} apply={apply} />))
  const click = (label: string) => act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === label)!.click())
  const preview = () => act(async () => form.current!.preview({ notes: 'Reviewed' }))
  await render('Old')
  expect(form.current).toBeNull()
  await click('Ask AI to edit')
  expect(openAt).toHaveBeenCalledWith('/ai', 'compact')
  expect(form.current?.screen).toMatchObject({ page: 'receiving', ids: { note: 'a' }, values: { notes: 'Old' } })
  await preview()
  expect(host.querySelector('del')?.textContent).toBe('Old')
  expect(host.querySelector('ins')?.textContent).toBe('Reviewed')
  await click('Discard')
  expect(host.querySelector('ins')).toBeNull()
  await preview()
  await render('Manual edit')
  expect(host.textContent).not.toContain('Apply and save')
  expect(apply).not.toHaveBeenCalled()
  await preview()
  await click('Apply and save')
  expect(apply).toHaveBeenCalledTimes(1)
  expect(apply).toHaveBeenCalledWith({ notes: 'Reviewed' })
  await click('Stop sharing')
  expect(form.current).toBeNull()
  await act(async () => root.unmount())
})
