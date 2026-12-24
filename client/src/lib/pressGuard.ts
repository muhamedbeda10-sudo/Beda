/**
 * What lies over the page and can go with a press in it: a window, a sheet, a menu, a pick list, a bar at the screen's
 * edge, a message. One that says none of these of itself carries `data-over`.
 */
const OVER = '[role="dialog"], [role="menu"], [role="listbox"], [role="status"], [data-floating-panel], [data-over], .fixed'
/** How soon after a press (ms), and how near it (px), the next one still belongs to it; and how long a row of them does. */
const SOON = 500
const ROW = 1000
const NEAR = 30

interface Press {
  /** When the row of presses began, and when the latest of them ended. */
  first: number
  at: number
  x: number
  y: number
  /** What it was made in, when that lies over the page. */
  over: Element | null
}

/**
 * The second press of a quick double one belongs to the window the first was made in. When the first closed that window
 * (Close, Cancel, a tap beside it), the second falls on whatever lay beneath — a Delete, an Approve, a Save — and
 * presses it unread. So it does nothing. Nor does the rest of the first press itself, where a window goes as the finger
 * lifts (the photo viewer) and the browser then hands the click to what lies beneath. Later than that, or elsewhere on
 * the screen, a press counts as always; the keyboard and `click()` are not touched. Returns what takes the guard away.
 *
 * The other half, a window's own buttons just after a press opened it, is Modal's (UNREAD_MS in components/ui).
 */
export function guardPresses(): () => void {
  let last: Press | null = null
  /** The press under way is the second of a double one: none of it reaches the page. */
  let held = false
  /** The press under way has not had its click yet. */
  let open = false

  const gone = () => !!last?.over && !last.over.isConnected
  const stop = (e: Event) => {
    if (e.cancelable) e.preventDefault()
    e.stopImmediatePropagation()
  }

  // Times are the events' own, not those of their handling: a slow tablet may handle the second press late.
  const onDown = (e: PointerEvent) => {
    if (e.isPrimary === false) return
    const { timeStamp: at, clientX: x, clientY: y } = e
    held =
      !!last &&
      gone() &&
      at - last.at < SOON &&
      at - last.first < ROW &&
      Math.hypot(x - last.x, y - last.y) < NEAR
    open = true
    if (held && last) {
      last.at = at
      stop(e)
    } else last = { first: at, at, x, y, over: e.target instanceof Element ? e.target.closest(OVER) : null }
  }
  // One may be held for long: the wait counts from its end.
  const onUp = (e: PointerEvent) => {
    if (e.isPrimary === false || !last) return
    last.at = e.timeStamp
    if (held) stop(e)
    else last.first = e.timeStamp
  }
  const onClick = (e: MouseEvent) => {
    // The keyboard, a screen reader and `click()`: no press behind them.
    if (e.detail === 0 || !open) return
    open = false
    if (held || gone()) stop(e)
  }

  // On the window and on the way down: before anything on the page hears the press.
  window.addEventListener('pointerdown', onDown, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('click', onClick, true)
  return () => {
    window.removeEventListener('pointerdown', onDown, true)
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('click', onClick, true)
  }
}
