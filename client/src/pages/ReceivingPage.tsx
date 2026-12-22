// ============================================================================
// §27 — Receiving: what comes in, from the warehouse's door to quality's
// decision and back. Its parts, each its own address:
//
// A part of the QA tab (QaPage), at /qa/receiving; its own parts below it:
//
//   • Delivery notes (/qa/receiving) — the warehouse sends what came on a PO;
//     quality receiving opens the ones awaiting it and decides each line; the
//     warehouse sees them come back, prints and closes them.
//     /qa/receiving/notes/<id> opens one (the bell's alerts link there).
//   • Items (/qa/receiving/items) — every item received with its decision, one
//     list filtered: Accepted, Hold, Rejected… for quality, the warehouse or
//     anyone who follows a supplier. Quality decides a Hold, or changes a
//     rejection, right there on its row.
//   • History (/qa/receiving/history) — every decision ever given, what the
//     item was and what it became, by whom and why.
//   • Coils & MTC (/qa/receiving/coils) — the coils on the suppliers' papers,
//     matched with the MTC register: the ones still without a certificate.
//   • Purchase orders — the POs received against, imported or typed in.
//   • Setup — the lists, for whoever sets receiving up.
// ============================================================================

import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ClipboardList, History, Loader2, PackageCheck, Plus, Settings2, ShoppingCart, Cylinder } from 'lucide-react'
import {
  DELIVERY_NOTE_STATUSES, DELIVERY_NOTE_STATUS_NAMES, RECEIVING_PATH, RECEIVING_PERMISSIONS, RECEIVING_STATUS_NAMES, receivingNotePath, decisionsOpen,
  type DeliveredCoilListQuery, type DeliveryNote, type DeliveryNoteListQuery, type DeliveryNoteSummary, type ReceivedItem, type ReceivedItemListQuery, type ReceivingHistoryQuery, type ReceivingLineStatus,
} from '@qc/shared/receiving'
import { Badge, Button, Card, EmptyState, Field, Input, Modal } from '@/components/ui'
import { ExportMenu, FilterBar, FilterSelect, Segmented } from '@/components/ui/PageShell'
import { ScrollX } from '@/components/ui/ScrollX'
import { ServerHeadRow, useServerColumns, type ServerColumn } from '@/components/ui/ColumnFilter'
import { DecisionDialog } from '@/components/receiving/DecisionDialog'
import { DeliveryNoteDialog } from '@/components/receiving/DeliveryNoteDialog'
import { DeliveryNoteView } from '@/components/receiving/DeliveryNoteView'
import { PurchaseOrders } from '@/components/receiving/PurchaseOrders'
import { ReceivingSetup } from '@/components/receiving/ReceivingSetup'
import { LineBadge, NoteBadge, Parts, dayText, qtyText } from '@/components/receiving/receivingUi'
import { downloadWorkbook } from '@/lib/xlsxWrite'
import { usePersistedState } from '@/lib/usePersistedState'
import { formatDateTime } from '@/lib/utils'
import { useDebounced } from '@/services/queries'
import {
  fetchAllDeliveredCoils, fetchAllReceivedItems, fetchAllReceivingHistory, loadDeliveredCoilValues, loadDeliveryNoteValues, loadReceivedItemValues, loadReceivingHistoryValues,
  useDeliveredCoils, useDeliveryNote, useDeliveryNotes, useReceivedItems, useReceivingHistory, useReceivingOptions,
} from '@/services/receiving'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'

const PAGE = 50
const P = RECEIVING_PERMISSIONS
type Section = 'notes' | 'items' | 'history' | 'coils' | 'purchase-orders' | 'setup'
const SECTIONS: readonly Section[] = ['notes', 'items', 'history', 'coils', 'purchase-orders', 'setup']

function Pager({ total, offset, hasMore, busy, setOffset, what }: { total: number; offset: number; hasMore: boolean; busy: boolean; setOffset: (f: (x: number) => number) => void; what: string }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted"><span>{total.toLocaleString()} {what}</span>
    <div className="flex gap-2"><Button disabled={!offset || busy} onClick={() => setOffset((x) => Math.max(0, x - PAGE))}>Previous</Button><Button disabled={!hasMore || busy} onClick={() => setOffset((x) => x + PAGE)}>Next</Button></div></div>
}

