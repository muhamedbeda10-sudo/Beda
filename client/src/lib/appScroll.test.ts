// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { APP_SCROLL_ATTR, isStuck } from './appScroll'

/** jsdom lays nothing out: the element stands where the test says. */
function at<T extends HTMLElement>(el: T, top: number): T {
  el.getBoundingClientRect = () => ({ top }) as DOMRect
  return el
}

function strip(top: number, position = 'sticky', stickAt = '0px'): HTMLElement {
  const el = at(document.createElement('div'), top)
  el.style.position = position
  el.style.top = stickAt
  return el
}

/** The shell's scrolling box, 65 px down: the app's header stands over it. */
function inShell(el: HTMLElement, padding = '0px'): HTMLElement {
  const main = at(document.createElement('main'), 65)
  main.style.paddingTop = padding
  main.setAttribute(APP_SCROLL_ATTR, '')
  main.append(el)
  document.body.append(main)
  return el
}

afterEach(() => document.body.replaceChildren())

describe('isStuck', () => {
  it('counts from the box the page scrolls in, not from the window', () => {
    expect(isStuck(inShell(strip(65)))).toBe(true)
    expect(isStuck(inShell(strip(66)))).toBe(false)
    expect(isStuck(inShell(strip(300)))).toBe(false)
  })

  it('counts the distance the element sticks at', () => {
    expect(isStuck(inShell(strip(77, 'sticky', '12px')))).toBe(true)
    expect(isStuck(inShell(strip(90, 'sticky', '12px')))).toBe(false)
  })

  it('counts from under the padding of the box', () => {
    expect(isStuck(inShell(strip(77), '12px'))).toBe(true)
    expect(isStuck(inShell(strip(78), '12px'))).toBe(false)
    // Reaching over the padding, up to the header.
    expect(isStuck(inShell(strip(65, 'sticky', '-12px'), '12px'))).toBe(true)
    expect(isStuck(inShell(strip(77, 'sticky', '-12px'), '12px'))).toBe(false)
  })

  it('counts from the window where there is no shell', () => {
    const el = strip(0)
    document.body.append(el)
    expect(isStuck(el)).toBe(true)
    at(el, 40)
    expect(isStuck(el)).toBe(false)
  })

  it('is never stuck while it does not stick', () => {
    expect(isStuck(inShell(strip(0, 'static')))).toBe(false)
  })
})
