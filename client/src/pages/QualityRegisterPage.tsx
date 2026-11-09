import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ClipboardList, Loader2, Plus } from 'lucide-react'
import { COMPLAINT_ISSUES, NCR_SOURCES, NCR_TYPES, NCR_TYPE_LABELS, QUALITY_FORMS, QUALITY_STATUSES, QUALITY_STATUS_LABELS, type NcrType, type QualityKind, type QualityRecord, type QualityStatus } from '@qc/shared/qualityRecords'
import { Badge, Button, Card, EmptyState, Field, Input } from '@/components/ui'
import { FilterBar, FilterSelect } from '@/components/ui/PageShell'
import { ScrollX } from '@/components/ui/ScrollX'
import { useServerColumns } from '@/components/ui/ColumnFilter'
import { QualityRecordDialog } from '@/components/qualityRecords/QualityRecordDialog'
import { QualityRecordView } from '@/components/qualityRecords/QualityRecordView'
import { loadQualityValues, useQualityRecords } from '@/services/qualityRecords'
import { useDebounced } from '@/services/queries'
import { useAuth } from '@/store/AuthContext'

/** The register's columns: the key the server filters and sorts by, and the header. The date sorts as a date. */
export function registerColumns(kind: QualityKind): { key: string; label: string; numeric?: boolean }[] {
  const ncr = kind === 'ncr'
  return [
    { key: 'reference', label: 'Report no.' },
    { key: 'status', label: 'Status' },
    { key: 'date', label: 'Date', numeric: true },
    { key: 'order', label: 'Order no.' },
    ncr ? { key: 'type', label: 'Type / source' } : { key: 'product', label: 'Product' },
    { key: 'description', label: 'Description' },
    ncr ? { key: 'assignedTo', label: 'Assigned to' } : { key: 'issues', label: 'Product issue' },
    ncr ? { key: 'effectiveness', label: 'Effectiveness' } : { key: 'quantity', label: 'Quantity' },
  ]
}

