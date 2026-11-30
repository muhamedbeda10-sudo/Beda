import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider, type UseQueryResult } from '@tanstack/react-query'
import { DEFAULT_ROLE_PERMISSIONS } from '@qc/shared/permissions'
import sample from './fixtures/tedSample.json'
import { parseResponse, type TedKind, type TedResponse } from '@/lib/tedEnergy'
import { ENERGY_NAV, TRIAL_NOTE, visibleNav } from '@/components/layout/navItems'
import { OVERVIEW_KINDS, OverviewView } from './OverviewTab'
import { MACHINES_KINDS, MachinesView, MeterDetail } from './MachinesTab'
import { LINES_KINDS, LINE_KINDS, CATEGORY_KINDS, LinesView } from './LinesTab'
import { COST_KINDS, CostView } from './CostTab'
import { TRENDS_KINDS, TrendsView } from './TrendsTab'
import { LIVE_KINDS, LiveView } from './LiveTab'
import { FAILED_PART, TabFrame, mergeMeterWeeks, weeklyMeterBatches } from './common'

// Each tab drawn from the proxy's real answer (fixtures/tedSample.json, read on 30 November 2026 at 04:16 UTC), and
// with a part of it failed or empty: the tab says so where the part would be, and keeps the rest. In English, left
// to right, as the rest of the app.

vi.mock('@/store/AuthContext', () => ({ useAuth: () => ({ factoryTimeZone: 'Africa/Cairo', can: () => true }) }))
const { freshness } = vi.hoisted(() => ({ freshness: vi.fn(() => ({ fetchedAt: null as string | null, failed: false, failedSections: [] as string[] })) }))
vi.mock('@/services/energy', () => ({ useTedEnergy: () => ({}), useTedEnergyEach: () => [], useEnergyFreshness: freshness, LIVE_REFRESH_MS: 60_000, ENERGY_KEY: ['energy'] }))

const consoleError = console.error
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((message?: unknown, ...rest: unknown[]) => {
    if (String(message).includes('useLayoutEffect does nothing on the server')) return
    consoleError(message, ...rest)
  })
})
afterAll(() => vi.restoreAllMocks())

const TZ = 'Africa/Cairo'
const draw = (el: ReactElement) => renderToStaticMarkup(<MemoryRouter>{el}</MemoryRouter>)
const real = <K extends TedKind>(kinds: readonly K[]) => parseResponse(kinds, sample)
/** The answer with some kinds put as the proxy would send them failed, or with no rows. */
function changed<K extends TedKind>(kinds: readonly K[], change: Partial<Record<K, 'failed' | 'empty'>>): TedResponse<K> {
  const results = { ...(sample.results as Record<string, unknown>) }
  for (const [k, how] of Object.entries(change)) results[k] = how === 'failed' ? { ok: false, error: 'TedEn timed out' } : { ok: true, data: [] }
  return parseResponse(kinds, { ...sample, results })
}
const ARABIC = /[\u0600-\u06FF]/

it('requests every meter in batches of at most 40 and retains successful batches', () => {
  const ids = Array.from({ length: 81 }, (_, i) => i + 1)
  const batches = weeklyMeterBatches(ids)
  expect(batches.map((batch) => batch.sensorIds.length)).toEqual([40, 40, 1])
  expect(batches.flatMap((batch) => batch.sensorIds)).toEqual(ids)
  const last = { ok: true as const, data: { 81: null } }
  const failure = { ok: false as const, error: 'TedEn did not answer this part' }
  const firstWeek = { ok: true as const, data: { 1: [{ day: '2026-11-29', value: 12 }] } }
  expect(mergeMeterWeeks([firstWeek, undefined, last])).toBeUndefined()
  expect(mergeMeterWeeks([firstWeek, failure, last])).toEqual({ ok: true, data: { ...firstWeek.data, ...last.data } })
  expect(mergeMeterWeeks([failure, failure])).toEqual(failure)
})

