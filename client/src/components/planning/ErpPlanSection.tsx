// ============================================================================
// §25 — Finish plan: the ERP's own plan of every order line (its planned
// finish, or its planned start), read over a span of days.
//   • The past: what should have been finished by those days — pieces and
//     weight — how much of it was, on time or late, and what is still open.
//   • The days to come: what the plan says will be finished, how much of it
//     is made already and how much is still to make.
// By day, machine, customer, order or line; every column sorts and filters
// from its header, and the rows go to Excel as filtered.
// ============================================================================

import { useMemo } from 'react'
import { CalendarClock, Download } from 'lucide-react'
import { ERP_PLAN_MAX_DAYS, addDays, dayNumber, type ErpPlanBasis, type ErpPlanLine, type ErpPlanResponse, type ErpPlanState, type ErpPlanSum } from '@qc/shared/planning'
import { calendarDay } from '@qc/shared/rules'
import { Badge, Button, EmptyState, Input, type BadgeTone } from '@/components/ui'
import { Segmented } from '@/components/ui/PageShell'
import { usePersistedState } from '@/lib/usePersistedState'
import { downloadWorkbook, type CellValue } from '@/lib/xlsxWrite'
import { useErpPlan } from '@/services/planning'
import { useAuth } from '@/store/AuthContext'
import { DataGrid, ErrorNote, Figure, Loading, Meter, PartFrame, useGrid, type GridColumn } from './common'
import { dayLabel, qtyLabel, tonnes } from './format'

type View = 'days' | 'machines' | 'customers' | 'orders' | 'lines'
type Span = 'past' | 'ahead' | 'both' | 'custom'

const STATE_NAME: Record<ErpPlanBasis, Record<ErpPlanState, string>> = {
  finish: { 'on-time': 'Finished on time', late: 'Finished late', overdue: 'Overdue', coming: 'To come' },
  start: { 'on-time': 'Started on time', late: 'Started late', overdue: 'Not started', coming: 'To come' },
}
const STATE_TONE: Record<ErpPlanState, BadgeTone> = { 'on-time': 'green', late: 'amber', overdue: 'red', coming: 'blue' }

const pct = (n: number, of: number): number | null => (of > 0 ? Math.min(100, (n / of) * 100) : null)
const pctText = (n: number, of: number) => {
  const p = pct(n, of)
  return p === null ? '—' : `${Math.round(p)}%`
}
/** Done of a sum: by weight when its lines have one, else by pieces. */
const donePct = (s: ErpPlanSum) => (s.weightKg > 0 ? pct(s.finishedKg, s.weightKg) : pct(s.finishedQty, s.requiredQty))
const tone = (p: number | null, past: boolean): 'brand' | 'danger' | 'success' | 'warning' => (p === null || !past ? 'brand' : p >= 99.5 ? 'success' : p < 60 ? 'danger' : 'warning')

/** A row of sums with what it is a sum of. */
interface SumRow extends ErpPlanSum {
  id: string
  name: string
  /** A second naming column (a machine's factory, an order's customer). */
  extra?: string
  day?: string
  /** All its lines' days are before today. */
  past: boolean
}