const Loading = () => <p className="flex items-center justify-center gap-2 py-14 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>
const Failed = ({ message, retry }: { message: string; retry: () => void }) => <p role="alert" className="py-10 text-center text-sm text-danger-600">{message} <button type="button" className="underline" onClick={retry}>Retry</button></p>

function FactoryFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const options = useReceivingOptions()
  const factories = (options.data?.lists ?? []).filter((l) => l.list === 'factory')
  if (!factories.length) return null
  return <FilterSelect label="Factory" value={value} onChange={onChange}><option value="">All factories</option>{factories.map((f) => <option key={f.id}>{f.value}</option>)}</FilterSelect>
}

/** A note's lines by decision, in a few words: "3 items · 1 on hold". */
function linesSummary(n: DeliveryNoteSummary): string {
  const parts = [[n.pendingLines, 'awaiting'], [n.acceptedLines, 'accepted'], [n.partialLines, 'partly'], [n.rejectedLines, 'rejected'], [n.holdLines, 'on hold']] as const
  return [`${n.lines} ${n.lines === 1 ? 'item' : 'items'}`, ...parts.filter(([c]) => c > 0 && c !== n.lines).map(([c, w]) => `${c} ${w}`)].join(' · ')
}

/** Each list's columns, with Excel's sort and filter on every header (the keys the server reads). */
const NOTE_HEAD: ServerColumn[] = [
  { key: 'reference', label: 'Note' }, { key: 'deliveredOn', label: 'Arrived', numeric: true, formatValue: dayText }, { key: 'poNumber', label: 'PO' },
  { key: 'supplier', label: 'Supplier' }, { key: 'factory', label: 'Factory' }, { key: 'lines', label: 'Items', numeric: true }, { key: 'coils', label: 'Coils', numeric: true },
  { key: 'status', label: 'State' }, { key: 'createdBy', label: 'Sent by' },
]
const ITEM_HEAD: ServerColumn[] = [
  { key: 'deliveredOn', label: 'Arrived', numeric: true, formatValue: dayText }, { key: 'reference', label: 'Note' }, { key: 'poNumber', label: 'PO' },
  { key: 'supplier', label: 'Supplier' }, { key: 'factory', label: 'Factory' }, { key: 'item', label: 'Item' }, { key: 'drawing', label: 'Drawing · dimensions' },
  { key: 'quantity', label: 'Came', numeric: true }, { key: 'status', label: 'Decision' }, { key: 'why', label: 'Why' }, { key: 'decidedBy', label: 'By' },
]
const COIL_HEAD: ServerColumn[] = [
  { key: 'coilNumber', label: 'Coil' }, { key: 'weight', label: 'Weight', numeric: true, formatValue: (v) => (v ? qtyText(Number(v), 'kg') : v) }, { key: 'heatNumber', label: 'Heat no.' },
  { key: 'mtc', label: 'MTC' }, { key: 'reference', label: 'Note' }, { key: 'poNumber', label: 'PO' }, { key: 'supplier', label: 'Supplier' }, { key: 'factory', label: 'Factory' },
  { key: 'deliveredOn', label: 'Arrived', numeric: true, formatValue: dayText },
]
const HISTORY_HEAD: ServerColumn[] = [
  { key: 'at', label: 'When', numeric: true, formatValue: dayText }, { key: 'item', label: 'Item' }, { key: 'from', label: 'It was' }, { key: 'to', label: 'It became' },
  { key: 'text', label: 'Details' }, { key: 'by', label: 'By' }, { key: 'reference', label: 'Note' }, { key: 'poNumber', label: 'PO' }, { key: 'supplier', label: 'Supplier' },
]
const labelOf = (head: ServerColumn[]) => (key: string) => head.find((c) => c.key === key)?.label ?? key
const TH = 'px-3 py-2.5'