it('labels machine shares by reporting meters in both tabs when coverage is incomplete', () => {
  const data = real(MACHINES_KINDS)
  const week = { ok: true as const, data: { 3: [{ day: '2026-11-29', value: 15 }], 8: [] } }
  const machines = draw(<MachinesView data={data} week={week} initialPeriod="week" timeZone={TZ} />)
  expect(machines).toContain('100% of energy from reporting meters')
  expect(machines).toContain('1 of 18 meters reported for this period.')
  const overview = draw(<OverviewView data={real(OVERVIEW_KINDS)} meters={{ data, week, failed: false }} timeZone={TZ} />)
  expect(overview).toContain('1 of 18 meters reported. Shares are of reporting meters.')
  const twoMeters = { ok: true as const, data: { ...week.data, 4: [{ day: '2026-11-29', value: 5 }] } }
  const insight = draw(<OverviewView data={real(OVERVIEW_KINDS)} meters={{ data, week: twoMeters, failed: false }} timeZone={TZ} />)
  expect(insight).toContain('used 75% of energy from reporting meters in the last 7 days.')
})

describe('Overview', () => {
  it('leads with this month’s kWh, its pace against last month and the estimate, then cost, a kWh’s cost and the charts', () => {
    const page = draw(<OverviewView timeZone={TZ} data={real(OVERVIEW_KINDS)} />)
    expect(page).toContain('137,365')
    expect(page).toContain('350,280')
    // 350,280.28 ÷ 137,364.82
    expect(page).toContain('2.55')
    // A day for a day: 137,364.82 over 29.18 days against October's 122,481.94 over 31 — up 19%, not the 12% of whole against part.
    expect(page).toContain('up 19%')
    expect(page).toContain('using 19% more energy a day than October')
    expect(page).toContain('LinkMisr2')
    expect(page).toContain('FreeCool')
    expect(page.match(/role="img"/g)?.length).toBeGreaterThanOrEqual(3)
    expect(page).toContain('no currency')
    expect(page).not.toMatch(ARABIC)
  })

  it('says Fridays are the factory’s low day, from whole days only', () => {
    expect(draw(<OverviewView timeZone={TZ} data={real(OVERVIEW_KINDS)} />)).toMatch(/Fridays use \d+% less than other days/)
  })

  it('says which part failed and keeps the others', () => {
    const page = draw(<OverviewView timeZone={TZ} data={changed(OVERVIEW_KINDS, { cards: 'failed', last30: 'failed' })} />)
    expect(page).toContain('This month’s consumption didn’t load from TedEn')
    expect(page).toContain(FAILED_PART)
    expect(page).toContain('TedEn did not answer this part')
    expect(page).not.toContain('TedEn timed out')
    expect(page).toContain('350,280')
  })

  it('says there is nothing rather than drawing zeros', () => {
    const page = draw(<OverviewView timeZone={TZ} data={changed(OVERVIEW_KINDS, { last30: 'empty', linesWeek: 'empty' })} />)
    expect(page).toContain('No readings from TedEn for this period yet.')
  })
})

