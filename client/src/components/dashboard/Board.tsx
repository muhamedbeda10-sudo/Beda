// ============================================================================
// §15 — the board: the dashboard's charts on a 12-column grid an administrator
// can rearrange. Each chart keeps its own scroll inside its box, so a small
// box still shows a whole chart; a row of cards has a box as tall as it needs
// (fit.ts). On a narrow screen the grid gives way to a
// stack in the layout's reading order: nothing to drag on a tablet, and no box
// either — each widget is as tall as it is, so the page has one scroll and a
// finger on a table moves the page, not a box inside it.
// ============================================================================

import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { GridLayout, useContainerWidth, verticalCompactor, type Layout } from 'react-grid-layout'
import 'react-grid-layout/css/styles.css'
import { BarChart3, Eye, EyeOff, GripVertical, LayoutGrid, LineChart, Pencil, PieChart, Table2 } from 'lucide-react'
import { DASHBOARD_COLS, DASHBOARD_HINT_MAX, DASHBOARD_ROW_HEIGHT, DASHBOARD_TITLE_MAX, DASHBOARD_WIDGETS, normaliseDashboardLayout, type DashboardLayoutItem, type DashboardLayouts, type DashboardPage } from '@qc/shared/kpi'
import { Button, Field, Input, Modal } from '@/components/ui'
import { cn } from '@/lib/utils'
import { ChartFillContext } from './charts'
import { BOARD_GAP, fittedLayout, keptLayout, rowsFor } from './fit'

export interface BoardWidget {
  id: string
  title: string
  node: ReactNode
  /** False when the node is a row of cards: no section header of its own to carry a custom name, and a box never lower than the cards. */
  labelled?: boolean
}

/** The name and description an administrator gave a widget; a Section inside the widget shows them in place of its own. */
export const WidgetLabelContext = createContext<{ title?: string; hint?: string }>({})

export interface BoardState {
  layouts: DashboardLayouts
  /** True while an administrator is moving things: handles show and the grid takes drags. */
  editing: boolean
  setLayout: (page: DashboardPage, layout: DashboardLayoutItem[]) => void
  /** Name and describe one widget; empty strings put the code's own back. */
  setLabel: (page: DashboardPage, id: string, label: { title: string; hint: string }) => void
  /** Put a widget away on this administrator's board, or show it again. */
  setHidden: (page: DashboardPage, id: string, hidden: boolean) => void
}

export const BoardContext = createContext<BoardState>({ layouts: { general: [], details: [], comparisons: [] }, editing: false, setLayout: () => {}, setLabel: () => {}, setHidden: () => {} })

/** Below this width the grid is a stack: phones and tablets read, they do not arrange. */
export const BOARD_GRID_MIN_WIDTH = 1024

/**
 * Whether the boards of a page are stacked: measured on the page's own
 * column (the boards are as wide as it), for what lives outside any board —
 * the Arrange button, offered only where there is a grid to arrange.
 */
export function useBoardsStacked(): { ref: RefObject<HTMLDivElement>; stacked: boolean } {
  const { width, containerRef, mounted } = useContainerWidth()
  return { ref: containerRef as unknown as RefObject<HTMLDivElement>, stacked: mounted && width < BOARD_GRID_MIN_WIDTH }
}

/**
 * The grid's own touch sizes, for a finger arranging on a tablet turned
 * landscape: the resize corner (the library's is 20 px and shows only under a
 * hovering mouse) 40 px and always shown, its mark larger.
 */
const GRID_TOUCH =
  'touch:[&_.react-resizable-handle]:h-10 touch:[&_.react-resizable-handle]:w-10 touch:[&_.react-resizable-handle]:opacity-100 touch:[&_.react-resizable-handle::after]:bottom-1.5 touch:[&_.react-resizable-handle::after]:right-1.5 touch:[&_.react-resizable-handle::after]:h-3 touch:[&_.react-resizable-handle::after]:w-3 touch:[&_.react-resizable-handle::after]:border-b-[3px] touch:[&_.react-resizable-handle::after]:border-r-[3px]'

/**
 * A row of cards in its box: it fills the box, and tells how many rows of the grid it needs at this width — its own
 * height, the bar above it while arranging included. Its height is read with the box let go for a moment, so it is
 * the cards' own and not the box's.
 */
