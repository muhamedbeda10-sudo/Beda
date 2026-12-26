// Writes a workbook of forms (.xlsx): each sheet a page laid out as a grid —
// merged cells, ruled borders, fonts, fills and alignment — with its drawings
// placed over their cells, set to print on one A4 page lying. The companion of
// ./xlsxWrite (plain tables); the grid is components/sheets/grid's, the same
// one the paper is drawn from, so the workbook has the paper's shape.

import { strToU8, zipSync } from 'fflate'
import { pageSize, type GCell, type GPage } from '@/components/sheets/grid'
import { columnLetter, escapeXml, sheetName } from './xlsxWrite'

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
const DRAW_NS = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main'

/** The page in Excel's units: the columns' widths add up to this many characters, the rows' heights to this many points. */
const TOTAL_CHARS = 150
const TOTAL_POINTS = 540
/** A standing page is as wide as a lying one is tall, and as tall as it is wide. */
const totalsOf = (page: Pick<GPage, 'portrait'>) => {
  const [lying, own] = [pageSize(), pageSize(page.portrait)]
  return { chars: (TOTAL_CHARS * own.w) / lying.w, points: (TOTAL_POINTS * own.h) / lying.h }
}
const EMU_PER_PX = 9525
const IMAGE_PAD_PX = 4

/** A column's width in pixels, as Excel draws a width in characters. */
export const columnPx = (chars: number) => Math.round(chars * 7 + 5)
const rowPx = (points: number) => (points * 96) / 72

// eslint-disable-next-line no-control-regex
const clean = (s: string) => s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
const argb = (hex: string) => `FF${hex.replace('#', '').toUpperCase()}`

/** The fonts, fills and cell formats the cells use, each written once. */
class Styles {
  private fonts = new Map<string, number>([['<font><sz val="11"/><name val="Calibri"/></font>', 0]])
  private fills = new Map<string, number>([['<fill><patternFill patternType="none"/></fill>', 0], ['<fill><patternFill patternType="gray125"/></fill>', 1]])
  private xfs = new Map<string, number>([['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>', 0]])

  private id(map: Map<string, number>, xml: string): number {
    const known = map.get(xml)
    if (known !== undefined) return known
    map.set(xml, map.size)
    return map.size - 1
  }