describe('Machines', () => {
  const week = real(['allSensorsWeekly']).results.allSensorsWeekly

  it('lists every meter by today’s consumption, grouped by line, with its category and share', () => {
    const page = draw(<MachinesView data={real(MACHINES_KINDS)} week={week} timeZone={TZ} />)
    for (const name of ['Ovens', 'Wielding', 'Compressor-f', 'Kitchen-ADG']) expect(page).toContain(name)
    expect(page).toMatch(/>18<\/dd><dt[^>]*>meters</)
    expect(page).toContain('Electrostatic')
    // The list: LinkMisr2's group first, its machines by today's energy, Ovens before Wielding.
    const list = page.slice(page.indexOf('role="list"'))
    expect(list.indexOf('LinkMisr2')).toBeLessThan(list.indexOf('Ovens'))
    expect(list.indexOf('Ovens')).toBeLessThan(list.indexOf('Wielding'))
    expect(list.indexOf('Wielding')).toBeLessThan(list.indexOf('FreeCool'))
    expect(page).toContain('used the most today so far')
    expect(page).not.toMatch(ARABIC)
  })

  it('ranks by the last seven days, and says when those did not come', () => {
    expect(draw(<MachinesView data={real(MACHINES_KINDS)} week={week} timeZone={TZ} initialPeriod="week" />)).toContain('kWh')
    const failed = draw(<MachinesView data={real(MACHINES_KINDS)} week={{ ok: false, error: 'meters timed out' }} timeZone={TZ} initialPeriod="week" />)
    expect(failed).toContain(FAILED_PART)
    expect(failed).toContain('meters timed out')
  })

  it('says when today’s readings failed', () => {
    expect(draw(<MachinesView data={changed(MACHINES_KINDS, { sensorStatus: 'failed' })} week={week} timeZone={TZ} />)).toContain(FAILED_PART)
  })

  it('opens a meter: its load today, its peak and low, its week and TedEn’s outliers', () => {
    const detail = real(['sensorToday', 'sensorWeekly'])
    const outlier = { sensorId: 2, name: 'Paint booth', at: '2026-11-30T03:00:00.000Z', value: 41.5, outlier: true }
    const page = draw(<MeterDetail data={detail} outliers={[outlier]} timeZone={TZ} />)
    expect(page).toContain('Peak')
    expect(page).toContain('Lowest')
    expect(page).toContain('Outliers today')
    // 03:00 UTC is 05:00 in Cairo.
    expect(page).toContain('05:00')
    expect(page).toContain('41.5 kWh')
    expect(draw(<MeterDetail data={detail} outliers={[]} timeZone={TZ} />)).toContain('TedEn flagged no reading of this machine as an outlier today.')
  })
})

describe('Lines', () => {
  const line = real(LINE_KINDS)
  const cat = real(CATEGORY_KINDS)
  const lines = [
    { id: 1, name: 'LinkMisr2', data: line },
    { id: 6, name: 'FreeCool', data: line },
  ]

  it('compares the two lines: head to head, today, the week, their months and their cost, and the categories', () => {
    const page = draw(<LinesView data={real(LINES_KINDS)} lines={lines} categories={[{ id: 3, name: 'Utility', data: cat }]} catLine={1} onCatLine={() => {}} timeZone={TZ} />)
    expect(page).toContain('Today, every 15 minutes')
    expect(page).toContain('The last 7 days')
    expect(page).toContain('Cost by month, by line')
    expect(page).toContain('Utility')
    expect(page).toContain('of the lines')
    // linesMonth does not add up to the project's kWh: said, with both figures.
    expect(page).toContain('411,559')
    expect(page).toContain('137,365 kWh')
    expect(page).not.toMatch(ARABIC)
  })

  it('says which line failed, waits for one still on its way, and keeps the rest', () => {
    const page = draw(<LinesView data={real(LINES_KINDS)} lines={[lines[0], { id: 6, name: 'FreeCool', error: 'line 6 timed out' }]} categories={[{ id: 3, name: 'Utility' }]} catLine={1} onCatLine={() => {}} timeZone={TZ} />)
    expect(page).toContain('FreeCool: line 6 timed out')
    expect(page).toContain('aria-busy="true"')
    expect(draw(<LinesView data={changed(LINES_KINDS, { linesMonth: 'failed' })} lines={lines} categories={[]} catLine={1} onCatLine={() => {}} timeZone={TZ} />)).toContain(FAILED_PART)
  })

  it('shows empty states for successful line responses without readings and withholds shares', () => {
    const emptyLine = changed(LINE_KINDS, { lineDaily: 'empty', lineWeekly: 'empty' })
    const page = draw(<LinesView data={real(LINES_KINDS)} lines={[lines[0], { ...lines[1], data: emptyLine }]} categories={[]} catLine={1} onCatLine={() => {}} timeZone={TZ} />)
    expect(page).toContain('No readings from TedEn for this period yet.')
    expect(page).toContain('No readings today yet.')
    expect(page).not.toContain('of the lines')
    expect(page).not.toMatch(/>0 kWh<|>0<\/span><span[^>]*>kWh</)
  })

  it('says when TedEn sends no line', () => {
    expect(draw(<LinesView data={real(LINES_KINDS)} lines={[]} categories={[]} catLine={null} onCatLine={() => {}} timeZone={TZ} />)).toContain('TedEn sent no production line.')
  })
})