function CardsBox({ id, title, onRows, children }: { id: string; title?: string; onRows: (id: string, rows: number) => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  /** What was told last: the board is told a change only, or each of its draws would ask it for another. */
  const told = useRef(0)
  const measure = useCallback(() => {
    const el = ref.current
    if (!el) return
    el.style.flex = 'none'
    const own = el.offsetHeight
    el.style.flex = ''
    const rows = rowsFor(el.offsetTop + own)
    if (own === 0 || rows === told.current) return
    told.current = rows
    onRows(id, rows)
  }, [id, onRows])
  // After every draw: new figures can be longer or shorter in a box that did not change.
  useLayoutEffect(measure)
  // The width of the box, and the letters: a font that arrives after the cards wraps their words anew.
  useLayoutEffect(() => {
    void document.fonts?.ready.then(measure)
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const sized = new ResizeObserver(measure)
    sized.observe(el)
    return () => sized.disconnect()
  }, [measure])
  return (
    <div ref={ref} className="flex min-h-0 flex-1 flex-col">
      {title && <p className="mb-1 shrink-0 text-sm font-bold">{title}</p>}
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  )
}

export function Board({ page, widgets, className }: { page: DashboardPage; widgets: BoardWidget[]; className?: string }) {
  const { layouts, editing, setLayout, setLabel, setHidden } = useContext(BoardContext)
  const [labelling, setLabelling] = useState<DashboardLayoutItem | null>(null)
  const { width, containerRef, mounted } = useContainerWidth()
  // The library types the ref for React 19; React 18's ref attribute wants the older shape.
  const ref = containerRef as unknown as RefObject<HTMLDivElement>
  const ids = widgets.map((w) => w.id).join('|')
  // The layout of the widgets on screen: a widget with no place yet gets one below the rest; one an administrator hid is left out.
  const layout = useMemo(() => {
    const present = new Set(ids.split('|'))
    return normaliseDashboardLayout(page, layouts[page]).filter((it) => present.has(it.i) && !it.hidden)
  }, [layouts, page, ids])
  const hiddenCount = useMemo(() => normaliseDashboardLayout(page, layouts[page]).filter((it) => it.hidden).length, [layouts, page])
  // The rows each row of cards needs, as measured on this screen; never saved.
  const [needed, setNeeded] = useState<Record<string, number>>({})
  const onRows = useCallback((id: string, rows: number) => setNeeded((prev) => (prev[id] === rows ? prev : { ...prev, [id]: rows })), [])
  const drawn = useMemo(() => fittedLayout(layout, needed), [layout, needed])
  const order = useMemo(() => [...layout].sort((a, b) => a.y - b.y || a.x - b.x).map((it) => it.i), [layout])
  const byId = new Map(widgets.map((w) => [w.id, w]))
  const stacked = mounted && width < BOARD_GRID_MIN_WIDTH

  if (layout.length === 0 && hiddenCount > 0) {
    return (
      <div ref={ref} className={cn('rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-muted dark:border-slate-700', className)}>
        Every chart here is hidden. {editing ? 'Open Charts to show some again.' : 'An administrator shows them again from Arrange → Charts.'}
      </div>
    )
  }

  if (stacked) {
    return (
      <div ref={ref} className={cn('space-y-4', className)}>
        {order.map((id) => {
          const w = byId.get(id)
          const it = layout.find((x) => x.i === id)
          // No box: the widget is as tall as it is, its long lists cut short by their own "Show all".
          return w ? (
            <div key={id} className="min-w-0">
              <WidgetLabelContext.Provider value={{ title: it?.title, hint: it?.hint }}>
                {w.labelled === false && it?.title && <p className="mb-1 text-sm font-bold">{it.title}</p>}
                {w.node}
              </WidgetLabelContext.Provider>
            </div>
          ) : null
        })}
      </div>
    )
  }
  return (
    <div ref={ref} className={cn('-mx-2', GRID_TOUCH, className)}
      // Pulling a corner near the edge of the screen, the browser would scroll the page as it does for a text being
      // selected, and the box would run on for as long as it scrolled.
      onMouseDown={(e) => {
        if (e.target instanceof Element && e.target.closest('.react-resizable-handle')) e.preventDefault()
      }}
    >
      {mounted && (
        <GridLayout
          width={width}
          layout={drawn as Layout}
          gridConfig={{ cols: DASHBOARD_COLS, rowHeight: DASHBOARD_ROW_HEIGHT, margin: [BOARD_GAP, BOARD_GAP], containerPadding: [8, 0] }}
          dragConfig={{ enabled: editing, handle: '.board-handle' }}
          resizeConfig={{ enabled: editing, handles: ['se'] }}
          compactor={verticalCompactor}
          onLayoutChange={(next) => {
            if (editing) setLayout(page, keptLayout(next, layout, needed))
          }}
        >
          {layout.map((it) => {
            const w = byId.get(it.i)
            return (
              <div key={it.i} className={cn('flex min-h-0 flex-col', editing && 'rounded-2xl ring-2 ring-dashed ring-brand-300 dark:ring-brand-500/50')}>
                {editing && (
                  <div className="board-handle flex shrink-0 cursor-move items-center gap-1.5 rounded-t-2xl bg-action px-3 py-1 text-xs font-semibold text-white touch:min-h-[44px]">
                    <GripVertical className="h-3.5 w-3.5 shrink-0" /> <span className="min-w-0 truncate">{it.title || w?.title || it.i}</span>
                    <span className="ml-auto hidden truncate font-normal opacity-80 lg:inline">drag to move · pull the corner to size</span>
                    <button
                      type="button"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation()
                        setLabelling(it)
                      }}
                      className="ml-2 inline-flex shrink-0 items-center gap-1 rounded-md bg-white/15 px-2 py-0.5 hover:bg-white/25 touch:min-h-[36px] touch:px-3"
                      aria-label={`Name and describe: ${w?.title ?? it.i}`}
                    >
                      <Pencil className="h-3 w-3" /> Name
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation()
                        setHidden(page, it.i, true)
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white/15 px-2 py-0.5 hover:bg-white/25 touch:min-h-[36px] touch:px-3"
                      aria-label={`Hide: ${it.title || w?.title || it.i}`}
                    >
                      <EyeOff className="h-3 w-3" /> Hide
                    </button>
                  </div>
                )}
                <ChartFillContext.Provider value>
                  <WidgetLabelContext.Provider value={{ title: it.title, hint: it.hint }}>
                    {w?.labelled === false ? (
                      <CardsBox id={it.i} title={it.title} onRows={onRows}>{w.node}</CardsBox>
                    ) : (
                      <div className="min-h-0 flex-1">{w?.node}</div>
                    )}
                  </WidgetLabelContext.Provider>
                </ChartFillContext.Provider>
              </div>
            )
          })}
        </GridLayout>
      )}
      {labelling && (
        <LabelDialog
          item={labelling}
          fallback={byId.get(labelling.i)?.title ?? labelling.i}
          onClose={() => setLabelling(null)}
          onSave={(label) => {
            setLabel(page, labelling.i, label)
            setLabelling(null)
          }}
        />
      )}
    </div>
  )
}

