// ============================================================================
// Forms: a form's pages drawn from their grids (./grid): on paper at the
// page's own size, each grid a page; on the screen the same pages scaled to
// the width they are given. Paper is white whatever the theme.
// ============================================================================

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { PRINT_PENDING_ATTR } from '@/components/print/usePrint'
import { pageSize, type GCell, type GImage, type GPage } from './grid'

const FONT = "Calibri, Carlito, 'Segoe UI', 'IBM Plex Sans Arabic', Arial, sans-serif"
const MM_PX = 96 / 25.4

/** How much of the box's width a standing page leaves beside it, as a share of its own. */
const STANDING_ROOM = 1.15

/** A blank the form wants filled, on the screen. The sheet is white paper in both themes, so the colour is one. */
const HOLE_FILL = '#FFF3C4'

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

/** One page at the paper's size; with `marks`, the blanks still to fill are coloured. */
export function GridPageView({ page, marks = false }: { page: GPage; marks?: boolean }) {
  const { w, h } = pageSize(page.portrait)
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
      {page.cells.map((cell, i) => (
        <div key={i} dir="auto" style={cellStyle(cell, marks)}>{cell.v ?? ''}</div>
      ))}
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

/** The pages on the screen, each scaled to the width of its box. */
export function SheetPreview({ pages, marks = false }: { pages: GPage[]; marks?: boolean }) {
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
    <div ref={box} className="space-y-4">
      {pages.map((page, i) => {
        const { w, h } = pageSize(page.portrait)
        // A standing page is a little narrower than the box: at its whole width it would be taller than two screens.
        const scale = Math.min(1.25, Math.max(0.1, width / ((page.portrait ? w * STANDING_ROOM : w) * MM_PX)))
        return (
          <div key={i} className="mx-auto overflow-hidden rounded-md bg-white shadow-card ring-1 ring-slate-300 dark:ring-slate-600" style={{ width: w * MM_PX * scale + 16, height: h * MM_PX * scale + 16, padding: 8 }} role="img" aria-label={`${page.name}, page ${i + 1} of ${pages.length}`}>
            <div style={{ width: w * MM_PX, height: h * MM_PX, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
              <GridPageView page={page} marks={marks} />
            </div>
          </div>
        )
      })}
    </div>
  )
}
