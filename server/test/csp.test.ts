import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TestApp } from './harness'

// The Content-Security-Policy every answer carries: the page may connect to its own origin and to the energy
// proxy alone (client/src/lib/tedEnergy.ts), and nothing else in the policy is loosened for it.

const app = new TestApp()

beforeAll(async () => {
  await app.start()
})
afterAll(() => app.stop())

const directives = (csp: string) => Object.fromEntries(csp.split(';').map((d) => d.trim()).filter(Boolean).map((d) => [d.split(/\s+/)[0], d.split(/\s+/).slice(1)]))

describe('the content security policy', () => {
  it('lets the page connect to itself and to the energy proxy, and nowhere else', async () => {
    const res = await app.api('GET', '/api/health')
    const csp = directives(res.headers.get('content-security-policy') ?? '')
    expect(csp['connect-src']).toEqual(["'self'", 'https://n8n.bedaaps.tech'])
  })

  it('keeps every other directive as strict as it was', async () => {
    const csp = directives((await app.api('GET', '/api/health')).headers.get('content-security-policy') ?? '')
    expect(csp['default-src']).toEqual(["'self'"])
    expect(csp['script-src']).toEqual(["'self'"])
    expect(csp['img-src']).toEqual(["'self'", 'data:', 'blob:'])
    expect(csp['object-src']).toEqual(["'none'"])
    expect(csp['frame-ancestors']).toEqual(["'none'"])
  })
})
