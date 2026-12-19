import { buildCustomSheet } from '@/components/sheets/build'
import { describe, expect, it } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { GridBuilder } from '@/components/sheets/grid'
import { imageAnchor, writeFormWorkbook } from './xlsxForm'

function page() {
  const g = new GridBuilder('F-Q-02-05', [10, 10, 20])
  const r0 = g.row(10)
  const r1 = g.row(30)
  g.put(r0, 0, 1, 'Title & <more>', { bold: true, size: 12 })
  g.put(r0, 2, 2, 42, { fill: '#FDE2E2', color: '#C00000' })
  g.put(r1, 0, 0, 'Left', { align: 'left', valign: 'top' }, 1)
  g.put(r1, 1, 2, '')
  g.image({ src: '/forms/x.png', w: 400, h: 100 }, r1, 1, 2)
  return g.page()
}

describe('the forms’ workbook', () => {
  it('writes the grid as merged, ruled cells set to print on one page lying', () => {
    const files = unzipSync(writeFormWorkbook([page()], new Map()))
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml'])
    expect(sheet).toContain('<mergeCell ref="A1:B1"/>')
    expect(sheet).toContain('<mergeCell ref="B2:C2"/>')
    expect(sheet).toContain('Title &amp; &lt;more&gt;')
    expect(sheet).toContain('<v>42</v>')
    expect(sheet).toContain('orientation="landscape" fitToWidth="1" fitToHeight="1"')
    // Every cell of a merged range is written, so its border is drawn all round.
    expect(sheet).toMatch(/<c r="B1" s="\d+"\/>/)
    expect(sheet).not.toContain('<drawing')
    const styles = strFromU8(files['xl/styles.xml'])
    expect(styles).toContain('<b/><sz val="12"/>')
    expect(styles).toContain('FFFDE2E2')
    expect(styles).toContain('horizontal="left" vertical="top"')
    expect(strFromU8(files['xl/workbook.xml'])).toContain('name="F-Q-02-05"')
  })

  it('places a drawing over its cells, whole and at its own shape', () => {
    const p = page()
    const png = new Uint8Array([137, 80, 78, 71])
    const files = unzipSync(writeFormWorkbook([p, { ...p, name: 'Second' }], new Map([['/forms/x.png', png]])))
    expect(Array.from(files['xl/media/image1.png'])).toEqual(Array.from(png))
    expect(Object.keys(files).filter((f) => f.startsWith('xl/media/'))).toHaveLength(1)
    expect(strFromU8(files['xl/worksheets/sheet1.xml'])).toContain('<drawing r:id="rId1"/>')
    expect(strFromU8(files['xl/worksheets/_rels/sheet2.xml.rels'])).toContain('../drawings/drawing2.xml')
    expect(strFromU8(files['xl/drawings/_rels/drawing1.xml.rels'])).toContain('../media/image1.png')
    expect(strFromU8(files['[Content_Types].xml'])).toContain('Extension="png"')
    const a = imageAnchor(p, p.images[0])
    expect(a.col).toBeGreaterThanOrEqual(1)
    expect(a.row).toBe(1)
    expect(a.cx / a.cy).toBeCloseTo(4, 1)
  })
})

it('exports the non-standard mark and treats AI column labels as plain text', () => {
  const pages = buildCustomSheet({ name: 'Test', label: 'Coils', definition: { columns: [{ field: 'coil', label: '=1+1' }] } }, null, 'UTC')
  const files = unzipSync(writeFormWorkbook(pages, new Map()))
  const xml = strFromU8(files['xl/worksheets/sheet1.xml'])
  expect(xml).toContain('Non-standard, not an issued form')
  expect(xml).toContain('=1+1')
  expect(xml).not.toContain('<f>')
})
