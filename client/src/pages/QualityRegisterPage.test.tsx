import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { emptyQualityData, type QualityKind, type QualityRecord } from '@qc/shared/qualityRecords'
import { QualityRegisterPage, registerColumns } from './QualityRegisterPage'

// The NCR and complaint registers: Excel's sort and filter menu on every column header, its values asked of the server.

let kindShown: QualityKind = 'ncr'
const record = (): QualityRecord => ({
  id: 'r1', kind: kindShown, reference: 'NCR-2026-000001', date: '2026-10-22', data: emptyQualityData(kindShown, '2026-10-22'), form: { code: '', revision: '', issueDate: '' }, version: 0, status: 'open',
  closedAt: null, createdAt: '', createdById: '', createdByName: '', updatedAt: '', updatedByName: '', linkedRecord: null, imageIds: [], sectionImageIds: {}, responseLink: null,
} as unknown as QualityRecord)
vi.mock('@/store/AuthContext', () => ({ useAuth: () => ({ can: () => true }) }))
vi.mock('@/services/qualityRecords', () => ({
  useQualityRecords: () => ({ isPending: false, isError: false, isFetching: false, data: { records: [record()], total: 1, hasMore: false } }),
  loadQualityValues: vi.fn(),
}))
vi.mock('@/components/qualityRecords/QualityRecordDialog', () => ({ QualityRecordDialog: () => null }))
vi.mock('@/components/qualityRecords/QualityRecordView', () => ({ QualityRecordView: () => null }))

const consoleError = console.error
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((message?: unknown, ...rest: unknown[]) => {
    if (String(message).includes('useLayoutEffect does nothing on the server')) return
    consoleError(message, ...rest)
  })
})
afterAll(() => vi.restoreAllMocks())

const draw = (kind: QualityKind) => {
  kindShown = kind
  return renderToStaticMarkup(<MemoryRouter><QualityRegisterPage kind={kind} /></MemoryRouter>)
}

describe('quality registers', () => {
  it('gives every column of the NCR register its sort and filter menu', () => {
    const page = draw('ncr')
    const labels = ['Report no.', 'Status', 'Date', 'Order no.', 'Type / source', 'Description', 'Assigned to', 'Effectiveness']
    expect(registerColumns('ncr').map((c) => c.label)).toEqual(labels)
    for (const label of labels) expect(page).toContain(`aria-label="Sort and filter ${label}"`)
  })

  it('gives every column of the complaints register its sort and filter menu', () => {
    const page = draw('customer-complaint')
    const labels = ['Report no.', 'Status', 'Date', 'Order no.', 'Product', 'Description', 'Product issue', 'Quantity']
    expect(registerColumns('customer-complaint').map((c) => c.label)).toEqual(labels)
    for (const label of labels) expect(page).toContain(`aria-label="Sort and filter ${label}"`)
    expect(page).not.toContain('Sort and filter Assigned to')
  })
})
