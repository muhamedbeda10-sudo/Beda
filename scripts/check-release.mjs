// The last step of a release: asks the app itself whether the version just
// uploaded has opened. A green upload says only that the files arrived.
//
//   node scripts/check-release.mjs <the app's address> <the packaged folder>
//
// Right after an upload the version before may still be answering, so "it
// answers" is not enough. The app has opened when, in one round:
//   1. /api/health answers ok, with its database up, and names the build of
//      the packaged folder (package.mjs writes it, the API reads it once, when
//      it starts);
//   2. the page opens, and it is the packaged one: its main script loads.
//
// It only reads, signs in nowhere and records nothing. Until then it asks
// again: a start may apply migrations first. It gives up after
// CHECK_RELEASE_MINUTES (10) and fails, saying what it saw last. It undoes
// nothing: going back is a decision (docs/release.md).
import { appendFileSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** The address of the page's main script, as the built index.html names it. */
function mainScript(html) {
  return /<script[^>]*\ssrc="([^"]+)"/.exec(html)?.[1] ?? null
}

/** One round: null when the packaged version has opened, otherwise what is wrong, in words for whoever reads the run. */
async function look(address, build, script, timeoutMs) {
  const get = (p) => fetch(new URL(p, address), { signal: AbortSignal.timeout(timeoutMs), headers: { 'cache-control': 'no-cache' } })
  let health
  try {
    const res = await get('/api/health')
    const text = await res.text()
    try {
      health = JSON.parse(text)
    } catch {
      return `The app did not start: its health page answered ${res.status}, and not with the app's own answer.`
    }
  } catch (e) {
    return `The app did not answer (${e?.name === 'TimeoutError' ? `nothing within ${Math.round(timeoutMs / 1000)} seconds` : 'no connection'}).`
  }
  if (health?.build !== build) return 'Another version is answering: the one just uploaded has not started.'
  if (health.ok !== true) return 'The new version started, but it cannot reach its database.'
  try {
    const page = await get('/')
    const html = await page.text()
    if (!page.ok || mainScript(html) !== script) return `The new version answers, but its page does not open (${page.status}).`
    const js = await get(script)
    await js.arrayBuffer()
    // A missing file is answered with the page itself, so the kind counts and not only the status.
    if (!js.ok || !/javascript/.test(js.headers.get('content-type') ?? '')) return `The page opens, but its main script does not load (${js.status}).`
  } catch {
    return 'The new version answers, but its page did not open in time.'
  }
  return null
}

/** Asks until the packaged version has opened or the time is up. Returns whether it opened, after how long, and what was seen last. */
export async function checkRelease({ address, folder, forMs, everyMs = 10_000, timeoutMs = 30_000, log = console.log }) {
  const { build } = JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8'))
  const script = mainScript(readFileSync(path.join(folder, 'public/index.html'), 'utf8'))
  if (!build || !script) throw new Error('The packaged folder names no build or no main script: run scripts/package.mjs with BUILD_ID set.')
  const start = Date.now()
  const seconds = () => Math.round((Date.now() - start) / 1000)
  let seen = null
  for (;;) {
    const now = await look(address, build, script, timeoutMs)
    if (now === null) return { opened: true, seconds: seconds(), seen }
    if (now !== seen) log(`${seconds()} s: ${now}`)
    seen = now
    if (Date.now() - start + everyMs > forMs) return { opened: false, seconds: seconds(), seen }
    await new Promise((r) => setTimeout(r, everyMs))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [address, folder] = process.argv.slice(2)
  const say = (line) => {
    console.log(line)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`)
  }
  if (!address || !folder) {
    console.log('::error title=Not checked::The upload gave no address to ask, so nobody knows whether the app opened.')
    process.exit(1)
  }
  const minutes = Number(process.env.CHECK_RELEASE_MINUTES) || 10
  const { opened, seconds, seen } = await checkRelease({ address, folder, forMs: minutes * 60_000 })
  if (opened) say(`The app opened on the new version, ${seconds} seconds after the upload.`)
  else {
    console.log(`::error title=The app did not open::${seen}`)
    say(`The app did not open on the new version within ${seconds} seconds. Seen last: ${seen} The way back is in docs/release.md.`)
    process.exit(1)
  }
}
