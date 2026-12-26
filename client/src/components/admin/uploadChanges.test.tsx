// @vitest-environment jsdom
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OrderChangeBatch, OrderChangeRow, OrderImportBatchFinishResponse } from '@qc/shared/orderChangesApi'
import { UploadChangesDialog } from './UploadChangesDialog'
import { changeValueText, lineName, summariseUpload, uploadCountsText } from './uploadChanges'

const batch = (extra: Partial<OrderChangeBatch> = {}): OrderChangeBatch => ({
  id: 'b-1',
  source: 'file',
  startedAt: '2026-11-30T10:00:00.000Z',
  finishedAt: '2026-11-30T10:00:05.000Z',
  userName: 'Mohamed Beda',
  fileName: 'Orders 30-11.xlsx',
  rowsInFile: 40,
  rowsSent: 3,
  added: 0,
  changed: 0,
  removed: 0,
  missing: 0,
  fieldChanges: 0,
  missingNotListed: 0,
  note: null,
  historyGaps: 0,
  rowsAfterFinish: 0,
  ...extra,
})

let nextId = 1
const row = (extra: Partial<OrderChangeRow>): OrderChangeRow => ({
  id: nextId++,
  batchId: 'b-1',
  at: '2026-11-30T10:00:00.000Z',
  source: 'file',
  userName: 'Mohamed Beda',
  fileName: 'Orders 30-11.xlsx',
  orderId: null,
  lineKey: 'L-15',
  orderNumber: '20480-Ph1.4',
  workCenterCode: '15',
  itemCode: 'LB406015',
  type: 'changed',
  field: null,
  oldValue: null,
  newValue: null,
  note: null,
  ...extra,
})

/** An upload: L-15's material XYZ → XZY and its quantity, L-9's material, a line added and one not in the file. */
function anUpload(): OrderImportBatchFinishResponse {
  return {
    batch: batch({ added: 1, changed: 2, fieldChanges: 3, missing: 1 }),
    // Deliberately out of order: the summary puts the material first, and by order and line.
    changes: [
      row({ field: 'requiredQty', oldValue: '1350', newValue: '1400' }),
      row({ lineKey: 'L-30', orderNumber: '20500', workCenterCode: '48', type: 'missing', note: 'Not in the uploaded file; the line is kept.' }),
      row({ field: 'material', oldValue: 'XYZ', newValue: 'XZY' }),
      row({ lineKey: 'L-20', orderNumber: '20481', workCenterCode: '22', type: 'added' }),
      row({ lineKey: 'L-9', orderNumber: '20100', workCenterCode: '7', field: 'material', oldValue: 'S355JR', newValue: 'S235JR' }),
    ],
    more: false,
    materialChanges: 2,
  }
}

describe('summariseUpload', () => {
  it('shows nothing for an upload that changed nothing', () => {
    expect(summariseUpload({ batch: batch(), changes: [], more: false, materialChanges: 0 })).toBeNull()
  })

  it('puts the material changes first, then the other fields, the lines added and those not in the file', () => {
    const s = summariseUpload(anUpload())!
    expect(s.material.map((r) => [r.lineKey, r.oldValue, r.newValue])).toEqual([
      ['L-9', 'S355JR', 'S235JR'],
      ['L-15', 'XYZ', 'XZY'],
    ])
    expect(s.otherFields.map((r) => r.field)).toEqual(['requiredQty'])
    expect(s.addedLines.map((r) => r.lineKey)).toEqual(['L-20'])
    expect(s.missingLines.map((r) => r.lineKey)).toEqual(['L-30'])
    expect(s).toMatchObject({ batchId: 'b-1', materialCount: 2, added: 1, changed: 2, fieldChanges: 3, notInFile: 1, notInFileListed: true, more: false })
    expect(uploadCountsText(s)).toBe('1 added · 2 changed (3 fields) · 1 not in file')
  })

  it('shows an upload whose record is incomplete even when it changed nothing it recorded', () => {
    const s = summariseUpload({ batch: batch({ historyGaps: 2 }), changes: [], more: false, materialChanges: 0 })!
    expect(s).toMatchObject({ historyGaps: 2, added: 0, changed: 0, notInFile: 0 })
  })

  it('shows an upload that only left lines out, counted but not listed when the file was part of the sheet', () => {
    const s = summariseUpload({ batch: batch({ missingNotListed: 120 }), changes: [], more: false, materialChanges: 0 })!
    expect(s).toMatchObject({ notInFile: 120, notInFileListed: false, material: [] })
    expect(uploadCountsText(s)).toBe('0 added · 0 changed · 120 not in file')
  })

  it('names a line by its order, Order ID and machine line, and reads values as people do', () => {
    expect(lineName({ orderNumber: '20480-Ph1.4', lineKey: 'L-15', workCenterCode: '15' })).toBe('20480-Ph1.4 / L-15 · line 15')
    expect(lineName({ orderNumber: null, lineKey: 'L-15', workCenterCode: null })).toBe('— / L-15')
    expect(changeValueText('material', null, 'Africa/Cairo')).toBe('empty')
    expect(changeValueText('material', 'XZY', 'Africa/Cairo')).toBe('XZY')
    // A moment in the factory's time (Cairo is UTC+2 in winter).
    expect(changeValueText('date', '2026-11-30T08:00:00.000Z', 'Africa/Cairo')).toBe('30 Nov 2026, 10:00:00')
    // Seconds shown, so two changes a few seconds apart do not read as one moment.
    expect(changeValueText('date', '2026-11-30T08:00:07.000Z', 'Africa/Cairo')).toBe('30 Nov 2026, 10:00:07')
    // A day stays as it is.
    expect(changeValueText('dueDate', '2026-12-10', 'Africa/Cairo')).toBe('2026-12-10')
  })
})