function sumColumns(basis: ErpPlanBasis, first: { label: string; extra?: string; day?: boolean }, today: string): GridColumn<SumRow>[] {
  const num = (key: string, label: string, get: (r: SumRow) => number, weight = false, danger = false): GridColumn<SumRow> => ({
    key,
    label,
    numeric: true,
    right: true,
    value: (r) => String(Math.round(get(r))),
    sortValue: get,
    cell: (r) => {
      const v = get(r)
      const text = weight ? (v > 0 ? tonnes(v) : '—') : v === 0 ? '—' : qtyLabel(v)
      return danger && v > 0 ? <span className="font-semibold text-danger-700 dark:text-danger-400">{text}</span> : text
    },
  })
  const cols: GridColumn<SumRow>[] = [
    {
      key: 'name',
      label: first.label,
      className: 'whitespace-nowrap',
      value: (r) => r.name,
      sortValue: first.day ? (r) => r.day ?? '' : undefined,
      cell: (r) => (
        <span className="font-semibold">
          {r.name}
          {first.day && r.day === today && (
            <Badge tone="blue" className="ml-2">
              Today
            </Badge>
          )}
        </span>
      ),
    },
  ]
  if (first.extra) cols.push({ key: 'extra', label: first.extra, value: (r) => r.extra ?? '', cell: (r) => r.extra || '—' })
  cols.push(num('lines', 'Lines', (r) => r.lines), num('planned', 'Planned pcs', (r) => r.requiredQty), num('made', 'Made', (r) => r.finishedQty))
  if (basis === 'finish') cols.push(num('byday', 'Made by the day', (r) => r.madeByDayQty))
  cols.push(
    num('left', 'Left', (r) => r.remainingQty),
    num('weight', 'Weight', (r) => r.weightKg, true),
    num('weightMade', 'Weight made', (r) => r.finishedKg, true),
    {
      key: 'done',
      label: 'Done',
      numeric: true,
      className: 'w-[190px]',
      value: (r) => {
        const p = donePct(r)
        return p === null ? '' : String(Math.round(p))
      },
      sortValue: donePct,
      cell: (r) => (r.lines === 0 ? <span className="text-muted">—</span> : <Meter pct={donePct(r)} label={`Done of ${r.name}`} tone={tone(donePct(r), r.past)} />),
    },
    num('onTime', 'On time', (r) => r.onTime),
    num('late', 'Late', (r) => r.late),
    num('overdue', basis === 'finish' ? 'Overdue' : 'Not started', (r) => r.overdue, false, true),
  )
  return cols
}

function lineColumns(basis: ErpPlanBasis, machineName: (key: string) => string): GridColumn<ErpPlanLine>[] {
  const num = (key: string, label: string, get: (r: ErpPlanLine) => number | null, weight = false): GridColumn<ErpPlanLine> => ({
    key,
    label,
    numeric: true,
    right: true,
    value: (r) => {
      const v = get(r)
      return v === null ? '' : String(Math.round(v))
    },
    sortValue: get,
    cell: (r) => (weight ? tonnes(get(r)) : qtyLabel(get(r))),
  })
  const dayCol = (key: string, label: string, get: (r: ErpPlanLine) => string | null): GridColumn<ErpPlanLine> => ({
    key,
    label,
    numeric: true,
    className: 'whitespace-nowrap',
    value: (r) => get(r) ?? '',
    sortValue: get,
    cell: (r) => dayLabel(get(r)),
  })
  return [
    dayCol('day', basis === 'finish' ? 'Planned finish' : 'Planned start', (r) => r.day),
    { key: 'order', label: 'Order', className: 'whitespace-nowrap', value: (r) => r.orderNumber, cell: (r) => <span className="font-semibold">{r.orderNumber}</span> },
    {
      key: 'item',
      label: 'Item',
      value: (r) => r.item,
      noValues: true,
      cell: (r) => (
        <span className="block max-w-[240px] truncate" title={`${r.item}${r.itemCode ? ` (${r.itemCode})` : ''}`}>
          {r.item || r.itemCode}
        </span>
      ),
    },
    { key: 'line', label: 'Order ID', value: (r) => r.lineKey, noValues: true, cell: (r) => <span className="text-muted">{r.lineKey}</span> },
    { key: 'customer', label: 'Customer', value: (r) => r.customer, cell: (r) => r.customer || '—' },
    { key: 'machine', label: 'Machine', className: 'whitespace-nowrap', value: (r) => machineName(r.machineKey), cell: (r) => machineName(r.machineKey) },
    num('planned', 'Planned pcs', (r) => r.requiredQty),
    num('made', 'Made', (r) => r.finishedQty),
    ...(basis === 'finish' ? [num('byday', 'Made by the day', (r) => r.madeByDayQty)] : []),
    num('left', 'Left', (r) => r.remainingQty),
    num('weight', 'Weight', (r) => r.weightKg, true),
    basis === 'finish' ? dayCol('worked', 'Last worked', (r) => r.lastWorkDay) : dayCol('worked', 'First worked', (r) => r.firstWorkDay),
    dayCol('due', 'Due', (r) => r.dueDate),
    {
      key: 'state',
      label: 'State',
      className: 'whitespace-nowrap',
      value: (r) => STATE_NAME[basis][r.state],
      cell: (r) => <Badge tone={STATE_TONE[r.state]}>{STATE_NAME[basis][r.state]}</Badge>,
    },
    {
      key: 'daysLate',
      label: 'Days late',
      numeric: true,
      right: true,
      value: (r) => String(r.daysLate),
      sortValue: (r) => r.daysLate,
      cell: (r) => (r.daysLate > 0 ? <span className="font-semibold text-danger-700 dark:text-danger-400">{r.daysLate} d</span> : '—'),
    },
  ]
}