/** Name and describe a widget: what its header reads on your board once the layout is saved. */
function LabelDialog({ item, fallback, onClose, onSave }: { item: DashboardLayoutItem; fallback: string; onClose: () => void; onSave: (label: { title: string; hint: string }) => void }) {
  const [title, setTitle] = useState(item.title ?? '')
  const [hint, setHint] = useState(item.hint ?? '')
  return (
    <Modal open onClose={onClose} title="Name this chart" icon={<Pencil className="h-5 w-5" />}>
      <div className="space-y-3">
        <p className="text-sm text-muted">The name and the description show on your dashboard once you save the layout; nobody else's changes. Leave a field empty to keep the chart's own.</p>
        <Field label="Name" hint={`Its own name: ${fallback}`}>
          <Input value={title} onChange={(e) => setTitle(e.target.value.slice(0, DASHBOARD_TITLE_MAX))} placeholder={fallback} className="min-h-[48px]" dir="auto" />
        </Field>
        <Field label="Description">
          <textarea value={hint} onChange={(e) => setHint(e.target.value.slice(0, DASHBOARD_HINT_MAX))} rows={3} dir="auto" className="input min-h-[80px] w-full" placeholder="What this chart says and when to look at it." />
        </Field>
        <div className="flex flex-wrap justify-end gap-2">
          <Button className="min-h-[44px]" onClick={() => onSave({ title: '', hint: '' })}>Use its own</Button>
          <Button className="min-h-[44px]" onClick={onClose}>Cancel</Button>
          <Button variant="primary" className="min-h-[44px]" onClick={() => onSave({ title: title.trim(), hint: hint.trim() })}>Apply</Button>
        </div>
      </div>
    </Modal>
  )
}