function NotesList({ onOpen }: { onOpen: (id: string) => void }) {
  const { can } = useAuth()
  const [status, setStatus] = usePersistedState<string>('qc-receiving:status', can(P.decide) && !can(P.deliver) ? 'awaiting-qc' : 'open')
  const [search, setSearch] = useState('')
  const [factory, setFactory] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [offset, setOffset] = useState(0)
  const [creating, setCreating] = useState(false)
  const columnsView = useServerColumns()
  const query: DeliveryNoteListQuery = { q: useDebounced(search, 250) || undefined, status: status === 'all' ? undefined : status, factory: factory || undefined, from: from || undefined, to: to || undefined, cf: columnsView.cf, sort: columnsView.sortParam }
  const list = useDeliveryNotes({ ...query, offset, limit: PAGE })
  useEffect(() => setOffset(0), [columnsView.cf, columnsView.sortParam])
  const change = (setter: (v: string) => void) => (v: string) => { setter(v); setOffset(0) }
  const chips = [
    ...(factory ? [{ key: 'factory', label: factory, onRemove: () => change(setFactory)('') }] : []),
    ...(from ? [{ key: 'from', label: `From: ${from}`, onRemove: () => change(setFrom)('') }] : []),
    ...(to ? [{ key: 'to', label: `To: ${to}`, onRemove: () => change(setTo)('') }] : []),
    ...columnsView.chips(labelOf(NOTE_HEAD)),
  ]
  return <div className="space-y-3">
    <FilterBar search={{ value: search, onChange: change(setSearch), placeholder: 'Note, PO, supplier, item, coil…', label: 'Search the delivery notes' }}
      filters={<>
        <FilterSelect label="State" value={status} onChange={change(setStatus)}>
          <option value="open">Not closed</option>
          {DELIVERY_NOTE_STATUSES.map((s) => <option key={s} value={s}>{DELIVERY_NOTE_STATUS_NAMES[s]}</option>)}
          <option value="all">All</option>
        </FilterSelect>
        <FactoryFilter value={factory} onChange={change(setFactory)} />
      </>}
      more={<><Field label="Arrived from"><Input type="date" value={from} onChange={(e) => change(setFrom)(e.target.value)} /></Field><Field label="Arrived to"><Input type="date" value={to} onChange={(e) => change(setTo)(e.target.value)} /></Field></>}
      moreCount={Number(!!from) + Number(!!to)} chips={chips} onReset={() => { setSearch(''); setFactory(''); setFrom(''); setTo(''); setOffset(0); columnsView.clear() }} canReset={!!(search || chips.length)}
      actions={can(P.deliver) ? <Button variant="primary" onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New delivery note</Button> : undefined} />
    {list.isPending ? <Loading /> : list.isError ? <Failed message={list.error.message} retry={() => void list.refetch()} />
      : !list.data.notes.length ? <EmptyState icon={<PackageCheck className="h-10 w-10" />} title="No delivery notes" hint={status === 'awaiting-qc' ? 'Nothing is waiting for quality.' : undefined} />
      : <Card className="overflow-hidden"><ScrollX label="Delivery notes"><table className="w-full min-w-[920px] text-left text-sm">
        <thead className="bg-slate-50 text-xs font-semibold text-muted dark:bg-slate-800/60"><ServerHeadRow view={columnsView} columns={NOTE_HEAD} className={TH} load={(column, term) => loadDeliveryNoteValues(query, column, term)} /></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.notes.map((n) => <tr key={n.id} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" tabIndex={0} onClick={() => onOpen(n.id)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen(n.id)}>
          <td className="whitespace-nowrap px-3 py-2.5 font-semibold">{n.reference}</td>
          <td className="whitespace-nowrap px-3 py-2.5">{dayText(n.deliveredOn)}</td>
          <td className="whitespace-nowrap px-3 py-2.5 font-mono">{n.poNumber}</td>
          <td dir="auto" className="px-3 py-2.5">{n.supplier || '—'}</td>
          <td dir="auto" className="px-3 py-2.5">{n.factory}</td>
          <td className="px-3 py-2.5">{linesSummary(n)}</td>
          <td className="px-3 py-2.5 tabular-nums">{n.coils || '—'}</td>
          <td className="px-3 py-2.5"><NoteBadge status={n.status} /></td>
          <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted">{n.createdByName}<br />{formatDateTime(n.createdAt)}</td>
        </tr>)}</tbody>
      </table></ScrollX></Card>}
    {list.data && <Pager total={list.data.total} offset={offset} hasMore={list.data.hasMore} busy={list.isFetching} setOffset={setOffset} what="delivery notes" />}
    {creating && <DeliveryNoteDialog onClose={() => setCreating(false)} onSaved={(n) => { setCreating(false); onOpen(n.id) }} />}
  </div>
}

