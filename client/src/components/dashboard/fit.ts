// ============================================================================
// §15 — a row of cards has nothing to scroll and nothing to cut short, so its
// box on the board is never lower than the cards in it, whatever height the
// layout keeps: a layout saved while the cards said less, or a longer text on
// a narrower screen. The layout itself is left as it was saved; the rows the
// box borrows push what is under it down and are given back when the cards
// need them no more.
// ============================================================================

import { DASHBOARD_ROW_HEIGHT, type DashboardLayoutItem } from '@qc/shared/kpi'

/** The gap between two boxes of the grid, and between two of its rows, in pixels. */
export const BOARD_GAP = 16
/** A chart's box holds at least its title and a strip of its body. */
export const CHART_MIN_ROWS = 3

/** How many rows of the grid a content of this height takes. */
export function rowsFor(px: number): number {
  return Math.max(1, Math.ceil((px + BOARD_GAP) / (DASHBOARD_ROW_HEIGHT + BOARD_GAP)))
}

/** The layout as the grid draws it: no box lower than the rows its content needs (a chart that measures nothing: CHART_MIN_ROWS). */
export function fittedLayout(layout: DashboardLayoutItem[], needed: Readonly<Record<string, number>>): (DashboardLayoutItem & { minH: number })[] {
  return layout.map((it) => {
    const minH = needed[it.i] ?? CHART_MIN_ROWS
    return { ...it, h: Math.max(it.h, minH), minH }
  })
}

/** What the grid reports, to be kept: a box standing at the height it was raised to keeps the height it was saved with. */
export function keptLayout(reported: readonly DashboardLayoutItem[], layout: DashboardLayoutItem[], needed: Readonly<Record<string, number>>): DashboardLayoutItem[] {
  const saved = new Map(layout.map((it) => [it.i, it.h]))
  return reported.map((it) => {
    const h = saved.get(it.i)
    const raised = h !== undefined && h < (needed[it.i] ?? CHART_MIN_ROWS) && it.h === (needed[it.i] ?? CHART_MIN_ROWS)
    return { i: it.i, x: it.x, y: it.y, w: it.w, h: raised ? h : it.h }
  })
}
