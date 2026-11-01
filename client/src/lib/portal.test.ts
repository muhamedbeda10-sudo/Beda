import { describe, expect, it } from 'vitest'
import { portalToken } from './portal'

describe('§28 the supplier portal’s address', () => {
  it('names its token, and nothing else is the portal', () => {
    const token = 'aB3_-'.repeat(8) + 'xyz'
    expect(portalToken(`/supplier-portal/${token}`)).toBe(token)
    expect(portalToken(`/supplier-portal/${token}/`)).toBe(token)
    for (const p of ['/', '/qa/suppliers', '/supplier-portal/', '/supplier-portal/short', `/supplier-portal/${token}/files`, `/x/supplier-portal/${token}`, '/supplier-portal/bad%20token!!']) {
      expect(portalToken(p), p).toBeNull()
    }
  })
})
