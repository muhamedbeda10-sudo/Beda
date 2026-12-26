// ============================================================================
// Forms: a form's page as a grid: columns and rows by their share of the
// page, cells that span them, and the drawings laid over ranges of them. The
// client draws the paper and the workbook from it (client: components/sheets/
// grid); an issued form is kept as its pages, so it prints again as it was.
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
  /** What the cell holds, in the form's words ("10:00 · M"), where it holds a value or a place to write one: such a cell can be changed before printing. The form's own words have no name, and are never changed. */
  name?: string
  /** What its row is of, where rows move as items or coils are added: a change follows it, not the row's place. */
  of?: string
  /** The form's own words at the start of the cell, before its value: "Remarks : ". */
  lead?: string
  /** The size asked for, where `size` was brought down to fit the text. */
  full?: number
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
  /** The one record the page is of; none where it holds several. */
  of?: string
  /** The paper stands; without it, it lies. */
  portrait?: boolean
  /** Each column's share of the page's width. */
  cols: number[]
  /** Each row's share of the page's height. */
  rows: number[]
  cells: GCell[]
  images: GImage[]
}

/** A cell's name in its form's pages: the page, the row and the column. */
export const cellId = (page: number, cell: Pick<GCell, 'r' | 'c'>): string => `${page}:${cell.r}:${cell.c}`

/** The value of a cell, whole though it is cut on the paper, without the form's own words before it. */
export function cellText(cell: GCell): string {
  const text = cell.cut ?? (cell.v === undefined ? '' : String(cell.v))
  return cell.lead !== undefined && text.startsWith(cell.lead) ? text.slice(cell.lead.length) : text
}
