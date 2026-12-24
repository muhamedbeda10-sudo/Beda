import { expect, it } from 'vitest'
import { emptyQualityData, type CustomerComplaintData, type NcrData } from '@qc/shared/qualityRecords'
import { missingText, missingToSave } from './missingToSave'

const DAY = '2026-12-24'

it('names what an NCR still needs, with its tab', () => {
  const ncr = { ...(emptyQualityData('ncr', DAY) as NcrData), raisedBy: '', sources: [], description: ' ' }
  expect(missingText(missingToSave('', ncr, false))).toBe('Date · Issue: Raised by, Source of non-conformity, Description of non-conformity')
  const product: NcrData = { ...ncr, raisedBy: 'A', sources: ['Product non-conformity'], description: 'x', totalQuantity: '5', effectiveness: 'Effective', effectivenessDate: '' }
  expect(missingText(missingToSave(DAY, product, false))).toBe('Issue: Rejected QTY · Follow-up: Effectiveness check date')
  expect(missingToSave(DAY, { ...product, rejectedQuantity: '1', effectiveness: 'Pending' }, false)).toEqual([])
})

it('names what a complaint still needs, and too many images', () => {
  const complaint = emptyQualityData('customer-complaint', DAY) as CustomerComplaintData
  expect(missingText(missingToSave(DAY, complaint, false))).toBe('Details: Order no., Product name · Complaint: Product issue, Observations / Description')
  const full: CustomerComplaintData = { ...complaint, orderNumber: 'O', productName: 'P', issues: ['Other'], description: 'x' }
  expect(missingToSave(DAY, full, false)).toEqual([])
  expect(missingText(missingToSave(DAY, full, true))).toMatch(/^no more than \d+ images in a section$/)
})
