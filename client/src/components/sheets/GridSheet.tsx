// ============================================================================
// Forms: a form's pages drawn from their grids (./grid): on paper at the
// page's own size, each grid a page; on the screen the same pages scaled to
// the width they are given. Paper is white whatever the theme.
// ============================================================================

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'
import { PRINT_PENDING_ATTR } from '@/components/print/usePrint'
import { cellId, cellText } from '@qc/shared/formPages'
import { pageSize, type GCell, type GImage, type GPage } from './grid'

const FONT = "Calibri, Carlito, 'Segoe UI', 'IBM Plex Sans Arabic', Arial, sans-serif"
const MM_PX = 96 / 25.4

/** How much of the box's width a standing page leaves beside it, as a share of its own. */
const STANDING_ROOM = 1.15

/** A blank the form wants filled, on the screen. The sheet is white paper in both themes, so the colour is one. */
const HOLE_FILL = '#FFF3C4'

/** How a cell stands apart on the screen: changed by hand, proposed by the assistant, or being changed now. */
export type CellTone = 'edited' | 'proposed' | 'picked'
const TONES: Record<CellTone, CSSProperties> = {
  edited: { background: '#DBEAFE' },
  proposed: { background: '#EDE9FE', color: '#5B21B6' },
  picked: { background: '#DBEAFE', outline: '2px solid #1e46a8', outlineOffset: -2 },
}

/** Changing the form on the screen: each value can be pressed. */
export interface CellPicking {
  onPick: (cell: string) => void
  tones?: ReadonlyMap<string, CellTone>
}

function cellStyle(cell: GCell, marks: boolean): CSSProperties {
  const align = cell.align ?? 'center'
  return {
    gridColumn: `${cell.c + 1} / span ${cell.cs ?? 1}`,
    gridRow: `${cell.r + 1} / span ${cell.rs ?? 1}`,
    border: cell.border === false ? undefined : '1px solid #000',
    margin: '-1px 0 0 -1px',
    display: 'flex',
    alignItems: cell.valign === 'top' ? 'flex-start' : 'center',
    justifyContent: align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center',
    textAlign: align,
    fontSize: `${cell.size ?? 8}pt`,
    fontWeight: cell.bold ? 700 : 400,
    background: marks && cell.hole ? HOLE_FILL : cell.fill,
    color: cell.color ?? '#000',
    lineHeight: 1.12,
    padding: '0 2px',
    whiteSpace: 'pre-line',
    overflow: 'hidden',
    overflowWrap: 'anywhere',
    minWidth: 0,
    minHeight: 0,
  }
}

/** A drawing over its range of cells; while it loads, the print waits for it. */
function SheetImage({ image }: { image: GImage }) {
  const [settled, setSettled] = useState(false)
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => { if (ref.current?.complete) setSettled(true) }, [])
  return (
    <div style={{ gridColumn: `${image.c + 1} / span ${image.cs}`, gridRow: `${image.r + 1} / span ${image.rs}`, position: 'relative', minWidth: 0, minHeight: 0, pointerEvents: 'none' }}>
      <img
        ref={ref}
        src={image.src}
        alt=""
        {...(settled ? {} : { [PRINT_PENDING_ATTR]: '' })}
        onLoad={() => setSettled(true)}
        onError={() => setSettled(true)}
        style={{ position: 'absolute', inset: 3, width: 'calc(100% - 6px)', height: 'calc(100% - 6px)', objectFit: 'contain' }}
      />
    </div>
  )
}

/** The arrow keys: the nearest value on that side, by where it stands. */
function moveTo(e: KeyboardEvent<HTMLElement>): void {
  const side = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key]
  if (!side) return
  e.preventDefault()
  const from = e.currentTarget.getBoundingClientRect()
  const middle = (b: DOMRect) => [b.left + b.width / 2, b.top + b.height / 2]
  const [x, y] = middle(from)
  let best: { el: HTMLElement; far: number } | null = null
  for (const el of e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[data-cell]') ?? []) {
    const [a, b] = middle(el.getBoundingClientRect())
    const ahead = (a - x) * side[0] + (b - y) * side[1]
    const aside = Math.abs(side[0] ? b - y : a - x)
    if (ahead <= 1) continue
    const far = ahead + aside * 3
    if (!best || far < best.far) best = { el, far }
  }
  best?.el.focus()
}