const EXPORT_SUM = (basis: ErpPlanBasis) => ['Lines', 'Planned pcs', 'Made', 'Made by the day', 'Left', 'Weight kg', 'Weight made kg', 'Done %', 'On time', 'Late', basis === 'finish' ? 'Overdue' : 'Not started']
const exportSum = (r: SumRow): CellValue[] => {
  const p = donePct(r)
  return [r.lines, r.requiredQty, r.finishedQty, r.madeByDayQty, r.remainingQty, r.weightKg, r.finishedKg, p === null ? null : Math.round(p), r.onTime, r.late, r.overdue]
}

function Table({ data, view, basis }: { data: ErpPlanResponse; view: View; basis: ErpPlanBasis }) {
  const machineName = useMemo(() => {
    const names = new Map(data.machines.map((m) => [m.key, m.name]))
    return (key: string) => names.get(key) ?? (key || 'No machine')
  }, [data])
  const sumRows = useMemo<SumRow[]>(() => {
    const today = data.today
    if (view === 'days') return data.days.map((d) => ({ ...d, id: d.day, name: dayLabel(d.day, true), day: d.day, past: d.day < today }))
    // A group is past when nothing of it is still to come.
    if (view === 'machines') return data.machines.map((m) => ({ ...m, id: m.key, name: m.name, extra: m.factory, past: m.coming === 0 }))
    if (view === 'customers') return data.customers.map((c) => ({ ...c, id: c.customer, name: c.customer || 'No customer', past: c.coming === 0 }))
    if (view === 'orders') return data.orders.map((o) => ({ ...o, id: o.orderNumber, name: o.orderNumber, extra: o.customer, past: o.coming === 0 }))
    return []
  }, [data, view])
  const sumCols = useMemo(
    () =>
      sumColumns(
        basis,
        view === 'days' ? { label: 'Day', day: true } : view === 'machines' ? { label: 'Machine', extra: 'Factory' } : view === 'orders' ? { label: 'Order', extra: 'Customer' } : { label: 'Customer' },
        data.today,
      ),
    [basis, view, data.today],
  )
  const lineCols = useMemo(() => lineColumns(basis, machineName), [basis, machineName])
  const sumView = useGrid(sumRows, sumCols)
  const lineView = useGrid(data.lines, lineCols)
  const noun = view === 'days' ? 'days' : view
  const empty = <EmptyState icon={<CalendarClock className="h-10 w-10" />} title="Nothing here" hint={data.totals.lines === 0 ? `The ERP plans no line to ${basis} in these days.` : 'None matches the filters.'} />
  const rows = view === 'lines' ? lineView.rows.length : sumView.rows.length
  const exportIt = () => {
    const name = `Finish plan ${data.from} to ${data.to}`
    if (view === 'lines') {
      downloadWorkbook(`${name}.xlsx`, [
        {
          name: 'Lines',
          header: [basis === 'finish' ? 'Planned finish' : 'Planned start', 'Order', 'Item code', 'Item', 'Order ID', 'Customer', 'Machine', 'Planned pcs', 'Made', 'Made by the day', 'Left', 'Weight kg', 'Planned start', 'Planned finish', 'First worked', 'Last worked', 'Due', 'State', 'Days late'],
          rows: lineView.rows.map((l) => [l.day, l.orderNumber, l.itemCode, l.item, l.lineKey, l.customer, machineName(l.machineKey), l.requiredQty, l.finishedQty, l.madeByDayQty, l.remainingQty, l.weightKg, l.plannedStart, l.plannedFinish, l.firstWorkDay, l.lastWorkDay, l.dueDate, STATE_NAME[basis][l.state], l.daysLate]),
        },
      ])
    } else {
      const extra = sumCols.find((c) => c.key === 'extra')?.label
      downloadWorkbook(`${name}.xlsx`, [
        {
          name: noun,
          header: [sumCols[0].label, ...(extra ? [extra] : []), ...EXPORT_SUM(basis)],
          rows: sumView.rows.map((r) => [view === 'days' ? (r.day ?? r.name) : r.name, ...(extra ? [r.extra ?? ''] : []), ...exportSum(r)]),
        },
      ])
    }
  }
  const footer = (
    <>
      {view === 'lines' && data.truncated && <span>The first 5,000 lines: the figures above count them all. Narrow the days to list the rest.</span>}
      <span className="flex-1" />
      <Button className="min-h-[32px] px-2 py-1 text-xs" onClick={exportIt} disabled={rows === 0}>
        <Download className="h-3.5 w-3.5" /> Excel
      </Button>
    </>
  )
  return view === 'lines' ? (
    <DataGrid
      view={lineView}
      columns={lineCols}
      rowKey={(l) => l.lineKey}
      total={data.lines.length}
      noun="lines"
      caption="The lines planned in these days"
      empty={empty}
      footer={footer}
    />
  ) : (
    <DataGrid
      view={sumView}
      columns={sumCols}
      rowKey={(r) => r.id}
      total={sumRows.length}
      noun={noun}
      caption={`The ERP's plan by ${noun}`}
      empty={empty}
      rowClass={(r) => (view === 'days' && r.day === data.today ? 'bg-brand-50/60 dark:bg-brand-500/10' : view === 'days' && r.lines === 0 ? 'text-muted' : undefined)}
      footer={footer}
    />
  )
}

