import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { UseQueryResult } from '@tanstack/react-query'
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
import { TabFrame } from './common'

// Each tab drawn from the proxy's real answer (fixtures/tedSample.json, read on 30 November 2026 at 04:16 UTC), and
// with a part of it failed or empty: the tab says so where the part would be, and keeps the rest.

vi.mock('@/store/AuthContext', () => ({ useAuth: () => ({ factoryTimeZone: 'Africa/Cairo', can: () => true }) }))
vi.mock('@/services/energy', () => ({ useTedEnergy: () => ({}), useTedEnergyEach: () => [], LIVE_REFRESH_MS: 60_000 }))

const consoleError = console.error
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((message?: unknown, ...rest: unknown[]) => {
    if (String(message).includes('useLayoutEffect does nothing on the server')) return
    consoleError(message, ...rest)
  })
})
afterAll(() => vi.restoreAllMocks())

const TZ = 'Africa/Cairo'
const draw = (el: ReactElement) => renderToStaticMarkup(el)
const real = <K extends TedKind>(kinds: readonly K[]) => parseResponse(kinds, sample)
/** The answer with some kinds put as the proxy would send them failed, or with no rows. */
function changed<K extends TedKind>(kinds: readonly K[], change: Partial<Record<K, 'failed' | 'empty'>>): TedResponse<K> {
  const results = { ...(sample.results as Record<string, unknown>) }
  for (const [k, how] of Object.entries(change)) results[k] = how === 'failed' ? { ok: false, error: 'TedEn timed out' } : { ok: true, data: [] }
  return parseResponse(kinds, { ...sample, results })
}
const FAILED_PART = 'تعذّرت قراءة هذا الجزء من TedEn'

describe('Overview', () => {
  it('shows this month’s kWh and cost, the cost of a kWh, the change on last month and the charts', () => {
    const page = draw(<OverviewView data={real(OVERVIEW_KINDS)} />)
    expect(page).toContain('137,365')
    expect(page).toContain('350,280')
    // 350,280.28 ÷ 137,364.82
    expect(page).toContain('2.55')
    // A day for a day: 137,364.82 over 29.18 days against October's 122,481.94 over 31.
    expect(page).toContain('+19.')
    expect(page).toContain('LinkMisr2')
    expect(page).toContain('FreeCool')
    expect(page.match(/<svg[^>]*role="img"/g)?.length).toBeGreaterThanOrEqual(3)
    expect(page).toContain('العملة')
  })

  it('says which part failed and keeps the others', () => {
    const page = draw(<OverviewView data={changed(OVERVIEW_KINDS, { cards: 'failed', last30: 'failed' })} />)
    expect(page).toContain('تعذّرت القراءة من TedEn')
    expect(page).toContain(FAILED_PART)
    expect(page).toContain('TedEn timed out')
    expect(page).toContain('350,280')
  })

  it('says there is nothing rather than drawing zeros', () => {
    const page = draw(<OverviewView data={changed(OVERVIEW_KINDS, { last30: 'empty', linesWeek: 'empty' })} />)
    expect(page).toContain('مفيش بيانات من TedEn للفترة دي.')
  })
})