describe('Cost', () => {
  it('shows the month so far, a month-end figure marked as an estimate, and the cost by month', () => {
    const page = draw(<CostView data={real(COST_KINDS)} />)
    expect(page).toContain('350,280')
    expect(page).toContain('Month-end estimate')
    // 350,280.28 over 29.18 days, for 30: ≈ 360,143.
    expect(page).toContain('360,14')
    expect(page).toContain('An estimate, not a bill.')
    expect(page).toContain('312,329')
    expect(page).toContain('2026')
    expect(page).toContain('2025')
    expect(page).toContain('Cost per kWh, month by month')
    expect(page).not.toMatch(ARABIC)
  })

  it('says when the cost by month failed or has nothing', () => {
    expect(draw(<CostView data={changed(COST_KINDS, { compareCost: 'failed' })} />)).toContain(FAILED_PART)
    expect(draw(<CostView data={changed(COST_KINDS, { compareCost: 'empty', costCard: 'failed' })} />)).toContain('No readings from TedEn')
  })
})

describe('Trends', () => {
  it('shows twelve months with the missing ones named, 30 days, the calendar, the weekdays and today’s hours', () => {
    const page = draw(<TrendsView data={real(TRENDS_KINDS)} timeZone={TZ} />)
    expect(page).toContain('December 2025')
    expect(page).toContain('August 2026')
    expect(page).toContain('7-day average')
    expect(page).toContain('Week of')
    expect(page).toContain('Sat')
    expect(page).toContain('Busiest hour so far')
    expect(page).not.toMatch(ARABIC)
  })

  it('says when a part failed or there are no readings today yet', () => {
    expect(draw(<TrendsView data={changed(TRENDS_KINDS, { yearlyConsumption: 'failed' })} timeZone={TZ} />)).toContain(FAILED_PART)
    expect(draw(<TrendsView data={changed(TRENDS_KINDS, { sensorStatus: 'empty' })} timeZone={TZ} />)).toContain('No readings today yet.')
  })
})

describe('Live', () => {
  const fresh = new Date('2026-11-30T04:16:21Z')

  it('shows the load now, today every 15 minutes and every meter’s newest reading, with no stale warning while readings come', () => {
    const page = draw(<LiveView data={real(LIVE_KINDS)} now={fresh} timeZone={TZ} />)
    expect(page).toContain('Every meter now')
    expect(page).toContain('Load now')
    // The newest slot, 04:00 UTC, is 06:00 in Cairo.
    expect(page).toContain('06:00')
    expect(page).toContain('kW')
    expect(page).toContain('7-day average')
    expect(page).not.toContain('The readings are out of date')
    expect(page).toContain('No outliers today')
    expect(page).not.toMatch(ARABIC)
  })

  it('warns when the newest reading is more than an hour old', () => {
    const page = draw(<LiveView data={real(LIVE_KINDS)} now={new Date('2026-11-30T05:30:00Z')} timeZone={TZ} />)
    expect(page).toContain('The readings are out of date')
  })

  it('lists TedEn’s outliers', () => {
    const results = structuredClone(sample.results)
    const flagged = results.sensorStatus.data.find((r) => r.sensor_id === 3)!
    flagged.outlier = 1
    const page = draw(<LiveView data={parseResponse(LIVE_KINDS, { ...sample, results })} now={fresh} timeZone={TZ} />)
    expect(page).not.toContain('No outliers today')
    expect(page).toMatch(/<bdi>Ovens<\/bdi>/)
  })

  it('says when today’s readings failed, or none came yet', () => {
    expect(draw(<LiveView data={changed(LIVE_KINDS, { sensorStatus: 'failed' })} now={fresh} timeZone={TZ} />)).toContain(FAILED_PART)
    const none = draw(<LiveView data={changed(LIVE_KINDS, { sensorStatus: 'empty' })} now={fresh} timeZone={TZ} />)
    expect(none).toContain('No readings from TedEn today yet.')
  })
})