export function ErpPlanSection() {
  const { factoryTimeZone } = useAuth()
  const today = calendarDay(new Date(), factoryTimeZone)
  const [span, setSpan] = usePersistedState<Span>('planning.erpPlan.span', 'past')
  const [custom, setCustom] = usePersistedState<{ from: string; to: string }>('planning.erpPlan.custom', { from: addDays(today, -7), to: addDays(today, 6) })
  const [basis, setBasis] = usePersistedState<ErpPlanBasis>('planning.erpPlan.basis', 'finish')
  const [view, setView] = usePersistedState<View>('planning.erpPlan.view', 'days')
  // The ready spans move with today: the last 7 days, the coming 7 (today first), or both.
  const { from, to } = span === 'past' ? { from: addDays(today, -7), to: addDays(today, -1) } : span === 'ahead' ? { from: today, to: addDays(today, 6) } : span === 'both' ? { from: addDays(today, -7), to: addDays(today, 6) } : custom
  const length = dayNumber(to) - dayNumber(from) + 1
  const valid = from <= to && length <= ERP_PLAN_MAX_DAYS
  const { data, error, isLoading, refetch } = useErpPlan(valid ? from : to, to, basis)
  const setDay = (which: 'from' | 'to', value: string) => {
    if (!value) return
    setCustom({ from, to, [which]: value })
    setSpan('custom')
  }
  const finish = basis === 'finish'
  const t = data?.totals
  const hasPast = !!data && data.past.lines > 0
  const hasAhead = !!data && data.ahead.lines > 0
  return (
    <PartFrame
      toolbar={
        <>
          <Segmented
            label="Days"
            value={span}
            onChange={setSpan}
            options={[
              { value: 'past', label: 'Last 7 days' },
              { value: 'ahead', label: 'Next 7 days' },
              { value: 'both', label: 'Both' },
              ...(span === 'custom' ? [{ value: 'custom' as const, label: 'Chosen days' }] : []),
            ]}
          />
          <Input type="date" value={from} max={to} onChange={(e) => setDay('from', e.target.value)} aria-label="From" className="h-10 w-auto py-0 text-sm touch:h-11" />
          <span className="text-13 text-muted">to</span>
          <Input type="date" value={to} min={from} onChange={(e) => setDay('to', e.target.value)} aria-label="To" className="h-10 w-auto py-0 text-sm touch:h-11" />
          <Segmented
            label="Read by"
            value={basis}
            onChange={setBasis}
            options={[
              { value: 'finish', label: 'Planned finish' },
              { value: 'start', label: 'Planned start' },
            ]}
          />
          <Segmented
            label="Show by"
            value={view}
            onChange={setView}
            options={[
              { value: 'days', label: 'Days' },
              { value: 'machines', label: 'Machines' },
              { value: 'customers', label: 'Customers' },
              { value: 'orders', label: 'Orders' },
              { value: 'lines', label: 'Lines' },
            ]}
          />
        </>
      }
    >
      {!valid ? (
        <div className="p-4">
          <EmptyState icon={<CalendarClock className="h-10 w-10" />} title="Choose the days" hint={`From a day to a later one, at most ${ERP_PLAN_MAX_DAYS} days at once.`} />
        </div>
      ) : isLoading ? (
        <Loading what="Reading the ERP’s plan and the production record" />
      ) : error || !data || !t ? (
        <div className="p-4">
          <ErrorNote error={error} retry={() => void refetch()} />
        </div>
      ) : (
        <>
          <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-slate-200 p-3 md:grid-cols-3 xl:grid-cols-5 dark:border-slate-700">
            <Figure label={finish ? 'Planned to finish' : 'Planned to start'} value={`${qtyLabel(t.requiredQty)} pcs`} sub={`${t.weightKg > 0 ? `${tonnes(t.weightKg)} · ` : ''}${t.lines.toLocaleString()} lines`} />
            <Figure
              label="Made so far"
              value={`${qtyLabel(t.finishedQty)} pcs`}
              tone={hasPast && !hasAhead ? (t.remainingQty > 0 ? 'warning' : 'success') : undefined}
              sub={`${pctText(t.finishedQty, t.requiredQty)} of pieces${t.weightKg > 0 ? ` · ${pctText(t.finishedKg, t.weightKg)} of weight (${tonnes(t.finishedKg)})` : ''}`}
            />
            {finish ? (
              <Figure
                label="Made by the planned day"
                value={hasPast ? `${qtyLabel(data.past.madeByDayQty)} pcs` : '—'}
                sub={hasPast ? `${pctText(data.past.madeByDayQty, data.past.requiredQty)} of past plan · ${data.past.onTime} on time, ${data.past.late} late` : 'No past day in this span'}
              />
            ) : (
              <Figure label="Lines started" value={`${(t.onTime + t.late).toLocaleString()} of ${t.lines.toLocaleString()}`} sub={`${t.onTime} on time, ${t.late} late`} />
            )}
            <Figure
              label={finish ? 'Still to make' : 'Not started'}
              value={finish ? `${qtyLabel(t.remainingQty)} pcs` : `${(t.overdue + t.coming).toLocaleString()} lines`}
              tone={t.overdue > 0 ? 'danger' : undefined}
              sub={`${finish && t.weightKg > 0 ? `${tonnes(t.remainingKg)} · ` : ''}${t.overdue} ${finish ? 'overdue' : 'past their day'}, ${t.coming} to come`}
            />
            <Figure
              label={finish ? 'Overdue from before' : 'Not started from before'}
              value={`${data.carried.lines.toLocaleString()} lines`}
              tone={data.carried.lines > 0 ? 'warning' : undefined}
              sub={data.carried.lines > 0 ? `${qtyLabel(data.carried.remainingQty)} pcs${data.carried.remainingKg > 0 ? ` · ${tonnes(data.carried.remainingKg)}` : ''} before ${dayLabel(from < today ? from : today)}` : `Nothing open planned before ${dayLabel(from < today ? from : today)}`}
            />
          </div>
          <p className="shrink-0 border-b border-slate-200 px-3 py-1.5 text-xs text-muted dark:border-slate-700">
            {finish
              ? 'By the ERP’s planned finish. Past days: what should have been finished, what was, and what is still open. Today on: what the plan will bring, less what is made already.'
              : 'By the ERP’s planned start. Past days: the lines that should have started, and whether they did. Today on: the lines about to start.'}{' '}
            Made by the day comes from the production record; weight made is each line’s weight by its finished share.
          </p>
          <Table key={`${view}|${basis}`} data={data} view={view} basis={basis} />
        </>
      )}
    </PartFrame>
  )
}
