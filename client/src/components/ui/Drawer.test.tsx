// @vitest-environment jsdom
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { Drawer } from './index'

it('names the dialog, wraps keyboard focus in both directions, and restores the opener on Escape', () => {
  // jsdom has no layout. Give visible controls the rects tabbable would see in a browser.
  const rects = vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.hidden ? [] : [{}]) as unknown as DOMRectList
  })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  function Example() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button onClick={() => setOpen(true)}>Open meter</button>
        <Drawer open={open} onClose={() => setOpen(false)} title="Meter readings" footer={<button>Done</button>}>
          <input aria-label="Filter" autoFocus />
          <button disabled>Disabled</button>
          <button hidden>Hidden</button>
        </Drawer>
      </>
    )
  }
  try {
    flushSync(() => root.render(<Example />))
    const opener = host.querySelector('button')!
    opener.focus()
    flushSync(() => opener.click())
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Meter readings')
    const close = dialog.querySelector<HTMLButtonElement>('[aria-label="Close"]')!
    const done = Array.from(dialog.querySelectorAll('button')).find((button) => button.textContent === 'Done')!
    expect(document.activeElement).toBe(dialog.querySelector('input'))
    close.focus()
    const tab = (shiftKey = false) => {
      const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, shiftKey })
      document.activeElement?.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    tab(true)
    expect(document.activeElement).toBe(done)
    tab()
    expect(document.activeElement).toBe(close)
    flushSync(() => close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(opener)
  } finally {
    flushSync(() => root.unmount())
    host.remove()
    rects.mockRestore()
  }
})
