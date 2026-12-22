// ============================================================================
// §31 — Outsource inspection's two lists over every project: On hold &
// rejected (the visits with held or rejected pieces and the items on Hold,
// each decided right on its row) and History (every decision: what it was,
// what it became, who, when and why). Both filtered per column and exported.
// ============================================================================

import { useEffect, useState } from 'react'
import { History, Loader2, PauseCircle } from 'lucide-react'
import {
  HISTORY_KIND_NAMES, OUTSOURCE_PERMISSIONS, OUTSOURCE_PROCESS_NAMES, historyWords, itemLabel,
  type OutsourceHeldQuery, type OutsourceHeldRow, type OutsourceHistoryQuery,
} from '@qc/shared/outsource'
import { Badge, Button, Card, EmptyState, Field, Input } from '@/components/ui'
import { ExportMenu, FilterBar, Segmented } from '@/components/ui/PageShell'
import { ScrollX } from '@/components/ui/ScrollX'
import { ServerHeadRow, useServerColumns, type ServerColumn } from '@/components/ui/ColumnFilter'
import { supDay } from '@/components/suppliers/common'
import { downloadWorkbook } from '@/lib/xlsxWrite'
import { usePersistedState } from '@/lib/usePersistedState'
import { formatDateTime } from '@/lib/utils'
import {
  fetchAllOutsourceHeld, fetchAllOutsourceHistory, loadOutsourceHeldValues, loadOutsourceHistoryValues, useOutsourceHeld, useOutsourceHistory,
} from '@/services/outsource'
import { useDebounced } from '@/services/queries'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'
import { DecideDialog, ItemStatusDialog } from './DecideDialogs'

const PAGE = 50
const TH = 'px-3 py-2.5'
const day = (v: string) => (v ? supDay(v) : v)
const itemOf = (r: { itemName: string; drawingNo: string; drawingRev: string }) => itemLabel({ name: r.itemName, drawingNo: r.drawingNo, drawingRev: r.drawingRev })

const HELD_HEAD: ServerColumn[] = [
  { key: 'inspectedOn', label: 'Visit', numeric: true, formatValue: day }, { key: 'project', label: 'Project' }, { key: 'supplier', label: 'Supplier' }, { key: 'item', label: 'Item' },
  { key: 'process', label: 'Process' }, { key: 'hold', label: 'On hold', numeric: true }, { key: 'rejected', label: 'Rejected', numeric: true }, { key: 'notes', label: 'Notes' }, { key: 'by', label: 'By' },
]
const HISTORY_HEAD: ServerColumn[] = [
  { key: 'at', label: 'When', numeric: true, formatValue: day }, { key: 'project', label: 'Project' }, { key: 'item', label: 'Item' }, { key: 'kind', label: 'Change' },
  { key: 'from', label: 'It was' }, { key: 'to', label: 'It became' }, { key: 'reason', label: 'Why' }, { key: 'by', label: 'By' }, { key: 'supplier', label: 'Supplier' },
]
const labelOf = (head: ServerColumn[]) => (key: string) => head.find((c) => c.key === key)?.label ?? key

const Loading = () => <p className="flex items-center justify-center gap-2 py-14 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>
const Failed = ({ message, retry }: { message: string; retry: () => void }) => <p role="alert" className="py-10 text-center text-sm text-danger-600">{message} <button type="button" className="underline" onClick={retry}>Retry</button></p>
function Pager({ total, offset, hasMore, busy, setOffset, what }: { total: number; offset: number; hasMore: boolean; busy: boolean; setOffset: (f: (x: number) => number) => void; what: string }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted"><span>{total.toLocaleString()} {what}</span>
    <div className="flex gap-2"><Button disabled={!offset || busy} onClick={() => setOffset((x) => Math.max(0, x - PAGE))}>Previous</Button><Button disabled={!hasMore || busy} onClick={() => setOffset((x) => x + PAGE)}>Next</Button></div></div>
}

