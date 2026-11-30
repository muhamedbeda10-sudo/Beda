import { describe, expect, it, vi } from 'vitest'
import sample from '@/components/energy/fixtures/tedSample.json'
import { MAX_KINDS_PER_REQUEST, TED_ENERGY_URL, TED_KINDS, TedUnreachableError, dayFromMonthDay, fetchTedEnergy, num, parseKind, parseResponse, tedUrl, yearOfMonth, type TedKind } from './tedEnergy'

// The proxy's answer for every kind, as it came on 30 November 2026 (trimmed: today's readings to the last eight
// slots, the customer's details dropped): the contract the Energy pages are written against.

const at = sample.fetchedAt
const raw = (kind: TedKind) => (sample.results as Record<string, unknown>)[kind]
const ok = <K extends TedKind>(kind: K) => {
  const r = parseKind(kind, raw(kind), at)
  if (!r.ok) throw new Error(`${kind}: ${r.error}`)
  return r.data
}

describe('reading every kind of the proxy’s answer', () => {
  it('parses each of the 24 kinds in the sample without an error', () => {
    const parsed = parseResponse(TED_KINDS, sample)
    expect(parsed.fetchedAt).toBe('2026-11-30T04:16:21.749Z')
    for (const k of TED_KINDS) expect(parsed.results[k], k).toMatchObject({ ok: true })
  })

  it('reads the project, its two lines and their 18 meters with their categories', () => {
    const [details] = ok('projectDetails')
    expect(details.name).toBe('Main Project LinkMisr')
    expect(details.lines.map((l) => [l.lineId, l.name])).toEqual([[1, 'LinkMisr2'], [6, 'FreeCool']])
    expect(details.lines.flatMap((l) => l.categories.flatMap((c) => c.sensors))).toHaveLength(18)
    expect(details.lines[0].categories.map((c) => c.name)).toEqual(['Utility', 'Electrostatic', 'Production', 'Admin'])
    // TedEn's own spelling is kept: "Wielding".
    expect(details.lines[0].categories.flatMap((c) => c.sensors.map((s) => s.name))).toContain('Wielding')
    const [project] = ok('project')
    expect(project.lines.flatMap((l) => l.sensors)).toHaveLength(18)
    expect(ok('types').find((t) => t.type === 'Power')?.unit).toBe('kWh')
  })

  it('turns the figures TedEn sends as strings into numbers', () => {
    expect(ok('cards')).toEqual([{ year: 2026, month: 11, kWh: 137364.82 }])
    expect(ok('costCard')).toEqual([{ year: 2026, month: 11, cost: 350280.28 }])
    // yearlyConsumption, last30 and comparePower arrive as strings ("25878.77").
    expect(ok('yearlyConsumption')[0]).toEqual({ year: 2025, month: 10, value: 25878.77 })
    expect(ok('comparePower').find((m) => m.year === 2026 && m.month === 11)?.value).toBe(137364.82)
    expect(ok('last30').every((d) => typeof d.value === 'number')).toBe(true)
    expect(ok('sensorStatus').every((r) => typeof r.value === 'number')).toBe(true)
    expect(ok('lineCost').find((c) => c.month === 11)?.value).toBe(200681.94)
  })

  it('gives last30’s days ("11/04") their year, oldest first, today last', () => {
    const days = ok('last30')
    expect(days[0].day).toBe('2026-11-04')
    expect(days[days.length - 1].day).toBe('2026-11-30')
    expect(dayFromMonthDay('12/31', '2026-01-02T00:00:00Z')).toBe('2025-12-31')
    expect(dayFromMonthDay('1/2', '2026-01-02T08:00:00Z')).toBe('2026-01-02')
  })

  it('gives monthlyConsumption’s months, sent without a year, the year they fall in', () => {
    expect(ok('monthlyConsumption')).toEqual([
      { year: 2026, month: 10, value: 122481.94 },
      { year: 2026, month: 11, value: 137364.84 },
    ])
    expect(yearOfMonth(12, '2027-01-03T00:00:00Z')).toBe(2026)
  })

  it('reads catWeekly’s category under TedEn’s misspelt key "catrgory", and the right spelling should it be fixed', () => {
    expect(ok('catWeekly')[0]).toMatchObject({ category: 'Utility', day: '2026-11-24', value: 1000.27 })
    const fixed = parseKind('catWeekly', { ok: true, data: [{ category: 'Admin', day: '2026-11-24T00:00:00.000Z', daily_value: '3.5' }] }, at)
    expect(fixed).toEqual({ ok: true, data: [{ category: 'Admin', day: '2026-11-24', value: 3.5 }] })
  })

  it('keeps readings in time order, as UTC moments, and every meter of allSensorsWeekly by its id', () => {
    const status = ok('sensorStatus')
    expect(status.map((r) => r.at)).toEqual([...status.map((r) => r.at)].sort())
    expect(status[0].at).toMatch(/Z$/)
    const weekly = ok('allSensorsWeekly')
    expect(Object.keys(weekly)).toHaveLength(10)
    expect(weekly[1]?.map((d) => d.day)).toEqual(['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30'])
    expect(parseKind('allSensorsWeekly', { ok: true, data: { 99: null } }, at)).toEqual({ ok: true, data: { 99: null } })
  })

  it('reads linesWeek with each line’s id, and linesMonth by the month it names', () => {
    expect(ok('linesWeek').filter((d) => d.day === '2026-11-29')).toEqual([
      { lineId: 6, line: 'FreeCool', day: '2026-11-29', value: 2439.3 },
      { lineId: 1, line: 'LinkMisr2', day: '2026-11-29', value: 3737.07 },
    ])
    expect(ok('linesMonth').find((m) => m.line === 'FreeCool')).toEqual({ year: 2026, month: 11, line: 'FreeCool', value: 161707.07 })
  })
})

