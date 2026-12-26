// ============================================================================
// Forms: a controlled form as a grid: columns and rows by their share of
// the page, cells that span them, and the drawings laid over ranges of them.
// One description draws both the paper (GridSheet, printed or saved as PDF)
// and the workbook (lib/xlsxForm), so the two never differ in shape.
// ============================================================================

export interface GCell {
  r: number
  c: number
  rs?: number
  cs?: number
  v?: string | number
  bold?: boolean
  align?: 'left' | 'center' | 'right'
  valign?: 'top' | 'middle'
  /** Points. */
  size?: number
  /** #RRGGBB. */
  fill?: string
  color?: string
  /** Ruled on all four sides unless false. */
  border?: boolean
  /** Left blank where the form wants a value: marked on the screen, never on paper or in the workbook. */
  hole?: boolean
  /** The whole text, where it did not fit its cell at the smallest type and `v` is cut. */
  cut?: string
}

export interface GImage {
  src: string
  /** Its own size in pixels: the workbook fits it into its range by them. */
  w: number
  h: number
  r: number
  c: number
  rs: number
  cs: number
}

export interface GPage {
  /** The worksheet's name. */
  name: string
  /** The paper stands; without it, it lies. */
  portrait?: boolean
  /** Each column's share of the page's width. */
  cols: number[]
  /** Each row's share of the page's height. */
  rows: number[]
  cells: GCell[]
  images: GImage[]
}

/** The paper every form is laid out on: A4 lying, less its margins. */
export const PAGE_W_MM = 273
export const PAGE_H_MM = 190
/** A page's width and height, in mm: a standing one is the lying one turned. */
export const pageSize = (portrait = false): { w: number; h: number } => (portrait ? { w: PAGE_H_MM, h: PAGE_W_MM } : { w: PAGE_W_MM, h: PAGE_H_MM })

export type CellStyle = Omit<GCell, 'r' | 'c' | 'rs' | 'cs' | 'v' | 'cut'>

const PT_MM = 25.4 / 72
/** The smallest type a cell's text is brought down to, in points. */
const SMALLEST = 4
/** What a cell loses to its padding and border, in mm. */
const INSET_MM = 1.4

/** How wide a character is, in ems, a little over what the forms' font has. */
const charWidth = (ch: string, bold: boolean) => (/[MWmw@%]/.test(ch) ? 0.88 : /[A-Z×Ø]/.test(ch) ? 0.62 : /[iljtfrI .,;:'|()/-]/.test(ch) ? 0.34 : 0.53) * (bold ? 1.05 : 1)

/** How many lines a text takes in this width, in ems: broken at its spaces and after its hyphens, and inside a word longer than the line. */
export function linesOf(text: string, ems: number, bold = false): number {
  let lines = 0
  for (const part of text.split('\n')) {
    let used = 0
    lines++
    for (const word of part.split(/(?<=[\s-])/)) {
      const width = Array.from(word).reduce((n, ch) => n + charWidth(ch, bold), 0)
      // A space at the line's end takes no room.
      const spare = /\s$/.test(word) ? 0.34 : 0
      if (used > 0 && used + width - spare > ems) {
        lines++
        used = 0
      }
      used += width
      while (used - spare > ems) {
        lines++
        used -= ems
      }
    }
  }
  return lines
}

/** The cell with its type brought down until its text fits; what does not fit at the smallest is cut, and says so. */
export function fitCell(cell: GCell, widthMm: number, heightMm: number): GCell {
  if (typeof cell.v !== 'string' || cell.v === '') return cell
  const fits = (text: string, size: number) => {
    const lines = linesOf(text, (widthMm - INSET_MM) / (size * PT_MM), cell.bold)
    // One line is always let be: a low row holds it as the paper does.
    return lines === 1 || lines * size * PT_MM * 1.12 <= heightMm
  }
  const wanted = cell.size ?? 8
  // Most texts are short: at the widest character's width they are on one line.
  if (cell.v.length * 0.93 * wanted * PT_MM <= widthMm - INSET_MM && !cell.v.includes('\n')) return cell
  for (let size = wanted; size >= Math.min(SMALLEST, wanted); size -= 0.5) if (fits(cell.v, size)) return size === wanted ? cell : { ...cell, size }
  const size = Math.min(SMALLEST, wanted)
  let [low, high] = [0, cell.v.length]
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (fits(`${cell.v.slice(0, mid)}…`, size)) low = mid
    else high = mid - 1
  }
  return { ...cell, v: `${cell.v.slice(0, low)}…`, size, cut: cell.v }
}

/** A page being laid out: rows are added top to bottom, cells placed by row and column. */
export class GridBuilder {
  readonly rows: number[] = []
  readonly cells: GCell[] = []
  readonly images: GImage[] = []
  constructor(readonly name: string, readonly cols: number[], readonly portrait = false) {}

  /** Adds a row of this height (mm before the page is fitted) and returns its index. */
  row(height: number): number {
    this.rows.push(height)
    return this.rows.length - 1
  }

  /** A cell from column `c` to `cEnd` (inclusive), `rs` rows tall. */
  put(r: number, c: number, cEnd: number, v: string | number | undefined, style: CellStyle = {}, rs = 1): void {
    this.cells.push({ r, c, cs: cEnd - c + 1, rs, v, ...style })
  }

  image(img: { src: string; w: number; h: number }, r: number, c: number, cEnd: number, rs = 1): void {
    this.images.push({ ...img, r, c, cs: cEnd - c + 1, rs })
  }

  /** The page as it is drawn, spread over the whole paper, each text brought to a size its cell holds. */
  page(): GPage {
    const share = (sizes: readonly number[], from: number, count: number) => sizes.slice(from, from + count).reduce((a, b) => a + b, 0) / sizes.reduce((a, b) => a + b, 0)
    const { w, h } = pageSize(this.portrait)
    const cells = this.cells.map((c) => fitCell(c, share(this.cols, c.c, c.cs ?? 1) * w, share(this.rows, c.r, c.rs ?? 1) * h))
    return { name: this.name, ...(this.portrait ? { portrait: true } : {}), cols: this.cols, rows: this.rows, cells, images: this.images }
  }
}
