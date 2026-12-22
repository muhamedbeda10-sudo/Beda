// ============================================================================
// QA → Analysis: a small page over the whole of QA. The figures to act on as
// tiles, each opening its register; then a few charts: complaints and NCRs a
// month and what the NCRs are about, what came in by quality's decision, why
// items are held, and the suppliers behind the rejections. A person sees the
// registers they may open; the rest are simply not here.
// ============================================================================

import { useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ClipboardX, Cylinder, Factory, Gauge, Loader2, MessageSquareWarning, PackageX, PauseCircle, Star } from 'lucide-react'
import { RECEIVING_STATUS_NAMES } from '@qc/shared/receiving'
import type { QaAnalysis, QaRecordsAnalysis } from '@qc/shared/qaAnalysis'
import { Card, Field, Input, Stat, type BadgeTone } from '@/components/ui'
import { Segmented } from '@/components/ui/PageShell'
import { GroupedBarChart, HorizontalBars, StackedColumnChart } from '@/components/dashboard/charts'
import { addDays, factoryToday, monthLabel } from '@/components/dashboard/period'
import { usePersistedState } from '@/lib/usePersistedState'
import { useAuth } from '@/store/AuthContext'
import { useQaAnalysis } from '@/services/qaAnalysis'

type Preset = '3' | '6' | '12' | 'year' | 'custom'
const PRESETS: { value: Preset; label: string }[] = [
  { value: '3', label: '3 months' }, { value: '6', label: '6 months' }, { value: '12', label: '12 months' }, { value: 'year', label: 'This year' }, { value: 'custom', label: 'Dates' },
]

/** The first day of a preset ending today: whole months, today's among them. */
export function presetFrom(preset: Exclude<Preset, 'custom'>, today: string): string {
  const [y, m] = today.split('-').map(Number)
  if (preset === 'year') return `${y}-01-01`
  const start = y * 12 + (m - 1) - (Number(preset) - 1)
  return `${Math.floor(start / 12)}-${String((start % 12) + 1).padStart(2, '0')}-01`
}

const num = (n: number) => n.toLocaleString()
const share = (part: number, whole: number) => (whole > 0 ? `${Number(((part / whole) * 100).toFixed(1))}%` : '—')
const DECISIONS = [
  { key: 'accepted', className: 'fill-emerald-500' }, { key: 'partial', className: 'fill-sky-500' }, { key: 'hold', className: 'fill-amber-500' },
  { key: 'rejected', className: 'fill-rose-500' }, { key: 'pending', className: 'fill-slate-300 dark:fill-slate-600' },
] as const

function Tile({ to, label, value, sub, icon, tone }: { to: string; label: string; value: string; sub: string; icon: ReactNode; tone: BadgeTone }) {
  return <Link to={to} className="block rounded-2xl transition hover:-translate-y-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"><Stat label={label} value={value} sub={sub} icon={icon} tone={tone} /></Link>
}

function Panel({ title, hint, wide, children }: { title: string; hint?: string; wide?: boolean; children: ReactNode }) {
  return <Card className={`min-w-0 p-4 ${wide ? 'lg:col-span-2' : ''}`}>
    <h2 className="text-sm font-semibold">{title}</h2>
    {hint && <p className="text-xs text-muted">{hint}</p>}
    <div className="mt-3">{children}</div>
  </Card>
}

const Nothing = ({ children }: { children: ReactNode }) => <p className="py-8 text-center text-sm text-muted">{children}</p>

function About({ title, records, path }: { title: string; records: QaRecordsAnalysis; path: string }) {
  const navigate = useNavigate()
  return <Panel title={title} hint="One with two reasons counts under both.">
    {records.about.length ? <HorizontalBars rows={records.about.map((a) => ({ label: a.label, value: a.count, tone: 'neutral' as const, text: num(a.count), onClick: () => navigate(path) }))} /> : <Nothing>None in this period.</Nothing>}
  </Panel>
}