const decideLabel = (s: ReceivingLineStatus) => (s === 'pending' ? 'Decide' : s === 'hold' ? 'Decide the Hold' : 'Change')

const ITEM_TABS: { value: 'all' | ReceivingLineStatus; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'accepted', label: 'Accepted' }, { value: 'hold', label: 'Hold' }, { value: 'rejected', label: 'Rejected' },
  { value: 'partial', label: 'Partly accepted' }, { value: 'pending', label: 'Awaiting QC' },
]

/** The decision's window over the register, the note read fresh for it. */
function DecideItem({ item, onClose }: { item: ReceivedItem; onClose: () => void }) {
  const note = useDeliveryNote(item.noteId)
  const line = note.data?.lineItems.find((l) => l.id === item.id)
  if (note.data && line && !note.isFetching) return <DecisionDialog note={note.data} line={line} onClose={onClose} onSaved={onClose} />
  return <Modal open size="sm" title={item.itemCode} onClose={onClose}>{note.isError ? <Failed message={note.error.message} retry={() => void note.refetch()} /> : note.data && !line && !note.isFetching ? <p className="text-sm">This item is no longer on the note.</p> : <Loading />}</Modal>
}

function ItemsRegister({ onOpen }: { onOpen: (id: string) => void }) {
  const { toast } = useApp()
  const { can } = useAuth()
  const [deciding, setDeciding] = useState<ReceivedItem | null>(null)
  const [status, setStatus] = usePersistedState<'all' | ReceivingLineStatus>('qc-receiving:items', 'all')
  const [search, setSearch] = useState('')
  const [factory, setFactory] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [offset, setOffset] = useState(0)
  const [exporting, setExporting] = useState(false)
  const columnsView = useServerColumns()
  const query: ReceivedItemListQuery = { q: useDebounced(search, 250) || undefined, status: status === 'all' ? undefined : status, factory: factory || undefined, from: from || undefined, to: to || undefined, cf: columnsView.cf, sort: columnsView.sortParam }
  const list = useReceivedItems({ ...query, offset, limit: PAGE })
  useEffect(() => setOffset(0), [columnsView.cf, columnsView.sortParam])
  const change = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); setOffset(0) }
  const chips = [
    ...(factory ? [{ key: 'factory', label: factory, onRemove: () => change(setFactory)('') }] : []),
    ...(from ? [{ key: 'from', label: `From: ${from}`, onRemove: () => change(setFrom)('') }] : []),
    ...(to ? [{ key: 'to', label: `To: ${to}`, onRemove: () => change(setTo)('') }] : []),
    ...columnsView.chips(labelOf(ITEM_HEAD)),
  ]
  async function exportItems() {
    setExporting(true)
    try {
      const all = await fetchAllReceivedItems(query)
      downloadWorkbook(`Received items ${new Date().toISOString().slice(0, 10)}`, [{
        name: 'Items',
        header: ['Arrived', 'Note', 'PO', 'Supplier', 'Factory', 'Line', 'Item', 'Description', 'Drawing', 'Dimensions', 'Quantity', 'Unit', 'Decision', 'Accepted', 'Rejected', 'Hold reason', 'Why rejected', 'Notes', 'Decided by', 'Decided at'],
        rows: all.items.map((i) => [i.deliveredOn, i.reference, i.poNumber, i.supplier, i.factory, i.lineNo, i.itemCode, i.description, i.drawing, i.dimensions, i.quantity, i.unit,
          RECEIVING_STATUS_NAMES[i.status], i.acceptedQty, i.rejectedQty, i.holdReason, i.rejectReason, i.decisionNotes, i.decidedByName, i.decidedAt ? formatDateTime(i.decidedAt) : '']),
      }])
      if (all.total > all.items.length) toast(`The first ${all.items.length.toLocaleString()} of ${all.total.toLocaleString()} items were exported: narrow the dates for the rest.`, 'info')
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not export.', 'error') }
    finally { setExporting(false) }
  }
  return <div className="space-y-3">
    <Segmented value={status} onChange={change(setStatus)} label="Decision" options={ITEM_TABS} />
    <FilterBar search={{ value: search, onChange: change(setSearch), placeholder: 'Item, drawing, PO, supplier, reason…', label: 'Search the received items' }}
      filters={<FactoryFilter value={factory} onChange={change(setFactory)} />}
      more={<><Field label="Arrived from"><Input type="date" value={from} onChange={(e) => change(setFrom)(e.target.value)} /></Field><Field label="Arrived to"><Input type="date" value={to} onChange={(e) => change(setTo)(e.target.value)} /></Field></>}
      moreCount={Number(!!from) + Number(!!to)} chips={chips} onReset={() => { setSearch(''); setFactory(''); setFrom(''); setTo(''); setOffset(0); columnsView.clear() }} canReset={!!(search || chips.length)}
      actions={<ExportMenu busy={exporting} items={[{ label: 'Export to Excel', onClick: () => void exportItems(), disabled: !list.data?.total }]} />} />
    {list.isPending ? <Loading /> : list.isError ? <Failed message={list.error.message} retry={() => void list.refetch()} />
      : !list.data.items.length ? <EmptyState icon={<ClipboardList className="h-10 w-10" />} title={status === 'all' ? 'No items received' : `Nothing ${RECEIVING_STATUS_NAMES[status].toLowerCase()}`} />
      : <Card className="overflow-hidden"><ScrollX label="Received items"><table className="w-full min-w-[1100px] text-left text-sm">
        <thead className="bg-slate-50 text-xs font-semibold text-muted dark:bg-slate-800/60"><ServerHeadRow view={columnsView} columns={ITEM_HEAD} className={TH} load={(column, term) => loadReceivedItemValues(query, column, term)} /></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.items.map((i) => <tr key={i.id} className="align-top cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" tabIndex={0} onClick={() => onOpen(i.noteId)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen(i.noteId)}>
          <td className="whitespace-nowrap px-3 py-2.5">{dayText(i.deliveredOn)}</td>
          <td className="whitespace-nowrap px-3 py-2.5 font-semibold">{i.reference}</td>
          <td className="whitespace-nowrap px-3 py-2.5 font-mono">{i.poNumber}</td>
          <td dir="auto" className="px-3 py-2.5">{i.supplier || '—'}</td>
          <td dir="auto" className="px-3 py-2.5">{i.factory}</td>
          <td dir="auto" className="px-3 py-2.5"><span className="font-semibold">{i.itemCode}</span>{i.description && <span className="block text-xs text-muted">{i.description}</span>}</td>
          <td className="px-3 py-2.5"><Parts parts={[i.drawing, i.dimensions]} /></td>
          <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{qtyText(i.quantity, i.unit)}{i.status === 'partial' && <span className="block text-xs text-muted">{qtyText(i.acceptedQty)} ok · {qtyText(i.rejectedQty)} rejected</span>}</td>
          <td className="px-3 py-2.5"><LineBadge status={i.status} />{can(P.decide) && decisionsOpen(i.noteStatus, i.status).length > 0 && <Button className="mt-1.5 flex !min-h-0 px-2.5 py-1.5 text-xs touch:!min-h-[40px]" aria-label={`${decideLabel(i.status)}: ${i.itemCode}, ${i.reference}`} onClick={(e) => { e.stopPropagation(); setDeciding(i) }}>{decideLabel(i.status)}</Button>}</td>
          <td className="max-w-72 px-3 py-2.5"><Parts parts={[i.holdReason, i.rejectReason, i.decisionNotes]} /></td>
          <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted">{i.decidedByName || '—'}{i.decidedAt && <><br />{formatDateTime(i.decidedAt)}</>}</td>
        </tr>)}</tbody>
      </table></ScrollX></Card>}
    {list.data && <Pager total={list.data.total} offset={offset} hasMore={list.data.hasMore} busy={list.isFetching} setOffset={setOffset} what="items" />}
    {deciding && <DecideItem key={deciding.id} item={deciding} onClose={() => setDeciding(null)} />}
  </div>
}