describe('a tab’s frame', () => {
  const query = (q: Partial<UseQueryResult<TedResponse<'cards'>>>) => ({ refetch: vi.fn(), isFetching: false, isError: false, ...q }) as unknown as UseQueryResult<TedResponse<'cards'>>

  it('says the source is unreachable, with a retry, when the first read fails', () => {
    const page = draw(<TabFrame query={query({ isError: true, error: new Error('private upstream request') })} timeZone={TZ}>{() => <p>figures</p>}</TabFrame>)
    expect(page).toContain('The energy data can’t be reached right now')
    expect(page).toContain('Try again')
    expect(page).not.toContain('private upstream request')
    expect(page).not.toContain('figures')
  })

  it('shows the tab’s own skeleton while the first read is on its way', () => {
    const page = draw(<TabFrame query={query({})} timeZone={TZ} skeleton="live">{() => <p>figures</p>}</TabFrame>)
    expect(page).toContain('Reading the figures from TedEn')
    expect(page).toContain('aria-busy="true"')
    expect(page).not.toContain('figures</p>')
  })

  it('keeps the figures, with when they were read, when a later read fails', () => {
    const page = draw(<TabFrame query={query({ data: real(['cards']), isError: true })} timeZone={TZ}>{() => <p>figures</p>}</TabFrame>)
    expect(page).toContain('figures')
    // 04:16 UTC is 06:16 in Cairo.
    expect(page).toContain('06:16')
    expect(page).toContain('Couldn’t refresh just now')
  })
})

describe('the Energy section', () => {
  it('is a trial pill for whoever may open the dashboard', () => {
    expect(ENERGY_NAV.needs).toBe('view-dashboard')
    expect(ENERGY_NAV.label).toBe('Energy')
    expect(TRIAL_NOTE['/energy']).toBeTruthy()
    expect(visibleNav([ENERGY_NAV], DEFAULT_ROLE_PERMISSIONS.viewer, false)).toEqual([ENERGY_NAV])
    expect(visibleNav([ENERGY_NAV], ['view-history'], false)).toEqual([])
  })

  it('opens the tab its address names, the overview bare, in English and left to right, under a header with the data’s freshness', async () => {
    vi.doMock('@/components/energy/OverviewTab', () => ({ OverviewTab: () => <p data-tab="overview" /> }))
    vi.doMock('@/components/energy/LiveTab', () => ({ LiveTab: () => <p data-tab="live" /> }))
    const { EnergyPage, ENERGY_PARTS } = await import('@/pages/EnergyPage')
    expect(ENERGY_PARTS.map((p) => p.key)).toEqual(['overview', 'machines', 'lines', 'cost', 'trends', 'live'])
    expect(ENERGY_PARTS.map((p) => p.label)).toEqual(['Overview', 'Machines', 'Lines', 'Cost', 'Trends', 'Live'])
    const at = (path: string) =>
      renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/energy/:section?" element={<EnergyPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      )
    const bare = at('/energy')
    expect(bare).toContain('data-tab="overview"')
    expect(bare).not.toContain('dir="rtl"')
    expect(bare).toContain('About this data')
    expect(bare).toContain('Refresh')
    expect(bare).not.toMatch(ARABIC)
    expect(at('/energy/live')).toContain('data-tab="live"')
    freshness.mockReturnValueOnce({ fetchedAt: '2026-11-30T04:16:21Z', failed: false, failedSections: ['Weekly meter readings'] })
    const partial = at('/energy')
    expect(partial).toContain('Partial data')
    expect(partial).toContain('Missing Weekly meter readings')
    expect(partial).not.toContain('Updated')

  })
})