describe('UploadChangesDialog', () => {
  let host: HTMLElement | null = null
  afterEach(() => {
    host?.remove()
    document.body.innerHTML = ''
  })

  function render(props: Partial<Parameters<typeof UploadChangesDialog>[0]> = {}) {
    host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const onOpenHistory = vi.fn()
    const onClose = vi.fn()
    flushSync(() =>
      root.render(
        <UploadChangesDialog summary={summariseUpload(anUpload())} timeZone="Africa/Cairo" canOpenHistory onOpenHistory={onOpenHistory} onClose={onClose} {...props} />,
      ),
    )
    const button = (name: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((b) => b.textContent?.trim() === name)!
    return { root, onOpenHistory, onClose, button }
  }

  it('lists the material changes first, old → new, with the counts', () => {
    render()
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.textContent).toContain('What this upload changed')
    expect(dialog.querySelector('[data-testid="upload-counts"]')?.textContent).toBe('1 added · 2 changed (3 fields) · 1 not in file')
    const sections = Array.from(dialog.querySelectorAll('section')).map((s) => s.getAttribute('data-testid'))
    expect(sections).toEqual(['upload-material', 'upload-other', 'upload-added', 'upload-missing'])
    const material = dialog.querySelector('[data-testid="upload-material"]')!
    expect(material.textContent).toContain('20480-Ph1.4 / L-15 · line 15')
    expect(Array.from(material.querySelectorAll('[data-change]')).map((e) => e.getAttribute('data-change'))).toEqual(['S355JR → S235JR', 'XYZ → XZY'])
    expect(dialog.querySelector('[data-testid="upload-other"]')?.textContent).toContain('Required qty')
  })

  it('opens the full history on this upload, and closes', () => {
    const { onOpenHistory, onClose, button } = render()
    flushSync(() => button('Open full history').click())
    expect(onOpenHistory).toHaveBeenCalledWith('b-1')
    flushSync(() => button('Close').click())
    expect(onClose).toHaveBeenCalled()
  })

  it('says why the history cannot be opened without access to Order changes', () => {
    const { button } = render({ canOpenHistory: false })
    expect(button('Open full history').disabled).toBe(true)
    expect(button('Open full history').title).toBe('Needs access to Order changes')
  })

  it("warns when the upload's change history is incomplete, and only then", () => {
    render()
    expect(document.querySelector('[data-testid="upload-incomplete"]')).toBeNull()
    document.body.innerHTML = ''
    const res = anUpload()
    render({ summary: summariseUpload({ ...res, batch: { ...res.batch, historyGaps: 1 } }) })
    expect(document.querySelector('[data-testid="upload-incomplete"]')?.textContent).toContain('one step was not recorded')
  })

  it('shows nothing when the upload changed nothing', () => {
    render({ summary: null })
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })
})
