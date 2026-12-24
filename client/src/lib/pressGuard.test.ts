// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { guardPresses } from './pressGuard'

/** A page with a Delete on it, and over it a window whose Close takes the window away. */
let remove: ReturnType<typeof vi.fn>
let release: () => void
const at = (name: string) => document.querySelector(`[data-at="${name}"]`)!

/** A press as a browser reports it: its time is the event's own. */
function press(target: Element, time: number, { x = 100, y = 100, detail = 1 } = {}) {
  const e = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y, detail })
  Object.defineProperty(e, 'timeStamp', { value: time })
  target.dispatchEvent(e)
  return e
}

function page(over: string) {
  document.body.innerHTML = `<button data-at="delete">Delete</button>${over}`
  at('delete').addEventListener('click', remove)
  const close = document.querySelector('[data-at="close"]')
  close?.addEventListener('click', () => document.querySelector('[data-at="over"]')!.remove())
}

beforeEach(() => {
  remove = vi.fn()
  release = guardPresses()
})
afterEach(() => {
  release()
  document.body.innerHTML = ''
})

it.each([
  ['a window', '<div data-at="over" role="dialog"><button data-at="close">Close</button></div>'],
  ['the backdrop of a window', '<div data-at="over" class="fixed inset-0"><div data-at="close"></div></div>'],
  ['a menu', '<div data-at="over" role="menu"><button data-at="close">Rename</button></div>'],
  ['a pick list', '<div data-at="over" data-floating-panel=""><button data-at="close">Done</button></div>'],
  ['a message', '<div class="fixed"><div data-at="over" role="status"><span data-at="close">Saved</span></div></div>'],
])('the second press of a double one does not reach what lay under %s', (_name, over) => {
  page(over)
  press(at('close'), 1000)
  const second = press(at('delete'), 1150)
  expect(second.defaultPrevented).toBe(true)
  expect(remove).not.toHaveBeenCalled()
  // Nor the third of a row of them; one pressed on purpose afterwards counts.
  press(at('delete'), 1400)
  expect(remove).not.toHaveBeenCalled()
  press(at('delete'), 2100)
  expect(remove).toHaveBeenCalledTimes(1)
})

const WINDOW = '<div data-at="over" role="dialog"><button data-at="close">Close</button></div>'

it('a press half a second later, or elsewhere on the screen, counts', () => {
  page(WINDOW)
  press(at('close'), 1000)
  press(at('delete'), 1500)
  expect(remove).toHaveBeenCalledTimes(1)
  page(WINDOW)
  press(at('close'), 5000)
  press(at('delete'), 5100, { x: 130 })
  expect(remove).toHaveBeenCalledTimes(2)
})

it('a row of presses is held for one second at most', () => {
  page(WINDOW)
  press(at('close'), 1000)
  for (const t of [1300, 1600, 1900]) press(at('delete'), t)
  expect(remove).not.toHaveBeenCalled()
  press(at('delete'), 2000)
  expect(remove).toHaveBeenCalledTimes(1)
})

it('the keyboard and click() are not held', () => {
  page(WINDOW)
  press(at('close'), 1000)
  press(at('delete'), 1100, { detail: 0 })
  expect(remove).toHaveBeenCalledTimes(1)
})

it('quick presses on one button, on the page or in a window that stays, all count', () => {
  page('<div role="dialog"><button data-at="more">+</button></div>')
  const more = vi.fn()
  at('more').addEventListener('click', more)
  for (const t of [1000, 1100, 1200]) press(at('more'), t)
  expect(more).toHaveBeenCalledTimes(3)
  for (const t of [3000, 3100]) press(at('delete'), t)
  expect(remove).toHaveBeenCalledTimes(2)
})