/** One page at the paper's size; with `marks`, the blanks still to fill are coloured. */
export function GridPageView({ page, marks = false, index = 0, onPick, tones }: { page: GPage; marks?: boolean; index?: number } & Partial<CellPicking>) {
  const { w, h } = pageSize(page.portrait)
  const values = onPick ? page.cells.filter((c) => c.name !== undefined) : []
  const stop = values.find((c) => tones?.get(cellId(index, c)) === 'picked') ?? values[0]
  return (
    <div
      dir="ltr"
      className="grid-paper"
      style={{
        display: 'grid',
        gridTemplateColumns: page.cols.map((w) => `minmax(0, ${w}fr)`).join(' '),
        gridTemplateRows: page.rows.map((h) => `minmax(0, ${h}fr)`).join(' '),
        width: `${w}mm`,
        height: `${h}mm`,
        padding: '1px 0 0 1px',
        boxSizing: 'border-box',
        fontFamily: FONT,
        background: '#fff',
        color: '#000',
      }}
    >
      {page.cells.map((cell, i) => {
        const id = cellId(index, cell)
        const tone = tones?.get(id)
        const style = { ...cellStyle(cell, marks), ...(tone ? TONES[tone] : {}) }
        if (!onPick || cell.name === undefined) return <div key={i} dir="auto" style={style}>{cell.v ?? ''}</div>
        return (
          <div
            key={i} dir="auto" role="button" className="form-value" style={style} data-cell={id}
            // One stop for the Tab key on a page: the arrows go from value to value.
            tabIndex={cell === stop ? 0 : -1}
            aria-label={`${cell.name}: ${cellText(cell) || 'blank'}`} aria-pressed={tone === 'picked'}
            onClick={() => onPick(id)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(id) } else moveTo(e) }}
          >
            {cell.v ?? ''}
          </div>
        )
      })}
      {page.images.map((image, i) => <SheetImage key={`i${i}`} image={image} />)}
    </div>
  )
}

/** The pages as they print: each on a sheet of its own. */
export function PaperSheets({ pages }: { pages: GPage[] }) {
  return (
    <div>
      {pages.map((page, i) => (
        <div key={i} style={{ breakBefore: i > 0 ? 'page' : undefined, breakInside: 'avoid', page: page.portrait ? 'standing-form' : undefined }}>
          <GridPageView page={page} />
        </div>
      ))}
    </div>
  )
}

/** The pages on the screen, each scaled to the width of its box; `large`, at the size of the paper, scrolled sideways: a finger can press a value. */
export function SheetPreview({ pages, marks = false, large = false, onPick, tones }: { pages: GPage[]; marks?: boolean; large?: boolean } & Partial<CellPicking>) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => setWidth(el.clientWidth - 16)
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={box} className={cn('space-y-4', large && 'overflow-x-auto')}>
      {pages.map((page, i) => {
        const { w, h } = pageSize(page.portrait)
        // A standing page is a little narrower than the box: at its whole width it would be taller than two screens.
        const scale = large ? 1.25 : Math.min(1.25, Math.max(0.1, width / ((page.portrait ? w * STANDING_ROOM : w) * MM_PX)))
        return (
          <div key={i} className="mx-auto overflow-hidden rounded-md bg-white shadow-card ring-1 ring-slate-300 dark:ring-slate-600" style={{ width: w * MM_PX * scale + 16, height: h * MM_PX * scale + 16, padding: 8 }} role={onPick ? 'group' : 'img'} aria-label={`${page.name}, page ${i + 1} of ${pages.length}`}>
            <div style={{ width: w * MM_PX, height: h * MM_PX, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
              <GridPageView page={page} marks={marks} index={i} onPick={onPick} tones={tones} />
            </div>
          </div>
        )
      })}
    </div>
  )
}
