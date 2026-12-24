// The last step of a release (scripts/check-release.mjs) against stand-ins for
// the app: it passes only when the version just uploaded answers and its page
// opens, and says what is wrong otherwise.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

interface Result {
  opened: boolean
  seen: string | null
}
type Check = (o: { address: string; folder: string; forMs: number; everyMs?: number; timeoutMs?: number; log?: (line: string) => void }) => Promise<Result>

const PAGE = '<!doctype html><script type="module" crossorigin src="/assets/index-new.js"></script>'
const GOOD = { build: 'new', ok: true, status: 200, page: PAGE, script: 'text/javascript' }
type App = typeof GOOD

let checkRelease: Check
let folder: string
const servers: Server[] = []

beforeAll(async () => {
  const script = new URL('../../scripts/check-release.mjs', import.meta.url).href
  checkRelease = ((await import(script)) as { checkRelease: Check }).checkRelease
  folder = mkdtempSync(path.join(tmpdir(), 'release-'))
  mkdirSync(path.join(folder, 'public'))
  writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ build: 'new' }))
  writeFileSync(path.join(folder, 'public/index.html'), PAGE)
})
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections()
    s.close()
  }
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

/** A stand-in for the app: `at` says how it stands at each question to its health page, counted from 1. */
async function app(at: (question: number) => Partial<App> | 'crash' | 'silent'): Promise<string> {
  let asked = 0
  const server = createServer((req, res) => {
    if (req.url === '/api/health') asked++
    const now = at(asked)
    if (now === 'silent') return
    if (now === 'crash') return void res.writeHead(503, { 'content-type': 'text/html' }).end('<h1>Application Error</h1>')
    const a = { ...GOOD, ...now }
    if (req.url === '/api/health') res.writeHead(a.ok ? 200 : 503, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: a.ok, version: '2.0.0', build: a.build, database: a.ok ? 'up' : 'down' }))
    else if (req.url === '/') res.writeHead(a.status, { 'content-type': 'text/html' }).end(a.page)
    else res.writeHead(200, { 'content-type': a.script }).end('')
  })
  servers.push(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
/** `forMs` is short where the check must fail; where it must pass there is room for a slow machine. */
const check = (address: string, forMs = 60, timeoutMs = 100) => checkRelease({ address, folder, forMs, everyMs: 20, timeoutMs, log: () => {} })

describe('the last step of a release', () => {
  it('passes when the uploaded version answers and its page opens', async () => {
    expect(await check(await app(() => ({})), 5000, 5000)).toMatchObject({ opened: true, seen: null })
  })

  it('waits through a restart: the version before, then an error page, then the new one', async () => {
    const address = await app((n) => (n === 1 ? { build: 'old' } : n === 2 ? 'crash' : {}))
    expect(await check(address, 5000, 5000)).toMatchObject({ opened: true })
  })

  it.each<[string, Partial<App> | 'crash' | 'silent', RegExp]>([
    ['the version before still answers', { build: 'old' }, /Another version is answering/],
    ['a version from before builds were named answers', { build: undefined }, /Another version is answering/],
    ['the app does not start', 'crash', /did not start.*503/],
    ['nothing comes back', 'silent', /did not answer/],
    ['the database is out of reach', { ok: false }, /cannot reach its database/],
    ['the page fails', { status: 500 }, /page does not open \(500\)/],
    ['another page is served', { page: PAGE.replace('new', 'old') }, /page does not open/],
    ['the main script is missing', { script: 'text/html' }, /main script does not load/],
  ])('fails when %s, and says so', async (_what, state, says) => {
    const result = await check(await app(() => state))
    expect(result.opened).toBe(false)
    expect(result.seen).toMatch(says)
  })

  it('fails when there is no server at all', async () => {
    const address = await app(() => ({}))
    servers.splice(0).forEach((s) => s.close())
    expect(await check(address)).toMatchObject({ opened: false, seen: expect.stringMatching(/no connection/) })
  })
})