  of(cell: GCell): number {
    const font = this.id(this.fonts, `<font>${cell.bold ? '<b/>' : ''}<sz val="${cell.size ?? 8}"/>${cell.color ? `<color rgb="${argb(cell.color)}"/>` : ''}<name val="Calibri"/></font>`)
    const fill = cell.fill ? this.id(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="${argb(cell.fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0
    const border = cell.border === false ? 0 : 1
    const align = `<alignment horizontal="${cell.align ?? 'center'}" vertical="${cell.valign === 'top' ? 'top' : 'center'}" wrapText="1"/>`
    return this.id(this.xfs, `<xf numFmtId="0" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`)
  }

  xml(): string {
    const list = (map: Map<string, number>) => Array.from(map.keys()).join('')
    const side = (name: string) => `<${name} style="thin"><color auto="1"/></${name}>`
    return (
      XML_HEAD +
      `<styleSheet xmlns="${MAIN_NS}">` +
      `<fonts count="${this.fonts.size}">${list(this.fonts)}</fonts>` +
      `<fills count="${this.fills.size}">${list(this.fills)}</fills>` +
      `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="${this.xfs.size}">${list(this.xfs)}</cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
      `</styleSheet>`
    )
  }
}

function sheetXml(page: GPage, styles: Styles, hasDrawing: boolean): string {
  const colSum = page.cols.reduce((a, b) => a + b, 0)
  const rowSum = page.rows.reduce((a, b) => a + b, 0)
  const widths = page.cols.map((w) => (w / colSum) * totalsOf(page).chars)
  const heights = page.rows.map((h) => (h / rowSum) * totalsOf(page).points)
  // Every cell of a merged range carries the range's format, so its border is drawn all round.
  const grid: (string | undefined)[][] = page.rows.map(() => [])
  const merges: string[] = []
  for (const cell of page.cells) {
    const style = styles.of(cell)
    const rs = cell.rs ?? 1
    const cs = cell.cs ?? 1
    for (let r = cell.r; r < cell.r + rs; r++) {
      for (let c = cell.c; c < cell.c + cs; c++) {
        const ref = `${columnLetter(c)}${r + 1}`
        const first = r === cell.r && c === cell.c
        const v = first ? (cell.cut ?? cell.v) : undefined
        if (typeof v === 'number' && Number.isFinite(v)) grid[r][c] = `<c r="${ref}" s="${style}"><v>${v}</v></c>`
        else if (typeof v === 'string' && v !== '') grid[r][c] = `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(clean(v))}</t></is></c>`
        else grid[r][c] = `<c r="${ref}" s="${style}"/>`
      }
    }
    if (rs > 1 || cs > 1) merges.push(`<mergeCell ref="${columnLetter(cell.c)}${cell.r + 1}:${columnLetter(cell.c + cs - 1)}${cell.r + rs}"/>`)
  }
  const rows = grid.map((cells, r) => `<row r="${r + 1}" ht="${heights[r].toFixed(2)}" customHeight="1">${cells.filter(Boolean).join('')}</row>`).join('')
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w.toFixed(2)}" customWidth="1"/>`).join('')
  return (
    XML_HEAD +
    `<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">` +
    `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<dimension ref="A1:${columnLetter(page.cols.length - 1)}${page.rows.length}"/>` +
    `<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="15"/>` +
    `<cols>${cols}</cols>` +
    `<sheetData>${rows}</sheetData>` +
    (merges.length ? `<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>` : '') +
    `<printOptions horizontalCentered="1" verticalCentered="1"/>` +
    `<pageMargins left="0.3" right="0.3" top="0.3" bottom="0.3" header="0.1" footer="0.1"/>` +
    `<pageSetup paperSize="9" orientation="${page.portrait ? 'portrait' : 'landscape'}" fitToWidth="1" fitToHeight="1"/>` +
    (hasDrawing ? `<drawing r:id="rId1"/>` : '') +
    `</worksheet>`
  )
}

/** Where a drawing sits: fitted whole into its range of cells, centred, at its own shape. */
export function imageAnchor(page: GPage, image: GPage['images'][number]): { col: number; colOff: number; row: number; rowOff: number; cx: number; cy: number } {
  const colSum = page.cols.reduce((a, b) => a + b, 0)
  const rowSum = page.rows.reduce((a, b) => a + b, 0)
  const colW = page.cols.map((w) => columnPx((w / colSum) * totalsOf(page).chars))
  const rowH = page.rows.map((h) => rowPx((h / rowSum) * totalsOf(page).points))
  const span = (sizes: number[], from: number, count: number) => sizes.slice(from, from + count).reduce((a, b) => a + b, 0)
  const boxW = span(colW, image.c, image.cs) - IMAGE_PAD_PX * 2
  const boxH = span(rowH, image.r, image.rs) - IMAGE_PAD_PX * 2
  const k = Math.min(boxW / image.w, boxH / image.h)
  const w = Math.max(1, image.w * k)
  const h = Math.max(1, image.h * k)
  // The cell the drawing starts in, and how far into it.
  const place = (sizes: number[], from: number, offset: number) => {
    let i = from
    let left = offset
    while (i < sizes.length - 1 && left >= sizes[i]) left -= sizes[i++]
    return { i, left }
  }
  const x = place(colW, image.c, IMAGE_PAD_PX + (boxW - w) / 2)
  const y = place(rowH, image.r, IMAGE_PAD_PX + (boxH - h) / 2)
  return { col: x.i, colOff: Math.round(x.left * EMU_PER_PX), row: y.i, rowOff: Math.round(y.left * EMU_PER_PX), cx: Math.round(w * EMU_PER_PX), cy: Math.round(h * EMU_PER_PX) }
}

function drawingXml(page: GPage, relOf: (src: string) => string): string {
  const anchors = page.images.map((image, i) => {
    const a = imageAnchor(page, image)
    return (
      `<xdr:oneCellAnchor><xdr:from><xdr:col>${a.col}</xdr:col><xdr:colOff>${a.colOff}</xdr:colOff><xdr:row>${a.row}</xdr:row><xdr:rowOff>${a.rowOff}</xdr:rowOff></xdr:from>` +
      `<xdr:ext cx="${a.cx}" cy="${a.cy}"/>` +
      `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${i + 2}" name="Picture ${i + 1}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
      `<xdr:blipFill><a:blip r:embed="${relOf(image.src)}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
      `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${a.cx}" cy="${a.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>` +
      `<xdr:clientData/></xdr:oneCellAnchor>`
    )
  })
  return XML_HEAD + `<xdr:wsDr xmlns:xdr="${DRAW_NS}" xmlns:a="${A_NS}" xmlns:r="${REL_NS}">${anchors.join('')}</xdr:wsDr>`
}

/**
 * The bytes of a workbook with one sheet per page. `media` holds each drawing's PNG bytes by its address; a drawing
 * without bytes is left out (the cells stay).
 */
export function writeFormWorkbook(pages: GPage[], media: Map<string, Uint8Array>): Uint8Array {
  if (pages.length === 0) throw new Error('A workbook needs at least one sheet.')
  const taken = new Set<string>()
  const named = pages.map((p) => ({ ...p, name: sheetName(p.name, taken), images: p.images.filter((i) => media.has(i.src)) }))
  const styles = new Styles()
  const files: Record<string, Uint8Array> = {}
  const mediaName = new Map<string, string>()
  for (const src of new Set(named.flatMap((p) => p.images.map((i) => i.src)))) {
    const file = `image${mediaName.size + 1}.png`
    mediaName.set(src, file)
    files[`xl/media/${file}`] = media.get(src)!
  }
  const overrides: string[] = []
  named.forEach((page, i) => {
    const n = i + 1
    const drawn = page.images.length > 0
    files[`xl/worksheets/sheet${n}.xml`] = strToU8(sheetXml(page, styles, drawn))
    overrides.push(`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    if (!drawn) return
    const sources = Array.from(new Set(page.images.map((im) => im.src)))
    files[`xl/worksheets/_rels/sheet${n}.xml.rels`] = strToU8(
      XML_HEAD + `<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL_NS}/drawing" Target="../drawings/drawing${n}.xml"/></Relationships>`,
    )
    files[`xl/drawings/drawing${n}.xml`] = strToU8(drawingXml(page, (src) => `rId${sources.indexOf(src) + 1}`))
    files[`xl/drawings/_rels/drawing${n}.xml.rels`] = strToU8(
      XML_HEAD +
        `<Relationships xmlns="${PKG_REL}">` +
        sources.map((src, k) => `<Relationship Id="rId${k + 1}" Type="${REL_NS}/image" Target="../media/${mediaName.get(src)}"/>`).join('') +
        `</Relationships>`,
    )
    overrides.push(`<Override PartName="/xl/drawings/drawing${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`)
  })
  files['[Content_Types].xml'] = strToU8(
    XML_HEAD +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Default Extension="png" ContentType="image/png"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      overrides.join('') +
      `</Types>`,
  )
  files['_rels/.rels'] = strToU8(
    XML_HEAD + `<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  )
  files['xl/workbook.xml'] = strToU8(
    XML_HEAD +
      `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets>` +
      named.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
      `</sheets></workbook>`,
  )
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    XML_HEAD +
      `<Relationships xmlns="${PKG_REL}">` +
      named.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${named.length + 1}" Type="${REL_NS}/styles" Target="styles.xml"/>` +
      `</Relationships>`,
  )
  files['xl/styles.xml'] = strToU8(styles.xml())
  return zipSync(files, { level: 6 })
}

/** The pages' drawings fetched as bytes; one that cannot be fetched is left out. */
export async function loadFormMedia(pages: GPage[]): Promise<Map<string, Uint8Array>> {
  const media = new Map<string, Uint8Array>()
  await Promise.all(
    Array.from(new Set(pages.flatMap((p) => p.images.map((i) => i.src)))).map(async (src) => {
      try {
        const res = await fetch(src)
        if (res.ok) media.set(src, new Uint8Array(await res.arrayBuffer()))
      } catch {
        // The workbook goes without this drawing.
      }
    }),
  )
  return media
}
