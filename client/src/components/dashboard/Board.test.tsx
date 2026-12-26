// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normaliseDashboardLayouts, type DashboardLayoutItem } from '@qc/shared/kpi'
import { Board, BoardContext, type BoardState } from './Board'

// A row of cards on the board: its box is as tall as the cards, whatever height the layout was saved with. jsdom lays
// nothing out, so the height of what stands in the box is given here.

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let cards = 0
let host: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1400)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    // The cards' own height shows only while their box is let go; else it is the box's, too low to say anything.
    return this.style.flex.startsWith('none') || this.style.flex.startsWith('0 0') ? cards : 20
  })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const stored = [
  { i: 'g.tiles', x: 0, y: 0, w: 12, h: 4 },
  { i: 'g.trend', x: 0, y: 4, w: 12, h: 8 },
]
function draw(over: Partial<BoardState> = {}) {
  const state: BoardState = { layouts: normaliseDashboardLayouts({ general: stored }), editing: false, setLayout: () => {}, setLabel: () => {}, setHidden: () => {}, ...over }
  act(() =>
    root.render(
      <BoardContext.Provider value={state}>
        <Board page="general" widgets={[{ id: 'g.tiles', title: 'Tiles', labelled: false, node: <p id="tiles">cards</p> }, { id: 'g.trend', title: 'Trend', node: <p id="trend">chart</p> }]} />
      </BoardContext.Provider>,
    ),
  )
}
const box = (id: string) => host.querySelector<HTMLElement>(`#${id}`)!.closest<HTMLElement>('.react-grid-item')!
const top = (id: string) => Number(/translate\([^,]+,\s*(-?\d+)px\)/.exec(box(id).style.transform)?.[1])

describe('a row of cards on the board', () => {
  it('gets a box as tall as the cards when the saved one is lower, and what is under it moves down', () => {
    cards = 230
    draw()
    expect(box('tiles').style.height).toBe('244px')
    expect(top('trend')).toBe(244 + 16)
  })
  it('gives the rows back when the cards are lower again, down to the height saved', () => {
    cards = 230
    draw()
    cards = 100
    draw()
    expect(box('tiles').style.height).toBe('192px')
    expect(top('trend')).toBe(192 + 16)
  })
  it('does not write the borrowed rows into the layout being arranged', () => {
    cards = 230
    const setLayout = vi.fn<(page: string, layout: DashboardLayoutItem[]) => void>()
    draw({ editing: true, setLayout })
    for (const [, layout] of setLayout.mock.calls) expect(layout.find((it) => it.i === 'g.tiles')?.h).toBe(4)
  })
  it('does not let the browser scroll the page while a corner is pulled', () => {
    draw({ editing: true })
    const press = (el: Element) => {
      const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      act(() => void el.dispatchEvent(e))
      return e.defaultPrevented
    }
    expect(press(box('trend').querySelector('.react-resizable-handle')!)).toBe(true)
    expect(press(host.querySelector('#trend')!)).toBe(false)
  })
})
