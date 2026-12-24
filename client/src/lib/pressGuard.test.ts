// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { guardPresses } from './pressGuard'

/** A page with a Delete on it, and over it a window whose Close takes the window away. */
let remove: ReturnType<typeof vi.fn>
let release: () => void
const at = (name: string) => document.querySelector(`[data-at="${name}"]`)!

const send = (type: string, target: Element, time: number, x: number, y: number, detail = 0) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, detail })
  Object.defineProperty(e, 'timeStamp', { value: time })
  target.dispatchEvent(e)
  return e
}

/** A press as a browser reports it: down, up, click; each event's time is its own. A finger held stays `hold` ms. */
function press(target: Element, time: number, { x = 100, y = 100, hold = 0 } = {}) {
  send('pointerdown', target, time, x, y)
  send('pointerup', target, time + hold, x, y)
  return send('click', target, time + hold, x, y, 1)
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
  ['a list of suggestions', '<ul data-at="over" role="listbox"><li data-at="close">Name</li></ul>'],
  ['a menu that only says it lies over the page', '<div data-at="over" data-over=""><button data-at="close">Reply</button></div>'],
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
  press(at('delete'), 5100, { x: 125 })
  expect(remove).toHaveBeenCalledTimes(1)
  page(WINDOW)
  press(at('close'), 8000)
  press(at('delete'), 8100, { x: 130 })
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
  send('click', at('delete'), 1100, 0, 0)
  // Nor right after a press that had no click, as a drag has none.
  page(WINDOW)
  send('pointerdown', at('close'), 3000, 100, 100)
  document.querySelector('[data-at="over"]')!.remove()
  send('click', at('delete'), 3100, 0, 0)
  expect(remove).toHaveBeenCalledTimes(2)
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

it('the wait counts from the end of a press that was held', () => {
  page(WINDOW)
  press(at('close'), 1000, { hold: 900 })
  press(at('delete'), 2100)
  expect(remove).not.toHaveBeenCalled()
})

it('a window that goes as the finger lifts keeps the click of that press, and the press after it', () => {
  page('<div data-at="over" class="fixed inset-0"><div data-at="stage"></div></div>')
  at('stage').addEventListener('pointerup', () => at('over').remove())
  send('pointerdown', at('stage'), 1000, 100, 100)
  send('pointerup', at('stage'), 1050, 100, 100)
  // On a phone the browser hands the click to what lies there now; with a mouse there is none.
  send('click', at('delete'), 1050, 100, 100, 1)
  expect(remove).not.toHaveBeenCalled()
  press(at('delete'), 1200)
  expect(remove).not.toHaveBeenCalled()
  press(at('delete'), 1800)
  expect(remove).toHaveBeenCalledTimes(1)
})

it('what acts as the finger comes down hears nothing of the second press either', () => {
  page(WINDOW)
  const down = vi.fn()
  at('delete').addEventListener('pointerdown', down)
  at('delete').addEventListener('pointerup', down)
  press(at('close'), 1000)
  press(at('delete'), 1100)
  expect(down).not.toHaveBeenCalled()
})