function HistoryRegister({ onOpen }: { onOpen: (id: string) => void }) {
  const { toast } = useApp()
  const [show, setShow] = usePersistedState<'changes' | 'all'>('qc-receiving:history', 'all')
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [offset, setOffset] = useState(0)
  const [exporting, setExporting] = useState(false)
  const columnsView = useServerColumns()
  const query: ReceivingHistoryQuery = { q: useDebounced(search, 250) || undefined, changes: show === 'changes' ? 'true' : undefined, from: from || undefined, to: to || undefined, cf: columnsView.cf, sort: columnsView.sortParam }
  const list = useReceivingHistory({ ...query, offset, limit: PAGE })
  useEffect(() => setOffset(0), [columnsView.cf, columnsView.sortParam])
  const change = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); setOffset(0) }
  const chips = [
    ...(from ? [{ key: 'from', label: `From: ${from}`, onRemove: () => change(setFrom)('') }] : []),
    ...(to ? [{ key: 'to', label: `To: ${to}`, onRemove: () => change(setTo)('') }] : []),
    ...columnsView.chips(labelOf(HISTORY_HEAD)),
  ]
  async function exportHistory() {
    setExporting(true)
    try {
      const all = await fetchAllReceivingHistory(query)
      downloadWorkbook(`Receiving history ${new Date().toISOString().slice(0, 10)}`, [{
        name: 'History',
        header: ['When', 'Item', 'Description', 'It was', 'It became', 'Details', 'By', 'Note', 'PO', 'Supplier', 'Factory'],
        rows: all.rows.map((h) => [formatDateTime(h.at), h.itemCode, h.description, RECEIVING_STATUS_NAMES[h.fromStatus], RECEIVING_STATUS_NAMES[h.status], h.text, h.byName, h.reference, h.poNumber, h.supplier, h.factory]),
      }])
      if (all.total > all.rows.length) toast(`The first ${all.rows.length.toLocaleString()} of ${all.total.toLocaleString()} decisions were exported: narrow the dates for the rest.`, 'info')
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not export.', 'error') }
    finally { setExporting(false) }
  }
  return <div className="space-y-3">
    <Segmented value={show} onChange={change(setShow)} label="Show" options={[{ value: 'all', label: 'Every decision' }, { value: 'changes', label: 'Changed decisions' }]} />
    <FilterBar search={{ value: search, onChange: change(setSearch), placeholder: 'Item, note, PO, supplier, reason, name…', label: 'Search the history' }}
      more={<><Field label="Decided from"><Input type="date" value={from} onChange={(e) => change(setFrom)(e.target.value)} /></Field><Field label="Decided to"><Input type="date" value={to} onChange={(e) => change(setTo)(e.target.value)} /></Field></>}
      moreCount={Number(!!from) + Number(!!to)} chips={chips} onReset={() => { setSearch(''); setFrom(''); setTo(''); setOffset(0); columnsView.clear() }} canReset={!!(search || chips.length)}
      actions={<ExportMenu busy={exporting} items={[{ label: 'Export to Excel', onClick: () => void exportHistory(), disabled: !list.data?.total }]} />} />
    {list.isPending ? <Loading /> : list.isError ? <Failed message={list.error.message} retry={() => void list.refetch()} />
      : !list.data.rows.length ? <EmptyState icon={<History className="h-10 w-10" />} title={show === 'changes' ? 'No decision was changed' : 'No decisions yet'} />
      : <Card className="overflow-hidden"><ScrollX label="Receiving history"><table className="w-full min-w-[1000px] text-left text-sm">
        <thead className="bg-slate-50 text-xs font-semibold text-muted dark:bg-slate-800/60"><ServerHeadRow view={columnsView} columns={HISTORY_HEAD} className={TH} load={(column, term) => loadReceivingHistoryValues(query, column, term)} /></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.rows.map((h) => <tr key={h.id} className="align-top cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" tabIndex={0} onClick={() => onOpen(h.noteId)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen(h.noteId)}>
          <td className="whitespace-nowrap px-3 py-2.5">{formatDateTime(h.at)}</td>
          <td dir="auto" className="px-3 py-2.5"><span className="font-semibold">{h.itemCode}</span>{h.description && <span className="block text-xs text-muted">{h.description}</span>}</td>
          <td className="px-3 py-2.5"><LineBadge status={h.fromStatus} /></td>
          <td className="px-3 py-2.5"><LineBadge status={h.status} /></td>
          <td dir="auto" className="max-w-80 px-3 py-2.5">{h.text || '—'}</td>
          <td className="px-3 py-2.5">{h.byName}</td>
          <td className="whitespace-nowrap px-3 py-2.5 font-semibold">{h.reference}</td>
          <td className="whitespace-nowrap px-3 py-2.5 font-mono">{h.poNumber}</td>
          <td dir="auto" className="px-3 py-2.5">{h.supplier || '—'}</td>
        </tr>)}</tbody>
      </table></ScrollX></Card>}
    {list.data && <Pager total={list.data.total} offset={offset} hasMore={list.data.hasMore} busy={list.isFetching} setOffset={setOffset} what="decisions" />}
  </div>
}