function Figures({ data }: { data: QaAnalysis }) {
  const { complaints, ncr, receiving, mtc, outsource, calibration, suppliers } = data
  const months = (complaints ?? ncr ?? receiving)?.months.map((m) => m.month) ?? []
  const years = new Set(months.map((m) => m.slice(0, 4))).size > 1
  const label = (m: string) => monthLabel(m, years)
  const decided = receiving ? receiving.accepted + receiving.partial + receiving.rejected : 0
  const received = receiving ? decided + receiving.hold + receiving.pending : 0
  const turned = receiving ? receiving.rejected + receiving.partial : 0
  const recordSeries = [
    ...(complaints ? [{ label: 'Customer complaints', values: complaints.months.map((m) => m.count), className: 'fill-brand-500' }] : []),
    ...(ncr ? [{ label: 'NCRs', values: ncr.months.map((m) => m.count), className: 'fill-violet-500' }] : []),
  ]
  return <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {complaints && <Tile to="/qa/customer-complaints" label="Customer complaints" value={num(complaints.total)} sub={`${num(complaints.open)} open now`} icon={<MessageSquareWarning className="h-5 w-5" />} tone={complaints.open ? 'amber' : 'green'} />}
      {ncr && <Tile to="/qa/ncr" label="NCRs" value={num(ncr.total)} sub={`${num(ncr.open)} open now`} icon={<ClipboardX className="h-5 w-5" />} tone={ncr.open ? 'amber' : 'green'} />}
      {receiving && <Tile to="/qa/receiving/items" label="Received items rejected" value={share(turned, decided)} sub={`${num(turned)} of ${num(decided)} decided, whole or part`} icon={<PackageX className="h-5 w-5" />} tone={turned ? 'red' : 'green'} />}
      {receiving && <Tile to="/qa/receiving/history" label="On Hold now" value={num(receiving.holdNow)} sub={`${num(receiving.changed)} decisions changed in the period`} icon={<PauseCircle className="h-5 w-5" />} tone={receiving.holdNow ? 'amber' : 'green'} />}
      {mtc && <Tile to="/qa/receiving/coils" label="Coils without MTC" value={num(mtc.missing)} sub={`of ${num(mtc.coils)} delivered in the period`} icon={<Cylinder className="h-5 w-5" />} tone={mtc.missing ? 'amber' : 'green'} />}
      {outsource && <Tile to="/qa/outsource" label="Outsource rejected" value={share(outsource.rejected, outsource.inspected)} sub={`${num(outsource.rejected)} of ${num(outsource.inspected)} pieces · ${num(outsource.hold)} on hold`} icon={<Factory className="h-5 w-5" />} tone={outsource.rejected ? 'red' : 'green'} />}
      {calibration && <Tile to="/qa/calibration" label="Calibration overdue" value={num(calibration.overdue)} sub={`${num(calibration.dueSoon)} due soon · ${num(calibration.inUse)} in use, today`} icon={<Gauge className="h-5 w-5" />} tone={calibration.overdue ? 'red' : calibration.dueSoon ? 'amber' : 'green'} />}
      {suppliers && <Tile to="/qa/suppliers" label="Suppliers approved" value={num(suppliers.approved)} sub={`of ${num(suppliers.total)} · ${num(suppliers.notAssessed)} not assessed, today`} icon={<Star className="h-5 w-5" />} tone="blue" />}
    </div>
    <div className="grid gap-3 lg:grid-cols-2">
      {recordSeries.length > 0 && <Panel title={recordSeries.length === 2 ? 'Complaints and NCRs by month' : `${recordSeries[0].label} by month`} wide={!receiving}>
        {recordSeries.some((s) => s.values.some((v) => v > 0)) ? <GroupedBarChart labels={months.map(label)} series={recordSeries} height={220} /> : <Nothing>None in this period.</Nothing>}
      </Panel>}
      {receiving && <Panel title="Received items by decision" hint="By the month they arrived, as they stand now." wide={!recordSeries.length}>
        {received ? <StackedColumnChart height={220} legend={DECISIONS.map((d) => ({ label: RECEIVING_STATUS_NAMES[d.key], className: d.className }))}
          columns={receiving.months.map((m) => ({ label: label(m.month), segments: DECISIONS.map((d) => ({ label: RECEIVING_STATUS_NAMES[d.key], value: m[d.key], className: d.className })) }))} /> : <Nothing>Nothing arrived in this period.</Nothing>}
      </Panel>}
      {receiving && <Panel title="Suppliers with the most rejected items" hint="Rejected whole or in part, of the items that came.">
        {receiving.suppliers.length ? <HorizontalBars rows={receiving.suppliers.map((s) => ({ label: s.supplier, value: s.rejected, tone: 'red' as const, text: `${num(s.rejected)} of ${num(s.items)} · ${share(s.rejected, s.items)}` }))} /> : <Nothing>No item was rejected.</Nothing>}
      </Panel>}
      {receiving && <Panel title="Why items were put on Hold" hint="The ones decided since too.">
        {receiving.holdReasons.length ? <HorizontalBars rows={receiving.holdReasons.map((h) => ({ label: h.label, value: h.count, tone: 'amber' as const, text: num(h.count) }))} /> : <Nothing>Nothing was put on Hold.</Nothing>}
      </Panel>}
      {ncr && <About title="What the NCRs are about" records={ncr} path="/qa/ncr" />}
      {complaints && <About title="What customers complain about" records={complaints} path="/qa/customer-complaints" />}
      {outsource && <Panel title="Outsource inspection by supplier" hint="Pieces rejected, of the pieces inspected.">
        {outsource.suppliers.length ? <HorizontalBars rows={outsource.suppliers.map((s) => ({ label: s.supplier, value: s.rejected, tone: 'red' as const, text: `${num(s.rejected)} of ${num(s.inspected)} · ${share(s.rejected, s.inspected)}` }))} /> : <Nothing>No inspection visits in this period.</Nothing>}
      </Panel>}
      {suppliers && <Panel title="Suppliers’ latest periodic grade" hint="As it stands today.">
        {suppliers.total ? <HorizontalBars rows={[
          { label: 'A', value: suppliers.gradeA, tone: 'green' as const }, { label: 'B', value: suppliers.gradeB, tone: 'amber' as const },
          { label: 'C', value: suppliers.gradeC, tone: 'red' as const }, { label: 'Not rated', value: suppliers.notRated, tone: 'neutral' as const },
        ].map((g) => ({ ...g, text: num(g.value) }))} /> : <Nothing>No suppliers yet.</Nothing>}
      </Panel>}
    </div>
  </div>
}

