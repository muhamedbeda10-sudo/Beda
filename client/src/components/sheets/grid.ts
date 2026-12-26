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

export type CellStyle = Omit<GCell, 'r' | 'c' | 'rs' | 'cs' | 'v'>

/** A page being laid out: rows are added top to bottom, cells placed by row and column. */
export class GridBuilder {
  readonly rows: number[] = []
  readonly cells: GCell[] = []
  readonly images: GImage[] = []
  constructor(readonly name: string, readonly cols: number[]) {}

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

  page(): GPage {
    return { name: this.name, cols: this.cols, rows: this.rows, cells: this.cells, images: this.images }
  }
}