function CoilsRegister({ onOpen }: { onOpen: (id: string) => void }) {
  const { toast } = useApp()
  const [mtc, setMtc] = usePersistedState<'missing' | 'matched' | 'all'>('qc-receiving:coils', 'missing')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [exporting, setExporting] = useState(false)
  const columnsView = useServerColumns()
  const query: DeliveredCoilListQuery = { q: useDebounced(search, 250) || undefined, mtc: mtc === 'all' ? undefined : mtc, cf: columnsView.cf, sort: columnsView.sortParam }
  const list = useDeliveredCoils({ ...query, offset, limit: PAGE })
  useEffect(() => setOffset(0), [columnsView.cf, columnsView.sortParam])
  const chips = columnsView.chips(labelOf(COIL_HEAD))
  async function exportCoils() {
    setExporting(true)
    try {
      const all = await fetchAllDeliveredCoils(query)
      downloadWorkbook(`Delivered coils ${mtc === 'missing' ? 'without MTC ' : ''}${new Date().toISOString().slice(0, 10)}`, [{
        name: 'Coils',
        header: ['Coil', 'Weight kg', 'Heat no.', 'MTC', 'Grade', 'Thickness', 'Note', 'PO', 'Supplier', 'Factory', 'Arrived'],
        rows: all.coils.map((c) => [c.coilNumber, c.weight, c.heatNumber, c.hasMtc ? 'Read' : 'To come', c.grade, c.thickness, c.reference, c.poNumber, c.supplier, c.factory, c.deliveredOn]),
      }])
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not export.', 'error') }
    finally { setExporting(false) }
  }
  return <div className="space-y-3">
    <Segmented value={mtc} onChange={(v) => { setMtc(v); setOffset(0) }} label="MTC" options={[
      { value: 'missing', label: `Without MTC${list.data ? ` (${list.data.missing.toLocaleString()})` : ''}` }, { value: 'matched', label: 'MTC read' }, { value: 'all', label: 'All coils' }]} />
    <FilterBar search={{ value: search, onChange: (v) => { setSearch(v); setOffset(0) }, placeholder: 'Coil, heat no., note, PO, supplier…', label: 'Search the delivered coils' }}
      chips={chips} onReset={() => { setSearch(''); setOffset(0); columnsView.clear() }} canReset={!!(search || chips.length)}
      actions={<ExportMenu busy={exporting} items={[{ label: 'Export to Excel', onClick: () => void exportCoils(), disabled: !list.data?.total }]} />} />
    <p className="text-xs text-muted">A coil leaves “Without MTC” by itself once its certificate is read into the MTC register (QA → MTC). Export the list to ask the suppliers for the rest.</p>
    {list.isPending ? <Loading /> : list.isError ? <Failed message={list.error.message} retry={() => void list.refetch()} />
      : !list.data.coils.length ? <EmptyState icon={<Cylinder className="h-10 w-10" />} title={mtc === 'missing' ? 'Every delivered coil has its MTC' : 'No coils'} />
      : <Card className="overflow-hidden"><ScrollX label="Delivered coils"><table className="w-full min-w-[900px] text-left text-sm">
        <thead className="bg-slate-50 text-xs font-semibold text-muted dark:bg-slate-800/60"><ServerHeadRow view={columnsView} columns={COIL_HEAD} className={TH} load={(column, term) => loadDeliveredCoilValues(query, column, term)} /></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.coils.map((c) => <tr key={`${c.noteId}:${c.coilNumber}`} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" tabIndex={0} onClick={() => onOpen(c.noteId)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen(c.noteId)}>
          <td className="whitespace-nowrap px-3 py-2.5 font-mono font-semibold">{c.coilNumber}</td>
          <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{c.weight !== null ? qtyText(c.weight, 'kg') : '—'}</td>
          <td dir="auto" className="px-3 py-2.5">{c.heatNumber || '—'}</td>
          <td className="px-3 py-2.5">{c.hasMtc ? <Badge tone="green">{[c.grade, c.thickness !== null ? `${c.thickness} mm` : ''].filter(Boolean).join(' · ') || 'Read'}</Badge> : <Badge tone="amber">To come</Badge>}</td>
          <td className="whitespace-nowrap px-3 py-2.5 font-semibold">{c.reference}</td>
          <td className="whitespace-nowrap px-3 py-2.5 font-mono">{c.poNumber}</td>
          <td dir="auto" className="px-3 py-2.5">{c.supplier || '—'}</td>
          <td dir="auto" className="px-3 py-2.5">{c.factory}</td>
          <td className="whitespace-nowrap px-3 py-2.5">{dayText(c.deliveredOn)}</td>
        </tr>)}</tbody>
      </table></ScrollX></Card>}
    {list.data && <Pager total={list.data.total} offset={offset} hasMore={list.data.hasMore} busy={list.isFetching} setOffset={setOffset} what="coils" />}
  </div>
}