export function QualityRegisterPage({ kind }: { kind: QualityKind }) {
  const { can } = useAuth()
  const config = QUALITY_FORMS[kind]
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [offset, setOffset] = useState(0)
  const [editing, setEditing] = useState<QualityRecord | 'new' | null>(null)
  const [status, setStatus] = useState<QualityStatus | ''>('')
  const [type, setType] = useState<NcrType | ''>('')
  const [openedId, setOpenedId] = useState<string | null>(null)
  // A record named in the address (?open=…) opens: the link from a complaint to its NCR and back.
  const [params, setParams] = useSearchParams()
  const wanted = params.get('open')
  useEffect(() => {
    if (!wanted) return
    setOpenedId(wanted)
    setParams((p) => { p.delete('open'); return p }, { replace: true })
  }, [wanted, setParams])
  const columns = useMemo(() => registerColumns(kind), [kind])
  const columnsView = useServerColumns()
  const settledSearch = useDebounced(search, 250)
  // The register's filters, Excel's column filters and sort with them: the list and each column's values read the same.
  const filters = useMemo(() => ({ q: settledSearch || undefined, category: category || undefined, status: status || undefined, type: kind === 'ncr' ? type || undefined : undefined, from: from || undefined, to: to || undefined, cf: columnsView.cf, sort: columnsView.sortParam }), [settledSearch, category, status, type, kind, from, to, columnsView.cf, columnsView.sortParam])
  // A new column filter or sort starts again from the first page.
  useEffect(() => setOffset(0), [columnsView.cf, columnsView.sortParam])
  const list = useQualityRecords(kind, { ...filters, offset, limit: 50 })
  const change = (setter: (v: string) => void) => (v: string) => { setter(v); setOffset(0) }
  const reset = () => { setSearch(''); setCategory(''); setStatus(''); setType(''); setFrom(''); setTo(''); setOffset(0); columnsView.clear() }
  const chips = [
    ...(status ? [{ key: 'status', label: QUALITY_STATUS_LABELS[status], onRemove: () => change((v) => setStatus(v as QualityStatus | ''))('') }] : []),
    ...(type ? [{ key: 'type', label: NCR_TYPE_LABELS[type], onRemove: () => change((v) => setType(v as NcrType | ''))('') }] : []),
    ...(category ? [{ key: 'category', label: category, onRemove: () => change(setCategory)('') }] : []),
    ...(from ? [{ key: 'from', label: `From: ${from}`, onRemove: () => change(setFrom)('') }] : []),
    ...(to ? [{ key: 'to', label: `To: ${to}`, onRemove: () => change(setTo)('') }] : []),
    ...columnsView.chips((key) => columns.find((c) => c.key === key)?.label ?? key),
  ]
  return <div className="space-y-3">
    <FilterBar search={{ value: search, onChange: change(setSearch), placeholder: 'Report, order, description…', label: `Search ${config.title}` }} filters={<><FilterSelect label="Status" value={status} onChange={change((v) => setStatus(v as QualityStatus | ''))}><option value="">Open and closed</option>{QUALITY_STATUSES.map((v) => <option key={v} value={v}>{QUALITY_STATUS_LABELS[v]}</option>)}</FilterSelect>{kind === 'ncr' && <FilterSelect label="NCR type" value={type} onChange={change((v) => setType(v as NcrType | ''))}><option value="">Internal and external</option>{NCR_TYPES.map((v) => <option key={v} value={v}>{NCR_TYPE_LABELS[v]}</option>)}</FilterSelect>}<FilterSelect label={kind === 'ncr' ? 'Source' : 'Product issue'} value={category} onChange={change(setCategory)}><option value="">{kind === 'ncr' ? 'All sources' : 'All product issues'}</option>{(kind === 'ncr' ? NCR_SOURCES : COMPLAINT_ISSUES).map((c) => <option key={c}>{c}</option>)}</FilterSelect></>} more={<><Field label="From date"><Input type="date" value={from} onChange={(e) => change(setFrom)(e.target.value)} /></Field><Field label="To date"><Input type="date" value={to} onChange={(e) => change(setTo)(e.target.value)} /></Field></>} moreCount={Number(!!from) + Number(!!to)} chips={chips} onReset={reset} canReset={!!(search || chips.length)} actions={can(config.record) ? <Button variant="primary" onClick={() => setEditing('new')}><Plus className="h-4 w-4" />New {config.singular}</Button> : undefined} />
    {list.isPending ? <p className="flex items-center justify-center gap-2 py-14 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p> : list.isError ? <p role="alert" className="py-10 text-center text-sm text-danger-600">{list.error.message} <button type="button" className="underline" onClick={() => void list.refetch()}>Retry</button></p> : !list.data.records.length ? <EmptyState icon={<ClipboardList className="h-10 w-10" />} title="No records found" /> : <Card className="overflow-hidden"><ScrollX label={config.title}><table className="w-full min-w-[950px] text-left text-sm">
      <thead className="bg-slate-50 text-xs text-muted dark:bg-slate-800"><tr>{columns.map((c) => <th key={c.key} scope="col" className="whitespace-nowrap px-3 py-3"><span className="inline-flex items-center gap-1">{c.label}{columnsView.menu(c.key, c.label, (term) => loadQualityValues(kind, filters, c.key, term), { numeric: c.numeric })}</span></th>)}</tr></thead>
      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.records.map((r) => <tr key={r.id} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" tabIndex={0} onClick={() => setOpenedId(r.id)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && setOpenedId(r.id)}><td className="whitespace-nowrap px-3 py-3 font-medium">{r.reference}</td><td className="px-3 py-3"><Badge tone={r.status === 'closed' ? 'neutral' : 'amber'}>{QUALITY_STATUS_LABELS[r.status]}</Badge></td><td className="whitespace-nowrap px-3 py-3">{r.date}</td><td className="px-3 py-3">{r.data.orderNumber || '—'}</td><td className="px-3 py-3">{r.data.kind === 'ncr' ? <><span className="block text-xs font-semibold">{NCR_TYPE_LABELS[r.data.ncrType ?? 'internal']}</span>{r.data.sources.join(', ')}</> : r.data.productName}</td><td className="max-w-72 px-3 py-3"><span dir="auto" className="line-clamp-3 break-words">{r.data.description}</span></td><td dir="auto" className="px-3 py-3">{r.data.kind === 'ncr' ? r.data.assignedTo || '—' : r.data.issues.join(', ')}</td><td className="px-3 py-3">{r.data.kind === 'ncr' ? r.data.effectiveness : r.data.quantity || '—'}</td></tr>)}</tbody>
    </table></ScrollX></Card>}
    {list.data && <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted"><span>{list.data.total.toLocaleString()} records</span><div className="flex gap-2"><Button disabled={!offset || list.isFetching} onClick={() => setOffset((v) => Math.max(0, v - 50))}>Previous</Button><Button disabled={!list.data.hasMore || list.isFetching} onClick={() => setOffset((v) => v + 50)}>Next</Button></div></div>}
    {editing && <QualityRecordDialog key={editing === 'new' ? 'new' : `${editing.id}:${editing.version}`} kind={kind} record={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={(r) => { setEditing(null); setOpenedId(r.id); setOffset(0) }} />}
    {openedId && !editing && <QualityRecordView kind={kind} id={openedId} onClose={() => setOpenedId(null)} onEdit={setEditing} />}
  </div>
}
