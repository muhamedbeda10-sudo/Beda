import { describe, expect, it } from 'vitest'
import { COMPLAINT_ISSUES, NCR_SOURCES } from '@qc/shared/qualityRecords'
import { PRINTED_OPTIONS } from './QualityFormPaper'

describe('the printed forms', () => {
  it('give every source and every product issue the app offers its box on paper', () => {
    expect([...PRINTED_OPTIONS.sources].sort()).toEqual([...NCR_SOURCES].sort())
    expect([...PRINTED_OPTIONS.issues].sort()).toEqual([...COMPLAINT_ISSUES].sort())
  })
})
