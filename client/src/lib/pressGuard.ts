/**
 * What lies over the page and can go with a press in it: a window, a sheet, a menu, a pick list, a bar at the screen's
 * edge, a message.
 */
const OVER = '[role="dialog"], [role="menu"], [role="status"], [data-floating-panel], .fixed'
/** How soon after a press (ms), and how near it (px), the next one still belongs to it; and how long a row of them does. */
const SOON = 500
const ROW = 1000
const NEAR = 30

/**
 * The second press of a quick double one belongs to the window the first was made in. When the first closed that window
 * (Close, Cancel, a tap beside it), the second falls on whatever lay beneath — a Delete, an Approve, a Save — and
 * presses it unread. So it does nothing. Later than that, or elsewhere on the screen, a press counts as always; the
 * keyboard and `click()` are not touched. Returns what takes the guard away again.
 *
 * The other half, a window's own buttons just after a press opened it, is Modal's (UNREAD_MS in components/ui).
 */
export function guardPresses(): () => void {
  let last: { first: number; at: number; x: number; y: number; over: Element | null } | null = null
  const onClick = (e: MouseEvent) => {
    // The keyboard, a screen reader and `click()`: no press behind them.
    if (e.detail === 0) return
    // The time of the press itself, not of its handling: a slow tablet may handle the second one late.
    const { timeStamp: at, clientX: x, clientY: y } = e
    const second =
      !!last?.over &&
      !last.over.isConnected &&
      at - last.at < SOON &&
      at - last.first < ROW &&
      Math.hypot(x - last.x, y - last.y) < NEAR
    if (second && last) {
      last.at = at
      e.preventDefault()
      e.stopImmediatePropagation()
      return
    }
    last = { first: at, at, x, y, over: e.target instanceof Element ? e.target.closest(OVER) : null }
  }
  // On the window and on the way down: before anything on the page hears the press.
  window.addEventListener('click', onClick, true)
  return () => window.removeEventListener('click', onClick, true)
}
