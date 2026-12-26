import { describe, expect, it } from 'vitest'
import { FORM_REGISTRY, canShareSheet, factoryNumber, formsOfMachine, machineNumber, okBlockers } from './forms'
import type { FormRecord } from './inspectionSheets'

const codes = (factory: string, machine: string) => formsOfMachine(factory, machine).forms.map((f) => f.code)

describe('the forms of a machine', () => {
  it('gives each machine exactly its own', () => {
    const gasparini = ['F-Q-02-07', 'F-Q-02-11', 'F-Q-02-17', 'F-Q-02-18', 'F-Q-02-19']
    const welding = ['F-PD-03-07', 'F-PD-03-09', 'F-PD-03-10']
    const matrix: [string, string, string[]][] = [
      ['Factory 2', '8', ['F-Q-02-05', 'F-Q-02-06', 'F-Q-02-07']],
      ['Factory 2', '9', ['F-Q-02-09']],
      ['Factory 2 Ext.', '52', ['F-Q-02-13']],
      ['Factory 2 Ext.', '55', ['F-Q-02-13']],
      ['Factory 3', '19', gasparini],
      ['Factory 3', '40', gasparini],
      ['Factory 4', '24', ['F-Q-02-08']],
      ['Factory 2', '10', welding],
      ['Factory 4', '58', welding],
      ['Factory 4', '22', ['F-PD-03-08']],
      ['Factory 1', '3', ['F-Q-02-04']],
      ['Factory 5', 'CNC-2', ['F-Q-02-04']],
    ]
    for (const [factory, machine, forms] of matrix) expect(codes(factory, machine), `${factory} ${machine}`).toEqual(forms)
  })

  it('gives the general sheet to a machine whose form is still to come, and says which it is', () => {
    for (const [factory, machine, code] of [['Factory 2 Ext.', '23', 'F-PD-03-11']]) {
      const own = formsOfMachine(factory, machine)
      expect(own.forms.map((f) => f.code)).toEqual(['F-Q-02-04'])
      expect(own.pending.map((f) => f.code)).toEqual([code])
    }
    // The painting lines have theirs, and a machine 7 of another factory does not.
    for (const [factory, machine, code] of [['Factory 1', '7', 'F-Q-02-10'], ['Factory 2', '11', 'F-Q-02-10'], ['Factory 4', 'M 48', 'F-Q-02-10'], ['Factory 3', '7', 'F-Q-02-04']]) {
      expect(formsOfMachine(factory, machine)).toMatchObject({ forms: [{ code }], pending: [] })
    }
  })

  it('knows a machine and a factory however they are written', () => {
    expect(['8', '08', 'M8', 'm 08', '٨', 'M-8'].map(machineNumber)).toEqual(Array(6).fill('8'))
    expect(['', 'CNC', '8A', 'LM2 8'].map(machineNumber)).toEqual(['', '', '', ''])
    expect(['Factory 2', 'F2', 'F2 Ext.', 'Factory 2 extension', 'مصنع ٢'].map(factoryNumber)).toEqual(Array(5).fill('2'))
    // Machine 8 of another factory is not the one in the registry; with no factory written its number says enough.
    expect(codes('Factory 4', '8')).toEqual(['F-Q-02-04'])
    expect(codes('', '24')).toEqual(['F-Q-02-08'])
  })

  it('has every form once', () => {
    expect(new Set(FORM_REGISTRY.map((f) => f.id)).size).toBe(FORM_REGISTRY.length)
    expect(new Set(FORM_REGISTRY.map((f) => f.code)).size).toBe(FORM_REGISTRY.length)
  })
})

describe('what keeps a field from being OK', () => {
  const defect = (disposition: string) => ({ defects: [{ defectName: 'Scratch', qty: 1, disposition, notes: '' }], dimensions: [] })
  const reading = (status: string) => ({ defects: [], dimensions: [{ name: 'A', nominal: 1, tolPlus: 0, tolMinus: 0, unit: 'mm', actual: 2, status }] })
  const of = (samples: Parameters<typeof okBlockers>[0]['samples'], over = {}) => okBlockers({ samples, rejectedBefore: 0, otherDays: [], ...over })
  it('is a rejected, scrapped, held or repaired piece, or a failed reading', () => {
    expect(of([])).toEqual([])
    expect(of([reading('Pass'), defect('Accepted')])).toEqual([])
    expect(of([defect('Hold'), defect('Rejected'), defect('Scrap'), defect('Repair')])).toEqual(['rejected', 'scrapped', 'on hold', 'for repair'])
    expect(of([reading('Pass'), reading('Fail'), reading('Fail')])).toEqual(['out of tolerance (A)'])
  })

  it('is what another day of the item holds too, and what was rejected before its release', () => {
    expect(of([reading('Pass')], { rejectedBefore: 5 })).toEqual(['5 rejected before release'])
    expect(of([reading('Pass')], { otherDays: [{ day: '2026-01-05', what: 'Accepted' }] })).toEqual([])
    expect(of([reading('Pass')], { otherDays: [{ day: '2026-01-06', what: 'Fail' }, { day: '2026-01-05', what: 'Fail' }, { day: '2026-01-05', what: 'Hold' }] })).toEqual(['on hold and out of tolerance on 05/01/2026', 'out of tolerance on 06/01/2026'])
  })
})

describe('items on one sheet', () => {
  const r = (over: Partial<FormRecord>) => ({ key: 'a', day: '2026-01-05', orderNumber: '50001-A', factory: 'Factory 1', ...over }) as FormRecord
  it('share the CUS number, the day and the factory', () => {
    expect(canShareSheet(r({}), r({ key: 'b', orderNumber: ' 50001-a ', factory: 'factory 1' }))).toBe(true)
    expect(canShareSheet(r({}), r({ key: 'b', orderNumber: '50002-A' }))).toBe(false)
    expect(canShareSheet(r({}), r({ key: 'b', day: '2026-01-06' }))).toBe(false)
    expect(canShareSheet(r({}), r({ key: 'b', factory: 'Factory 2' }))).toBe(false)
    expect(canShareSheet(r({ orderNumber: '' }), r({ key: 'b', orderNumber: '' }))).toBe(false)
    expect(canShareSheet(r({ orderNumber: '' }), r({ orderNumber: '' }))).toBe(true)
  })
})