describe('Machines', () => {
  const week = real(['allSensorsWeekly']).results.allSensorsWeekly

  it('ranks every meter by today’s consumption, with its line, category and share', () => {
    const page = draw(<MachinesView data={real(MACHINES_KINDS)} week={week} timeZone={TZ} />)
    for (const name of ['Ovens', 'Wielding', 'Compressor-f', 'Kitchen-ADG']) expect(page).toContain(name)
    expect(page).toContain('18 عداد')
    expect(page).toContain('LinkMisr2 · Electrostatic')
    expect(page.indexOf('Ovens')).toBeLessThan(page.indexOf('Wielding'))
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

  it('opens a meter: its curve today, its least and most, its week and TedEn’s outliers', () => {
    const detail = real(['sensorToday', 'sensorWeekly'])
    const outlier = { sensorId: 2, name: 'Paint booth', at: '2026-11-30T03:00:00.000Z', value: 41.5, outlier: true }
    const page = draw(<MeterDetail data={detail} outliers={[outlier]} timeZone={TZ} />)
    expect(page).toContain('أعلى قراءة')
    expect(page).toContain('أقل قراءة')
    expect(page).toContain('قراءة شاذة')
    // 03:00 UTC is 05:00 in Cairo.
    expect(page).toContain('05:00')
    expect(page).toContain('41.5 kWh')
    expect(draw(<MeterDetail data={detail} outliers={[]} timeZone={TZ} />)).toContain('ماعلّمش على أي قراءة شاذة')
  })
})

describe('Lines', () => {
  const line = real(LINE_KINDS)
  const cat = real(CATEGORY_KINDS)
  const lines = [
    { id: 1, name: 'LinkMisr2', data: line },
    { id: 6, name: 'FreeCool', data: line },
  ]

  it('compares the two lines: today, the week, their months and their cost, and the categories', () => {
    const page = draw(<LinesView data={real(LINES_KINDS)} lines={lines} categories={[{ id: 3, name: 'Utility', data: cat }]} catLine={1} onCatLine={() => {}} timeZone={TZ} />)
    expect(page).toContain('النهارده كل 15 دقيقة')
    expect(page).toContain('آخر 7 أيام')
    expect(page).toContain('التكلفة كل شهر حسب الخط')
    expect(page).toContain('Utility')
    // linesMonth does not add up to the project's kWh: said, with both figures.
    expect(page).toContain('411,559')
    expect(page).toContain('137,365 kWh')
  })

  it('says which line failed, waits for one still on its way, and keeps the rest', () => {
    const page = draw(<LinesView data={real(LINES_KINDS)} lines={[lines[0], { id: 6, name: 'FreeCool', error: 'line 6 timed out' }]} categories={[{ id: 3, name: 'Utility' }]} catLine={1} onCatLine={() => {}} timeZone={TZ} />)
    expect(page).toContain('FreeCool: line 6 timed out')
    expect(page).toContain('aria-busy="true"')
    expect(draw(<LinesView data={changed(LINES_KINDS, { linesMonth: 'failed' })} lines={lines} categories={[]} catLine={1} onCatLine={() => {}} timeZone={TZ} />)).toContain(FAILED_PART)
  })

  it('says when TedEn sends no line', () => {
    expect(draw(<LinesView data={real(LINES_KINDS)} lines={[]} categories={[]} catLine={null} onCatLine={() => {}} timeZone={TZ} />)).toContain('مابعتش أي خط')
  })
})

describe('Cost', () => {
  it('shows the month so far, a month-end figure marked as an estimate, and the cost by month', () => {
    const page = draw(<CostView data={real(COST_KINDS)} />)
    expect(page).toContain('350,280')
    expect(page).toContain('تقدير آخر الشهر')
    // 350,280.28 over 29.18 days, for 30: ≈ 360,143.
    expect(page).toContain('≈ 360,1')
    expect(page).toContain('312,329')
    expect(page).toContain('2026')
    expect(page).toContain('2025')
    expect(page).toContain('تكلفة الكيلووات ساعة شهر بشهر')
  })

  it('says when the cost by month failed or has nothing', () => {
    expect(draw(<CostView data={changed(COST_KINDS, { compareCost: 'failed' })} />)).toContain(FAILED_PART)
    expect(draw(<CostView data={changed(COST_KINDS, { compareCost: 'empty', costCard: 'failed' })} />)).toContain('مفيش بيانات من TedEn')
  })
})

describe('Trends', () => {
  it('shows twelve months with the missing ones named, 30 days, the weekdays and today’s hours', () => {
    const page = draw(<TrendsView data={real(TRENDS_KINDS)} timeZone={TZ} />)
    expect(page).toContain('ديسمبر 2025')
    expect(page).toContain('أغسطس 2026')
    expect(page).toContain('متوسط 7 أيام')
    expect(page).toContain('السبت')
    expect(page).toContain('أعلى ساعة لحد دلوقتي')
  })

  it('says when a part failed or there are no readings today yet', () => {
    expect(draw(<TrendsView data={changed(TRENDS_KINDS, { yearlyConsumption: 'failed' })} timeZone={TZ} />)).toContain(FAILED_PART)
    expect(draw(<TrendsView data={changed(TRENDS_KINDS, { sensorStatus: 'empty' })} timeZone={TZ} />)).toContain('مفيش قراءات النهارده لسه.')
  })
})

describe('Live', () => {
  const fresh = new Date('2026-11-30T04:16:21Z')

  it('shows today every 15 minutes, each meter’s latest reading and its load, with no stale warning while readings come', () => {
    const page = draw(<LiveView data={real(LIVE_KINDS)} now={fresh} timeZone={TZ} />)
    expect(page).toContain('الحمل الحالي لكل عداد')
    // The newest slot, 04:00 UTC, is 06:00 in Cairo.
    expect(page).toContain('06:00')
    expect(page).toContain('kW')
    expect(page).not.toContain('البيانات قديمة')
    expect(page).toContain('مفيش قراءات شاذة النهارده.')
  })

  it('warns when the newest reading is more than an hour old', () => {
    const page = draw(<LiveView data={real(LIVE_KINDS)} now={new Date('2026-11-30T05:30:00Z')} timeZone={TZ} />)
    expect(page).toContain('البيانات قديمة')
  })

  it('lists TedEn’s outliers', () => {
    const results = structuredClone(sample.results)
    const flagged = results.sensorStatus.data.find((r) => r.sensor_id === 3)!
    flagged.outlier = 1
    const page = draw(<LiveView data={parseResponse(LIVE_KINDS, { ...sample, results })} now={fresh} timeZone={TZ} />)
    expect(page).not.toContain('مفيش قراءات شاذة النهارده.')
    expect(page).toMatch(/<bdi>Ovens<\/bdi>/)
  })

  it('says when today’s readings failed, or none came yet', () => {
    expect(draw(<LiveView data={changed(LIVE_KINDS, { sensorStatus: 'failed' })} now={fresh} timeZone={TZ} />)).toContain(FAILED_PART)
    const none = draw(<LiveView data={changed(LIVE_KINDS, { sensorStatus: 'empty' })} now={fresh} timeZone={TZ} />)
    expect(none).toContain('مفيش ولا قراءة من TedEn النهارده لسه.')
  })
})

describe('a tab’s frame', () => {
  const query = (q: Partial<UseQueryResult<TedResponse<'cards'>>>) => ({ refetch: vi.fn(), isFetching: false, isError: false, ...q }) as unknown as UseQueryResult<TedResponse<'cards'>>

  it('says the source is unreachable, with a retry, when the first read fails', () => {
    const page = draw(<TabFrame query={query({ isError: true, error: new Error('the data source could not be reached') })} timeZone={TZ}>{() => <p>figures</p>}</TabFrame>)
    expect(page).toContain('مصدر بيانات الطاقة مش متاح دلوقتي')
    expect(page).toContain('إعادة المحاولة')
    expect(page).not.toContain('figures')
  })

  it('shows the outlines while the first read is on its way', () => {
    expect(draw(<TabFrame query={query({})} timeZone={TZ}>{() => <p>figures</p>}</TabFrame>)).toContain('جاري قراءة البيانات من TedEn')
  })

  it('keeps the figures, with when they were read, when a later read fails', () => {
    const page = draw(<TabFrame query={query({ data: real(['cards']), isError: true })} timeZone={TZ}>{() => <p>figures</p>}</TabFrame>)
    expect(page).toContain('figures')
    // 04:16 UTC is 06:16 in Cairo.
    expect(page).toContain('06:16')
    expect(page).toContain('آخر محاولة تحديث فشلت')
  })
})

describe('the Energy section', () => {
  it('is a trial pill for whoever may open the dashboard', () => {
    expect(ENERGY_NAV.needs).toBe('view-dashboard')
    expect(TRIAL_NOTE['/energy']).toBeTruthy()
    expect(visibleNav([ENERGY_NAV], DEFAULT_ROLE_PERMISSIONS.viewer, false)).toEqual([ENERGY_NAV])
    expect(visibleNav([ENERGY_NAV], ['view-history'], false)).toEqual([])
  })

  it('opens the tab its address names, right to left, the overview bare', async () => {
    vi.doMock('@/components/energy/OverviewTab', () => ({ OverviewTab: () => <p data-tab="overview" /> }))
    vi.doMock('@/components/energy/LiveTab', () => ({ LiveTab: () => <p data-tab="live" /> }))
    const { EnergyPage, ENERGY_PARTS } = await import('@/pages/EnergyPage')
    expect(ENERGY_PARTS.map((p) => p.key)).toEqual(['overview', 'machines', 'lines', 'cost', 'trends', 'live'])
    const at = (path: string) =>
      draw(
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/energy/:section?" element={<EnergyPage />} />
          </Routes>
        </MemoryRouter>,
      )
    const bare = at('/energy')
    expect(bare).toContain('data-tab="overview"')
    expect(bare).toContain('dir="rtl"')
    expect(at('/energy/live')).toContain('data-tab="live"')
  })
})