export function ReceivingPage() {
  const { can } = useAuth()
  const navigate = useNavigate()
  // Below QA's /qa/receiving: "items", "notes/<id>"…
  const [sub, subId] = (useParams()['*'] ?? '').split('/')
  const section: Section = SECTIONS.includes(sub as Section) && (sub !== 'setup' || can(P.setup)) ? (sub as Section) : 'notes'
  const openedId = section === 'notes' && subId ? subId : null
  const [editing, setEditing] = useState<DeliveryNote | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const noteId = openedId ?? viewing
  const go = (s: Section) => navigate(s === 'notes' ? RECEIVING_PATH : `${RECEIVING_PATH}/${s}`)
  const open = (id: string) => { if (section === 'notes') navigate(receivingNotePath(id)); else setViewing(id) }
  const shut = () => { if (openedId) navigate(RECEIVING_PATH, { replace: true }); setViewing(null) }

  const options = [
    { value: 'notes' as const, label: 'Delivery notes', icon: <PackageCheck className="h-4 w-4" /> },
    { value: 'items' as const, label: 'Items', icon: <ClipboardList className="h-4 w-4" /> },
    { value: 'history' as const, label: 'History', icon: <History className="h-4 w-4" /> },
    { value: 'coils' as const, label: 'Coils & MTC', icon: <Cylinder className="h-4 w-4" /> },
    { value: 'purchase-orders' as const, label: 'Purchase orders', icon: <ShoppingCart className="h-4 w-4" /> },
    ...(can(P.setup) ? [{ value: 'setup' as const, label: 'Setup', icon: <Settings2 className="h-4 w-4" /> }] : []),
  ]
  return <div className="space-y-3">
    <Segmented value={section} onChange={go} label="Receiving" options={options} />
    {section === 'notes' ? <NotesList onOpen={open} />
      : section === 'items' ? <ItemsRegister onOpen={open} />
      : section === 'history' ? <HistoryRegister onOpen={open} />
      : section === 'coils' ? <CoilsRegister onOpen={open} />
      : section === 'purchase-orders' ? <PurchaseOrders />
      : <ReceivingSetup />}
    {noteId && !editing && <DeliveryNoteView key={noteId} id={noteId} onClose={shut} onEdit={setEditing} />}
    {editing && <DeliveryNoteDialog key={`${editing.id}:${editing.version}`} note={editing} onClose={() => setEditing(null)} onSaved={() => setEditing(null)} />}
  </div>
}