export function HeldRegister({ onOpen }: { onOpen: (itemId: string) => void }) {
  const { toast } = useApp()
  const { can } = useAuth()
  const record = can(OUTSOURCE_PERMISSIONS.record)
  const [show, setShow] = usePersistedState<'all' | 'hold' | 'rejected'>('qc-outsource:held', 'all')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [deciding, setDeciding] = useState<OutsourceHeldRow | null>(null)
  const columnsView = useServerColumns()
  const query: OutsourceHeldQuery = { q: useDebounced(search, 250) || undefined, show: show === 'all' ? undefined : show, cf: columnsView.cf, sort: columnsView.sortParam }
  const list = useOutsourceHeld({ ...query, offset, limit: PAGE })
  useEffect(() => setOffset(0), [columnsView.cf, columnsView.sortParam])
  const chips = columnsView.chips(labelOf(HELD_HEAD))
  // The last row of a page decided leaves the page empty: step back to the one before.
  const empty = !!list.data && !list.data.rows.length && offset > 0
  useEffect(() => { if (empty) setOffset((x) => Math.max(0, x - PAGE)) }, [empty])
  async function exportHeld() {
    setExporting(true)
    try {
      const all = await fetchAllOutsourceHeld(query)
      downloadWorkbook(`Outsource on hold and rejected ${new Date().toISOString().slice(0, 10)}`, [{
        name: 'On hold and rejected',
        header: ['Visit', 'Project', 'Supplier', 'Item', 'Process', 'On hold', 'Rejected', 'Notes', 'By'],
        rows: all.rows.map((h) => [h.inspectedOn, h.project, h.supplier, itemOf(h), h.process ? OUTSOURCE_PROCESS_NAMES[h.process] : '', h.kind === 'item' ? 'The whole item' : h.counts.hold, h.kind === 'item' ? null : h.counts.rejected, h.notes, h.byName]),
      }])
      if (all.total > all.rows.length) toast(`The first ${all.rows.length.toLocaleString()} of ${all.total.toLocaleString()} rows were exported: filter the list for the rest.`, 'info')
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not export.', 'error') }
    finally { setExporting(false) }
  }
  const label = (h: OutsourceHeldRow) => (h.kind === 'item' ? 'Change status' : h.counts.hold && show !== 'rejected' ? 'Decide the Hold' : 'Change')
  return <div className="space-y-3">
    <Segmented value={show} onChange={(v) => { setShow(v); setOffset(0) }} label="Show" options={[{ value: 'all', label: 'All' }, { value: 'hold', label: 'On hold' }, { value: 'rejected', label: 'Rejected' }]} />
    <FilterBar search={{ value: search, onChange: (v) => { setSearch(v); setOffset(0) }, placeholder: 'Project, supplier, item, drawing, notes…', label: 'Search what is on hold or rejected' }}
      chips={chips} onReset={() => { setSearch(''); setOffset(0); columnsView.clear() }} canReset={!!(search || chips.length)}
      actions={<ExportMenu busy={exporting} items={[{ label: 'Export to Excel', onClick: () => void exportHeld(), disabled: !list.data?.total }]} />} />
    {list.isPending ? <Loading /> : list.isError ? <Failed message={list.error.message} retry={() => void list.refetch()} />
      : !list.data.rows.length ? <EmptyState icon={<PauseCircle className="h-10 w-10" />} title={search || chips.length ? 'Nothing matches' : show === 'rejected' ? 'Nothing is rejected' : show === 'hold' ? 'Nothing is on hold' : 'Nothing is on hold or rejected'} />
      : <Card className="overflow-hidden"><ScrollX label="On hold and rejected"><table className="w-full min-w-[1000px] text-left text-sm">
        <thead className="bg-slate-50 text-xs font-semibold text-muted dark:bg-slate-800/60"><ServerHeadRow view={columnsView} columns={HELD_HEAD} className={TH} load={(column, term) => loadOutsourceHeldValues(query, column, term)} /></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.rows.map((h) => <tr key={`${h.kind}-${h.id}`} className="cursor-pointer align-top hover:bg-slate-50 dark:hover:bg-slate-800/50" tabIndex={0} onClick={() => onOpen(h.itemId)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen(h.itemId)}>
          <td className="whitespace-nowrap px-3 py-2.5">{supDay(h.inspectedOn)}</td>
          <td dir="auto" className="px-3 py-2.5 font-semibold">{h.project}</td>
          <td dir="auto" className="px-3 py-2.5">{h.supplier || '—'}</td>
          <td dir="auto" className="px-3 py-2.5">{itemOf(h)}</td>
          <td className="px-3 py-2.5">{h.process ? OUTSOURCE_PROCESS_NAMES[h.process] : '—'}</td>
          <td className="px-3 py-2.5 tabular-nums">{h.kind === 'item' ? <Badge tone="amber">Whole item</Badge> : h.counts.hold ? <Badge tone="amber">{h.counts.hold.toLocaleString()}</Badge> : <span className="text-muted">0</span>}
            {record && <Button className="mt-1.5 flex !min-h-0 whitespace-nowrap px-2.5 py-1.5 text-xs touch:!min-h-[40px]" aria-label={`${label(h)}: ${itemOf(h)}, ${h.project}`} onClick={(e) => { e.stopPropagation(); setDeciding(h) }}>{label(h)}</Button>}</td>
          <td className="px-3 py-2.5 tabular-nums">{h.counts.rejected ? <Badge tone="red">{h.counts.rejected.toLocaleString()}</Badge> : <span className="text-muted">{h.kind === 'item' ? '—' : 0}</span>}</td>
          <td dir="auto" className="max-w-72 px-3 py-2.5">{h.notes || '—'}</td>
          <td className="px-3 py-2.5">{h.byName}</td>
        </tr>)}</tbody>
      </table></ScrollX></Card>}
    {list.data && <Pager total={list.data.total} offset={offset} hasMore={list.data.hasMore} busy={list.isFetching} setOffset={setOffset} what="on hold or rejected" />}
    {deciding && (deciding.kind === 'item'
      ? <ItemStatusDialog item={{ id: deciding.itemId, version: deciding.version, status: 'hold' }} itemName={itemOf(deciding)} onClose={() => setDeciding(null)} />
      : <DecideDialog visit={deciding} itemName={itemOf(deciding)} from={deciding.counts.hold && show !== 'rejected' ? 'hold' : 'rejected'} onClose={() => setDeciding(null)} />)}
  </div>
}