export function QaAnalysisPage() {
  const { factoryTimeZone } = useAuth()
  const today = factoryToday(factoryTimeZone)
  const [preset, setPreset] = usePersistedState<Preset>('qc-qa-analysis:period', '6')
  const [from, setFrom] = useState(() => presetFrom('3', today))
  const [to, setTo] = useState(today)
  const range = preset === 'custom' ? { from, to } : { from: presetFrom(preset, today), to: today }
  const problem = !range.from || !range.to ? 'Choose both dates.' : range.from > range.to ? 'The range ends before it starts.' : addDays(range.from, 1095) < range.to ? 'Choose at most three years.' : ''
  const query = useQaAnalysis(range.from, range.to, !problem)
  return <div className="space-y-3">
    <div className="flex flex-wrap items-end gap-3">
      <Segmented value={preset} onChange={setPreset} label="Period" options={PRESETS} />
      {preset === 'custom' && <><Field label="From"><Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To"><Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field></>}
      {query.isFetching && query.data && <Loader2 className="mb-3 h-4 w-4 animate-spin text-muted" aria-label="Loading" />}
    </div>
    {problem ? <p role="alert" className="text-sm text-danger-600">{problem}</p>
      : query.isError ? <p role="alert" className="py-10 text-center text-sm text-danger-600">{query.error.message} <button type="button" className="underline" onClick={() => void query.refetch()}>Retry</button></p>
      : !query.data ? <p className="flex items-center justify-center gap-2 py-14 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>
      : <Figures data={query.data} />}
  </div>
}