describe('num', () => {
  it('reads numbers and numeric strings, nothing else', () => {
    expect(num(12.5)).toBe(12.5)
    expect(num(' 137364.82 ')).toBe(137364.82)
    expect(num('0')).toBe(0)
    for (const v of [null, undefined, '', '  ', 'abc', NaN, Infinity, {}, []]) expect(num(v)).toBeNull()
  })
})

describe('each kind fails on its own', () => {
  it('replaces upstream errors with a generic reason', () => {
    expect(parseKind('cards', { ok: false, error: 'private upstream request' }, at)).toEqual({ ok: false, error: 'TedEn did not answer this part' })
    expect(parseKind('cards', undefined, at)).toEqual({ ok: false, error: 'missing from the answer' })
  })

  it('fails a kind whose figure is not a number rather than reading it as zero', () => {
    const r = parseKind('cards', { ok: true, data: [{ year: 2026, month: 11, power: 'n/a' }] }, at)
    expect(r).toEqual({ ok: false, error: 'unexpected data: power is not a number' })
    expect(parseKind('last30', { ok: true, data: { not: 'a list' } }, at)).toMatchObject({ ok: false })
    expect(parseKind('sensorStatus', { ok: true, data: [{ sensor_id: 1, timestamp: 'yesterday', consumption: '1' }] }, at)).toMatchObject({ ok: false })
  })

  it('keeps the other kinds of the answer when one fails', () => {
    const parsed = parseResponse(['cards', 'costCard'], { ok: true, fetchedAt: at, results: { cards: { ok: false, error: 'timeout' }, costCard: raw('costCard') } })
    expect(parsed.results.cards).toEqual({ ok: false, error: 'TedEn did not answer this part' })
    expect(parsed.results.costCard).toMatchObject({ ok: true })
  })

  it('takes an answer that is not the proxy’s as the source unreachable', () => {
    expect(() => parseResponse(['cards'], { ok: false, error: 'private login failure' })).toThrow('The data source could not read TedEn')
    expect(parseKind('last30', { ok: true, data: [{ day_num: 'private raw value' }] }, at)).toEqual({
      ok: false, error: 'unexpected data: expected a month/day',
    })
    expect(() => parseResponse(['cards'], '<html>')).toThrow(TedUnreachableError)
    expect(() => parseResponse(['cards'], { ok: true })).toThrow(TedUnreachableError)
  })
})

describe('asking the proxy', () => {
  it('names the kinds and parameters in one simple GET address', () => {
    const url = new URL(tedUrl(['lineDaily', 'lineCost'], { lineId: 6, type: 'Power' }))
    expect(`${url.origin}${url.pathname}`).toBe(TED_ENERGY_URL)
    expect(Object.fromEntries(url.searchParams)).toEqual({ kinds: 'lineDaily,lineCost', projectId: '1', lineId: '6', type: 'Power' })
    expect(new URL(tedUrl(['allSensorsWeekly'], { sensorIds: [1, 2, 3] })).searchParams.get('sensorIds')).toBe('1,2,3')
    expect(() => tedUrl([])).toThrow(RangeError)
    expect(() => tedUrl(Array.from({ length: MAX_KINDS_PER_REQUEST + 1 }, () => 'cards' as const))).toThrow(RangeError)
    expect(() => tedUrl(['allSensorsWeekly'], { sensorIds: Array.from({ length: 41 }, (_, i) => i) })).toThrow(RangeError)
  })

  it('sends no header, cookie or referrer, and parses what comes back', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(sample), { status: 200 }))
    const res = await fetchTedEnergy(['cards'], {}, undefined, fetcher)
    expect(res.results.cards).toEqual({ ok: true, data: [{ year: 2026, month: 11, kWh: 137364.82 }] })
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer' })
    expect(init.headers).toBeUndefined()
  })

  it('says the source is unreachable on no network, an error status, or an answer that is not JSON', async () => {
    await expect(fetchTedEnergy(['cards'], {}, undefined, async () => Promise.reject(new TypeError('Failed to fetch')))).rejects.toThrow(TedUnreachableError)
    await expect(fetchTedEnergy(['cards'], {}, undefined, async () => new Response('down', { status: 502 }))).rejects.toThrow('answered 502')
    await expect(fetchTedEnergy(['cards'], {}, undefined, async () => new Response('<html>', { status: 200 }))).rejects.toThrow(TedUnreachableError)
  })

  it('lets a cancelled read (the tab closed) end as cancelled, not as the source down', async () => {
    const stop = new AbortController()
    const fetcher = (_: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
    const read = fetchTedEnergy(['cards'], {}, stop.signal, fetcher as typeof fetch)
    stop.abort()
    await expect(read).rejects.toMatchObject({ name: 'AbortError' })
  })
})