export function HistoryRegister({ onOpen }: { onOpen: (itemId: string) => void }) {
  const { toast } = useApp()
  const [show, setShow] = usePersistedState<'changes' | 'all'>('qc-outsource:history', 'all')
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [offset, setOffset] = useState(0)
  const [exporting, setExporting] = useState(false)
  const columnsView = useServerColumns()
  const query: OutsourceHistoryQuery = { q: useDebounced(search, 250) || undefined, changes: show === 'changes' ? 'true' : undefined, from: from || undefined, to: to || undefined, cf: columnsView.cf, sort: columnsView.sortParam }
  const list = useOutsourceHistory({ ...query, offset, limit: PAGE })
  useEffect(() => setOffset(0), [columnsView.cf, columnsView.sortParam])
  const change = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); setOffset(0) }
  const chips = [
    ...(from ? [{ key: 'from', label: `From: ${from}`, onRemove: () => change(setFrom)('') }] : []),
    ...(to ? [{ key: 'to', label: `To: ${to}`, onRemove: () => change(setTo)('') }] : []),
    ...columnsView.chips(labelOf(HISTORY_HEAD)),
  ]
  const whyOf = (h: { reason: string; concessionBy: string }) => [h.reason, h.concessionBy && `Concession given by ${h.concessionBy}`].filter(Boolean).join(' · ')
  async function exportHistory() {
    setExporting(true)
    try {
      const all = await fetchAllOutsourceHistory(query)
      downloadWorkbook(`Outsource history ${new Date().toISOString().slice(0, 10)}`, [{
        name: 'History',
        header: ['When', 'Project', 'Supplier', 'Item', 'Visit', 'Process', 'Change', 'It was', 'It became', 'Why', 'By'],
        rows: all.rows.map((h) => { const w = historyWords(h); return [formatDateTime(h.at), h.project, h.supplier, itemOf(h), h.inspectedOn, h.process ? OUTSOURCE_PROCESS_NAMES[h.process] : '', HISTORY_KIND_NAMES[h.kind], w.was, w.became, whyOf(h), h.byName] }),
      }])
      if (all.total > all.rows.length) toast(`The first ${all.rows.length.toLocaleString()} of ${all.total.toLocaleString()} changes were exported: narrow the dates for the rest.`, 'info')
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not export.', 'error') }
    finally { setExporting(false) }
  }
  return <div className="space-y-3">
    <Segmented value={show} onChange={change(setShow)} label="Show" options={[{ value: 'all', label: 'Every decision' }, { value: 'changes', label: 'Changes only' }]} />
    <FilterBar search={{ value: search, onChange: change(setSearch), placeholder: 'Project, item, reason, name…', label: 'Search the history' }}
      more={<><Field label="Changed from"><Input type="date" value={from} onChange={(e) => change(setFrom)(e.target.value)} /></Field><Field label="Changed to"><Input type="date" value={to} onChange={(e) => change(setTo)(e.target.value)} /></Field></>}
      moreCount={Number(!!from) + Number(!!to)} chips={chips} onReset={() => { setSearch(''); setFrom(''); setTo(''); setOffset(0); columnsView.clear() }} canReset={!!(search || chips.length)}
      actions={<ExportMenu busy={exporting} items={[{ label: 'Export to Excel', onClick: () => void exportHistory(), disabled: !list.data?.total }]} />} />
    {list.isPending ? <Loading /> : list.isError ? <Failed message={list.error.message} retry={() => void list.refetch()} />
      : !list.data.rows.length ? <EmptyState icon={<History className="h-10 w-10" />} title={search || chips.length ? 'Nothing matches' : show === 'changes' ? 'No decision was changed' : 'No decisions yet'} />
      : <Card className="overflow-hidden"><ScrollX label="Outsource history"><table className="w-full min-w-[1100px] text-left text-sm">
        <thead className="bg-slate-50 text-xs font-semibold text-muted dark:bg-slate-800/60"><ServerHeadRow view={columnsView} columns={HISTORY_HEAD} className={TH} load={(column, term) => loadOutsourceHistoryValues(query, column, term)} /></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.rows.map((h) => { const w = historyWords(h); return <tr key={h.id} className="cursor-pointer align-top hover:bg-slate-50 dark:hover:bg-slate-800/50" tabIndex={0} onClick={() => onOpen(h.itemId)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen(h.itemId)}>
          <td className="whitespace-nowrap px-3 py-2.5">{formatDateTime(h.at)}</td>
          <td dir="auto" className="px-3 py-2.5 font-semibold">{h.project}</td>
          <td className="px-3 py-2.5"><span dir="auto">{itemOf(h)}</span>{h.process && <span className="block text-xs text-muted">{OUTSOURCE_PROCESS_NAMES[h.process]}, visit of {supDay(h.inspectedOn)}</span>}</td>
          <td className="px-3 py-2.5"><Badge tone={h.kind === 'recorded' ? 'neutral' : h.kind === 'corrected' ? 'blue' : 'amber'}>{HISTORY_KIND_NAMES[h.kind]}</Badge></td>
          <td className="px-3 py-2.5 tabular-nums">{w.was || '—'}</td>
          <td className="px-3 py-2.5 font-medium tabular-nums">{w.became || '—'}</td>
          <td className="max-w-80 px-3 py-2.5">{h.reason ? <span dir="auto" className="block">{h.reason}</span> : !h.concessionBy && '—'}{h.concessionBy && <span className="block text-xs text-muted">Concession given by <bdi>{h.concessionBy}</bdi></span>}</td>
          <td className="px-3 py-2.5">{h.byName}</td>
          <td dir="auto" className="px-3 py-2.5">{h.supplier || '—'}</td>
        </tr> })}</tbody>
      </table></ScrollX></Card>}
    {list.data && <Pager total={list.data.total} offset={offset} hasMore={list.data.hasMore} busy={list.isFetching} setOffset={setOffset} what="decisions" />}
  </div>
}
