import { describe, expect, it } from 'vitest'
import {
  ORDER_HISTORY_FIELDS,
  canonicalDecimal,
  canonicalOrderValue,
  diffOrderLine,
  diffOrderLines,
  linesLeftOut,
  orderFieldLabel,
  orderLineSnapshot,
  sameOrderValue,
  type OrderLineValues,
} from './orderChanges'
import { ORDER_IMPORT_FIELDS } from './orderImport'

const NBSP = String.fromCharCode(0xa0)
const ZERO_WIDTH = String.fromCharCode(0x200b)

const line15: OrderLineValues = {
  orderNumber: '20480-Ph1.4',
  itemCode: 'LB406015',
  workCenterCode: '15',
  material: 'XYZ',
  requiredQty: 1350,
  finishedQty: 0,
  date: '2026-01-31T08:00:00.000Z',
  dueDate: '2026-02-25',
  customer: 'Alpha Racking',
}

describe('the fields the history follows', () => {
  it('are every column of the order sheet but the Order ID, with the expected grade and the issue', () => {
    const keys = ORDER_HISTORY_FIELDS.map((f) => f.key)
    expect(keys).not.toContain('lineKey')
    for (const f of ORDER_IMPORT_FIELDS) if (f.key !== 'lineKey') expect(keys).toContain(f.key)
    expect(keys).toContain('expectedGrade')
    expect(keys).toContain('issue')
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('are named for people', () => {
    expect(orderFieldLabel('material')).toBe('Material')
    expect(orderFieldLabel('dueDate')).toBe('Due date')
    expect(orderFieldLabel('somethingElse')).toBe('somethingElse')
    expect(orderFieldLabel(null)).toBe('')
  })
})

describe('diffOrderLine', () => {
  it('records the material XYZ → XZY on line 15, and nothing else', () => {
    expect(diffOrderLine(line15, { ...line15, material: 'XZY' })).toEqual([{ field: 'material', oldValue: 'XYZ', newValue: 'XZY' }])
  })

  it('records several fields of one line, each old → new', () => {
    const changes = diffOrderLine(line15, { ...line15, requiredQty: 1400, dueDate: '2026-03-01', customer: 'Beta' })
    expect(changes).toEqual([
      { field: 'requiredQty', oldValue: '1350', newValue: '1400' },
      { field: 'customer', oldValue: 'Alpha Racking', newValue: 'Beta' },
      { field: 'dueDate', oldValue: '2026-02-25', newValue: '2026-03-01' },
    ])
  })

  it('gives nothing for a line that does not change', () => {
    expect(diffOrderLine(line15, { ...line15 })).toEqual([])
  })

  it('ignores a field the row does not carry (the stored value stays)', () => {
    expect(diffOrderLine(line15, { material: undefined, customer: undefined, requiredQty: 1350 })).toEqual([])
  })

  it('records a value cleared (an ERP detail carried as null) and one set for the first time', () => {
    expect(diffOrderLine(line15, { dueDate: null })).toEqual([{ field: 'dueDate', oldValue: '2026-02-25', newValue: null }])
    expect(diffOrderLine(line15, { stage: 'Cutting' })).toEqual([{ field: 'stage', oldValue: null, newValue: 'Cutting' }])
  })

  it('ignores whitespace: spaces at the ends, runs of spaces, non-breaking and zero-width spaces', () => {
    const noisy = {
      ...line15,
      material: `  XYZ${NBSP}`,
      customer: `Alpha   Racking${ZERO_WIDTH}`,
      itemCode: `\tLB406015\n`,
    }
    expect(diffOrderLine(line15, noisy)).toEqual([])
  })

  it('takes an empty text and no value as the same', () => {
    expect(diffOrderLine({ drawingAlt: '' }, { drawingAlt: null })).toEqual([])
    expect(diffOrderLine({ drawingAlt: null }, { drawingAlt: '   ' })).toEqual([])
  })

  it('does not ignore case: XYZ → xyz is a change', () => {
    expect(diffOrderLine(line15, { material: 'xyz' })).toEqual([{ field: 'material', oldValue: 'XYZ', newValue: 'xyz' }])
  })

  it('compares numbers by value', () => {
    expect(diffOrderLine(line15, { requiredQty: '1,350' })).toEqual([])
    expect(diffOrderLine(line15, { requiredQty: '1350.000' })).toEqual([])
    expect(diffOrderLine(line15, { requiredQty: 1350.0 })).toEqual([])
    expect(diffOrderLine({ weightKg: 0.1 + 0.2 }, { weightKg: 0.3 })).toEqual([])
    expect(diffOrderLine({ weightKg: 419.17 }, { weightKg: '419.170' })).toEqual([])
    expect(diffOrderLine(line15, { requiredQty: 1350.5 })).toEqual([{ field: 'requiredQty', oldValue: '1350', newValue: '1350.5' }])
    expect(diffOrderLine(line15, { finishedQty: null })).toEqual([{ field: 'finishedQty', oldValue: '0', newValue: null }])
  })

  it('compares days by the calendar day, whatever their spelling', () => {
    expect(diffOrderLine(line15, { dueDate: '25/02/2026' })).toEqual([])
    expect(diffOrderLine(line15, { dueDate: '2026-02-25T00:00:00' })).toEqual([])
    expect(diffOrderLine(line15, { dueDate: new Date(Date.UTC(2026, 1, 25)) })).toEqual([])
    expect(diffOrderLine(line15, { dueDate: '26/02/2026' })).toEqual([{ field: 'dueDate', oldValue: '2026-02-25', newValue: '2026-02-26' }])
  })

  it('compares moments by the instant', () => {
    expect(diffOrderLine(line15, { date: new Date('2026-01-31T08:00:00Z') })).toEqual([])
    expect(diffOrderLine(line15, { date: '2026-01-31T10:00:00+02:00' })).toEqual([])
    expect(diffOrderLine(line15, { date: new Date('2026-01-31T09:00:00Z') })).toEqual([
      { field: 'date', oldValue: '2026-01-31T08:00:00.000Z', newValue: '2026-01-31T09:00:00.000Z' },
    ])
  })
})

describe('canonicalOrderValue', () => {
  it('keeps text as written, its spaces tidied', () => {
    expect(canonicalOrderValue('text', '  RM.ST  : 344 ')).toBe('RM.ST : 344')
    expect(canonicalOrderValue('text', '')).toBeNull()
    expect(canonicalOrderValue('text', undefined)).toBeNull()
    expect(canonicalOrderValue('text', 48)).toBe('48')
  })

  it('compares numbers exactly, never rounded: only the zeros that say nothing go', () => {
    expect(diffOrderLine({ requiredQty: '1000000000.001' }, { requiredQty: '1000000000.002' })).toEqual([
      { field: 'requiredQty', oldValue: '1000000000.001', newValue: '1000000000.002' },
    ])
    expect(diffOrderLine({ requiredQty: 1000000000.001 }, { requiredQty: 1000000000.002 })).toHaveLength(1)
    expect(diffOrderLine({ requiredQty: '99999999999.999' }, { requiredQty: 99999999999.999 })).toEqual([])
    expect(canonicalDecimal('12345678901234567890.123456789')).toBe('12345678901234567890.123456789')
    expect(['1,350', '1350.000', '+1350', '001350', '1.35e3', '13500e-1'].map(canonicalDecimal)).toEqual(Array(6).fill('1350'))
    expect(['-0', '0.000', '.0', '-0e5'].map(canonicalDecimal)).toEqual(['0', '0', '0', '0'])
    expect(['.5', '5.', '-0.50', '1e-3'].map(canonicalDecimal)).toEqual(['0.5', '5', '-0.5', '0.001'])
    expect(['n/a', '', '.', '1.2.3', '0x10', 'Infinity', '1e99999'].map(canonicalDecimal)).toEqual(Array(7).fill(null))
  })

  it('compares a number column that does not hold a number as text', () => {
    expect(canonicalOrderValue('number', 'n/a')).toBe('n/a')
    expect(sameOrderValue('number', 'n/a', ' n/a ')).toBe(true)
    expect(sameOrderValue('number', 'n/a', 0)).toBe(false)
  })
})

describe('diffOrderLines', () => {
  const stored = new Map<string, OrderLineValues>([
    ['l-15', line15],
    ['l-16', { ...line15, workCenterCode: '16', material: 'ABC' }],
  ])

  it('finds the added, the changed, and leaves the unchanged out', () => {
    const out = diffOrderLines(stored, [
      { lineKey: 'L-15', values: { ...line15, material: 'XZY' } },
      { lineKey: 'L-16', values: { material: ' ABC ' } },
      { lineKey: 'L-17', values: { orderNumber: '20481', workCenterCode: '17', requiredQty: '10', drawing: '' } },
    ])
    expect(out).toEqual([
      { lineKey: 'L-15', type: 'changed', changes: [{ field: 'material', oldValue: 'XYZ', newValue: 'XZY' }] },
      { lineKey: 'L-17', type: 'added', values: { orderNumber: '20481', workCenterCode: '17', requiredQty: '10' } },
    ])
  })

  it('matches keys without regard to case, the last row of a key winning', () => {
    const out = diffOrderLines(stored, [
      { lineKey: 'l-15', values: { material: 'QQQ' } },
      { lineKey: ' L-15 ', values: { material: 'XYZ' } },
    ])
    expect(out).toEqual([])
  })

  it('gives nothing for a batch that changes nothing', () => {
    expect(diffOrderLines(stored, [{ lineKey: 'L-15', values: line15 }])).toEqual([])
  })

  it('snapshots a new line in the compared forms, empty values left out', () => {
    expect(orderLineSnapshot({ requiredQty: '1,200', dueDate: '01/03/2026', drawing: ' ', material: ' XYZ ' })).toEqual({
      requiredQty: '1200',
      dueDate: '2026-03-01',
      material: 'XYZ',
    })
  })
})

describe('linesLeftOut (a whole sheet against the current lines)', () => {
  const current = Array.from({ length: 10 }, (_, i) => ({ key: `L-${i + 1}` }))

  it('lists the current lines the sheet did not carry, keys matched without regard to case', () => {
    const carried = current.slice(0, 8).map((l) => ` ${l.key.toLowerCase()} `)
    const out = linesLeftOut(current, carried)
    expect(out.list.map((l) => l.key)).toEqual(['L-9', 'L-10'])
    expect(out).toMatchObject({ notListed: 0, leftOut: 2 })
  })

  it('does not list again a line already recorded as left out', () => {
    const marked = current.map((l) => ({ ...l, alreadyLeftOut: l.key === 'L-10' }))
    const out = linesLeftOut(marked, current.slice(0, 8).map((l) => l.key))
    expect(out.list.map((l) => l.key)).toEqual(['L-9'])
    expect(out.leftOut).toBe(2)
  })

  it('lists nothing when the sheet carries every line', () => {
    expect(linesLeftOut(current, current.map((l) => l.key))).toEqual({ list: [], notListed: 0, leftOut: 0 })
  })

  it('counts, without listing, when more than half the lines are not carried (part of the sheet)', () => {
    const out = linesLeftOut(current, ['L-1', 'L-2', 'L-3', 'L-4'])
    expect(out).toEqual({ list: [], notListed: 6, leftOut: 6 })
    // Exactly half is still a whole sheet.
    expect(linesLeftOut(current, ['L-1', 'L-2', 'L-3', 'L-4', 'L-5']).list).toHaveLength(5)
  })
})