/** The kind of drawing a widget is, for its tile in the gallery. */
function widgetIcon(id: string) {
  const k = id.toLowerCase()
  if (k.includes('pie') || k.includes('disposition')) return PieChart
  if (k.includes('tiles')) return LayoutGrid
  if (k.includes('table') || k.includes('byorder') || k.includes('byitem') || k.includes('details') || k.includes('hold') || k.includes('discipline') || k.includes('ranking') || k.includes('suppliers')) return Table2
  if (k.includes('trend') || k.includes('bymonth') || k.includes('chart') || k.includes('monthly') || k.includes('daily')) return LineChart
  return BarChart3
}

const PAGE_NAME: Record<DashboardPage, string> = { general: 'General', details: 'Details', comparisons: 'Comparisons' }

/**
 * The gallery of every chart the dashboard has, page by page: tick a tile to
 * show it, untick it to put it away on your own board. A chart shown again goes to
 * the bottom of its page, to be dragged where it belongs. Nothing is kept
 * until the layout is saved.
 */
export function ChartGallery({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { layouts, setHidden } = useContext(BoardContext)
  const pages: DashboardPage[] = ['general', 'comparisons', 'details']
  return (
    <Modal open={open} onClose={onClose} title="Charts on the dashboard" icon={<LayoutGrid className="h-5 w-5" />} size="xl" footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
      <div className="space-y-5">
        <p className="text-sm text-muted">Tick the charts you see. A chart you untick is hidden on your dashboard once you save the layout, and nobody else's changes; tick it again and it comes back at the bottom of its page.</p>
        {pages.map((page) => {
          const items = normaliseDashboardLayout(page, layouts[page])
          const byId = new Map(items.map((it) => [it.i, it]))
          const shown = items.filter((it) => !it.hidden).length
          return (
            <section key={page}>
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-bold">
                  {PAGE_NAME[page]} <span className="font-normal text-muted">· {shown} of {items.length} shown</span>
                </h3>
                <span className="flex gap-3 text-xs font-semibold">
                  <button type="button" className="text-brand-700 hover:underline disabled:opacity-40 dark:text-brand-300 touch:min-h-[44px] touch:px-2" disabled={shown === items.length} onClick={() => items.forEach((it) => it.hidden && setHidden(page, it.i, false))}>
                    Show all
                  </button>
                  <button type="button" className="text-muted hover:underline disabled:opacity-40 touch:min-h-[44px] touch:px-2" disabled={shown === 0} onClick={() => items.forEach((it) => !it.hidden && setHidden(page, it.i, true))}>
                    Hide all
                  </button>
                </span>
              </div>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {DASHBOARD_WIDGETS[page].map((spec) => {
                  const it = byId.get(spec.id)
                  const on = !it?.hidden
                  const Icon = widgetIcon(spec.id)
                  const name = it?.title || spec.title
                  return (
                    <li key={spec.id}>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={on}
                        aria-label={`${on ? 'Hide' : 'Show'}: ${name}`}
                        onClick={() => setHidden(page, spec.id, on)}
                        className={cn('flex h-full w-full flex-col gap-2 rounded-xl p-3 text-left ring-1 transition-colors', on ? 'bg-brand-50 ring-brand-300 dark:bg-brand-500/10 dark:ring-brand-500/40' : 'bg-white opacity-70 ring-slate-200 hover:opacity-100 dark:bg-slate-900 dark:ring-slate-700')}
                      >
                        <span className="flex items-start justify-between gap-2">
                          <span className={cn('grid h-9 w-9 place-items-center rounded-lg', on ? 'bg-action text-white' : 'bg-slate-100 text-muted dark:bg-slate-800')}>
                            <Icon className="h-5 w-5" />
                          </span>
                          {on ? <Eye className="h-4 w-4 text-brand-600 dark:text-brand-300" /> : <EyeOff className="h-4 w-4 text-muted" />}
                        </span>
                        <span className="text-sm font-semibold leading-tight" dir="auto">{name}</span>
                        {it?.title && <span className="text-[11px] text-muted">{spec.title}</span>}
                        <span className={cn('mt-auto text-[11px] font-semibold uppercase tracking-wide', on ? 'text-brand-700 dark:text-brand-300' : 'text-muted')}>{on ? 'Shown' : 'Hidden'}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>
    </Modal>
  )
}
