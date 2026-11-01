// ============================================================================
// §28 — Suppliers (a part of QA): every supplier the factory evaluates, where
// it stands in the three steps — pre-assessment, audit, periodic rating —
// counted by status at the top (each card filters the list), searched,
// filtered by status and grade, exported to Excel; each supplier opened to its
// file. The periodic ratings' workbook is imported here too.
// ============================================================================

import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Building2, FileUp, Loader2, Plus } from 'lucide-react'
import {
  RATING_IMPORT_CHUNK, SUPPLIER_GRADES, SUPPLIER_PERMISSIONS, SUPPLIER_STATUSES, SUPPLIER_STATUS_LABELS, parseRatingSheet,
  type RatingImportResult, type RatingImportRow, type Supplier, type SupplierListQuery, type SupplierStatus,
} from '@qc/shared/suppliers'
import { calendarDay } from '@qc/shared/rules'
import { Button, Card, EmptyState, Modal } from '@/components/ui'
import { ExportMenu, FilterBar, FilterSelect } from '@/components/ui/PageShell'
import { ScrollX } from '@/components/ui/ScrollX'
import { GradeBadge, pct, STATUS_TONE, SupplierStatusBadge } from '@/components/suppliers/common'
import { SupplierDialog } from '@/components/suppliers/SupplierDialog'
import { SupplierView } from '@/components/suppliers/SupplierView'
import { downloadWorkbook } from '@/lib/xlsxWrite'
import { readWorkbook, WorkbookReadError } from '@/lib/xlsx'
import { cn } from '@/lib/utils'
import { fetchAllSuppliers, importRatings, useInvalidateSuppliers, useSuppliers } from '@/services/suppliers'
import { useDebounced } from '@/services/queries'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'

const PAGE = 50

const COLUMNS: { label: string; value: (s: Supplier) => string | number | null }[] = [
  { label: 'Supplier', value: (s) => s.name },
  { label: 'Supplies', value: (s) => s.supplies },
  { label: 'Status', value: (s) => SUPPLIER_STATUS_LABELS[s.status] },
  { label: 'Pre-assessment', value: (s) => s.pre?.status ?? '' },
  { label: 'Pre-assessment score %', value: (s) => (s.pre?.score === null || s.pre?.score === undefined ? null : Math.round(s.pre.score * 1000) / 10) },
  { label: 'Pre-assessment grade', value: (s) => s.pre?.grade ?? '' },
  { label: 'Audit', value: (s) => s.audit?.status ?? '' },
  { label: 'Audit score %', value: (s) => (s.audit?.score === null || s.audit?.score === undefined ? null : Math.round(s.audit.score * 1000) / 10) },
  { label: 'Audit grade', value: (s) => s.audit?.grade ?? '' },
  { label: 'Rating period', value: (s) => s.rating?.period ?? '' },
  { label: 'Rating score', value: (s) => s.rating?.score ?? null },
  { label: 'Rating grade', value: (s) => s.rating?.grade ?? '' },
  { label: 'Field of business', value: (s) => s.info.fieldOfBusiness ?? '' },
  { label: 'City', value: (s) => s.info.city ?? '' },
  { label: 'Country', value: (s) => s.info.country ?? '' },
  { label: 'Contact', value: (s) => s.info.contactName ?? '' },
  { label: 'Phone', value: (s) => s.info.contactPhone ?? '' },
  { label: 'E-mail', value: (s) => s.info.contactEmail ?? '' },
  { label: 'Notes', value: (s) => s.notes },
]

const CARDS: { status: SupplierStatus; hint: string }[] = [
  { status: 'pre-assessment', hint: 'Questionnaire out or to evaluate' },
  { status: 'awaiting-audit', hint: 'Passed: to audit on site' },
  { status: 'approved', hint: 'Audit passed' },
  { status: 'rejected', hint: 'Graded C' },
  { status: 'not-assessed', hint: 'Nothing sent yet' },
]

/** The periodic ratings' workbook: read here, checked in a preview, sent in chunks. */
function ImportRatings({ today, onClose }: { today: string; onClose: () => void }) {
  const { toast } = useApp()
  const { profile } = useAuth()
  const invalidate = useInvalidateSuppliers()
  const [period, setPeriod] = useState(today.slice(0, 4))
  const [ratedOn, setRatedOn] = useState(today)
  const [ratedBy, setRatedBy] = useState(profile?.name ?? '')
  const [sheetRows, setSheetRows] = useState<string[][] | null>(null)
  const [fileName, setFileName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const parsed = sheetRows ? parseRatingSheet(sheetRows, { period: period.trim() || today.slice(0, 4), ratedOn, ratedBy: ratedBy.trim() }) : null
  async function read(file: File | undefined) {
    if (!file) return
    setError('')
    try {
      const book = readWorkbook(new Uint8Array(await file.arrayBuffer()))
      // The first sheet with a supplier column and a criterion.
      const sheet = book.sheets.find((s) => parseRatingSheet(s.rows, { period: 'x', ratedOn: today, ratedBy: '' }).rows.length) ?? book.sheets[0]
      setSheetRows(sheet?.rows ?? [])
      setFileName(`${file.name}${sheet ? ` — ${sheet.name}` : ''}`)
    } catch (e) { setError(e instanceof WorkbookReadError ? e.message : 'That file could not be read as an Excel workbook (.xlsx).') }
  }
  async function send(rows: RatingImportRow[]) {
    setBusy(true)
    const total: RatingImportResult = { created: 0, updated: 0, newSuppliers: 0 }
    try {
      for (let i = 0; i < rows.length; i += RATING_IMPORT_CHUNK) {
        const r = await importRatings(rows.slice(i, i + RATING_IMPORT_CHUNK))
        total.created += r.created; total.updated += r.updated; total.newSuppliers += r.newSuppliers
      }
      toast(`${total.created} ratings added, ${total.updated} corrected${total.newSuppliers ? `, ${total.newSuppliers} new suppliers` : ''}.`, 'success')
      await invalidate()
      onClose()
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not import.', 'error') }
    finally { setBusy(false) }
  }
  const scaleWords = { 1: 'percentages (fractions of 1)', 5: 'marks out of 5', 10: 'marks out of 10', 100: 'marks out of 100' } as const
  return <Modal open size="lg" title="Import the periodic ratings" icon={<FileUp className="h-5 w-5" />} onClose={onClose} footer={<>
    <Button variant="ghost" onClick={onClose}>Cancel</Button>
    <Button variant="primary" disabled={!parsed?.rows.length || busy || !ratedOn} onClick={() => parsed && void send(parsed.rows)}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Import {parsed?.rows.length ?? 0} ratings</Button>
  </>}>
    <div className="space-y-3 text-sm">
      <p className="text-muted">The sheet needs a header row naming the supplier (Supplier / المورد) and the criteria it rates: Quality / الجودة, Price / السعر, Delivery / التسليم, Terms / الشروط. Each mark becomes 0–100; the score is their average. A supplier not on the list is added; one already rated for the period has that rating corrected.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block"><span className="label">Period (when the sheet has none)</span><input className="input" maxLength={40} value={period} onChange={(e) => setPeriod(e.target.value)} /></label>
        <label className="block"><span className="label">Rated on</span><input type="date" className="input" value={ratedOn} max={today} onChange={(e) => setRatedOn(e.target.value)} /></label>
        <label className="block"><span className="label">Rated by</span><input dir="auto" className="input" value={ratedBy} onChange={(e) => setRatedBy(e.target.value)} /></label>
      </div>
      <label className="block"><span className="label">The workbook (.xlsx)</span><input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="block text-sm" onChange={(e) => void read(e.target.files?.[0])} /></label>
      {error && <p role="alert" className="text-danger-600 dark:text-danger-400">{error}</p>}
      {parsed && (parsed.rows.length === 0 ? <p className="text-warning-800 dark:text-warning-300">No ratings found in {fileName}: check its header row.</p> : <>
        <p>{fileName}: <b>{parsed.rows.length}</b> suppliers, read as {scaleWords[parsed.scale]}.</p>
        <div className="max-h-64 overflow-auto rounded-xl ring-1 ring-slate-200 dark:ring-slate-800"><table className="w-full text-xs">
          <thead className="sticky top-0 bg-slate-50 text-muted dark:bg-slate-800"><tr>{['Supplier', 'Period', 'Quality', 'Price', 'Delivery', 'Terms'].map((h) => <th key={h} scope="col" className="px-2 py-1 text-start">{h}</th>)}</tr></thead>
          <tbody>{parsed.rows.slice(0, 200).map((r, i) => <tr key={i} className="border-t border-slate-100 dark:border-slate-800"><td dir="auto" className="px-2 py-1">{r.supplier}</td><td className="px-2">{r.period}</td>
            {[r.quality, r.price, r.delivery, r.terms].map((v, j) => <td key={j} className="px-2 tabular-nums">{v ?? '—'}</td>)}</tr>)}</tbody>
        </table></div>
      </>)}
    </div>
  </Modal>
}

export function SuppliersPage() {
  const { can, factoryTimeZone } = useAuth()
  const { toast } = useApp()
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [grade, setGrade] = useState('')
  const [offset, setOffset] = useState(0)
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [opened, setOpened] = useState<string | null>(params.get('supplier'))
  const today = calendarDay(new Date(), factoryTimeZone)
  // A link from the bell names a supplier: open it, then let the address go.
  useEffect(() => {
    const id = params.get('supplier')
    if (id) { setOpened(id); setParams((p) => { p.delete('supplier'); return p }, { replace: true }) }
  }, [params, setParams])
  const query: SupplierListQuery = { q: useDebounced(search, 250) || undefined, status: (status || undefined) as SupplierStatus | undefined, grade: (grade || undefined) as 'A' | undefined }
  const list = useSuppliers({ ...query, offset, limit: PAGE })
  const change = (setter: (v: string) => void) => (v: string) => { setter(v); setOffset(0) }
  const counts = list.data?.counts
  const chips = [
    ...(status ? [{ key: 'status', label: SUPPLIER_STATUS_LABELS[status as SupplierStatus], onRemove: () => change(setStatus)('') }] : []),
    ...(grade ? [{ key: 'grade', label: `Grade ${grade}`, onRemove: () => change(setGrade)('') }] : []),
  ]

  async function exportList() {
    setExporting(true)
    try {
      const all = await fetchAllSuppliers(query)
      downloadWorkbook(`Suppliers ${today}`, [{ name: 'Suppliers', header: COLUMNS.map((c) => c.label), rows: all.suppliers.map((s) => COLUMNS.map((c) => c.value(s))) }])
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not export.', 'error') }
    finally { setExporting(false) }
  }

  const ring: Record<string, string> = { red: 'ring-danger-300 dark:ring-danger-500/50', amber: 'ring-warning-300 dark:ring-warning-500/50', green: 'ring-success-300 dark:ring-success-500/50', blue: 'ring-blue-300 dark:ring-blue-500/50', neutral: 'ring-slate-300 dark:ring-slate-600', violet: 'ring-violet-300' }
  const th = 'whitespace-nowrap px-3 py-2.5'
  const td = 'px-3 py-2.5'
  return <div className="space-y-3">
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {CARDS.map((c) => <button key={c.status} type="button" aria-pressed={status === c.status} onClick={() => change(setStatus)(status === c.status ? '' : c.status)}
        className={cn('min-w-0 rounded-2xl bg-white p-3 text-start ring-1 ring-slate-200 transition hover:ring-2 dark:bg-slate-900 dark:ring-slate-800', status === c.status && cn('ring-2', ring[STATUS_TONE[c.status]]))}>
        <span className="block truncate text-[11px] font-semibold uppercase tracking-wide text-muted sm:text-xs">{SUPPLIER_STATUS_LABELS[c.status]}</span>
        <span className="mt-1 block text-2xl font-bold tabular-nums">{(counts?.[c.status] ?? 0).toLocaleString()}</span>
        <span className="hidden truncate text-xs text-muted sm:block">{c.hint}</span>
      </button>)}
      <div className="rounded-2xl bg-white p-3 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
        <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted sm:text-xs">Suppliers</span>
        <span className="mt-1 block text-2xl font-bold tabular-nums">{(counts?.total ?? 0).toLocaleString()}</span>
        <span className="block truncate text-xs text-muted">{counts?.audit ?? 0} audits in progress</span>
      </div>
    </div>
    <FilterBar search={{ value: search, onChange: change(setSearch), placeholder: 'Supplier, what it supplies, contact…', label: 'Search the suppliers' }}
      filters={<>
        <FilterSelect label="Status" value={status} onChange={change(setStatus)}><option value="">All statuses</option>{SUPPLIER_STATUSES.map((s) => <option key={s} value={s}>{SUPPLIER_STATUS_LABELS[s]}</option>)}</FilterSelect>
        <FilterSelect label="Grade" value={grade} onChange={change(setGrade)}><option value="">All grades</option>{SUPPLIER_GRADES.map((g) => <option key={g} value={g}>Grade {g}</option>)}</FilterSelect>
      </>}
      chips={chips} onReset={() => { setSearch(''); setStatus(''); setGrade(''); setOffset(0) }} canReset={!!(search || chips.length)}
      actions={<>
        <ExportMenu busy={exporting} items={[{ label: 'Export to Excel', onClick: () => void exportList(), disabled: !list.data?.total }]} />
        {can(SUPPLIER_PERMISSIONS.setup) && <Button onClick={() => setImporting(true)}><FileUp className="h-4 w-4" />Import ratings</Button>}
        {can(SUPPLIER_PERMISSIONS.record) && <Button variant="primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add supplier</Button>}
      </>} />
    {list.isPending ? <p className="flex items-center justify-center gap-2 py-14 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>
      : list.isError ? <p role="alert" className="py-10 text-center text-sm text-danger-600">{list.error.message} <button type="button" className="underline" onClick={() => void list.refetch()}>Retry</button></p>
      : !list.data.suppliers.length ? <EmptyState icon={<Building2 className="h-10 w-10" />} title="No suppliers found" hint={!chips.length && !search ? 'Add a supplier and send it the pre-assessment questionnaire.' : undefined} />
      : <Card className="overflow-hidden"><ScrollX label="Suppliers">
        <table className="w-full min-w-[960px] text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold text-muted dark:bg-slate-800/60"><tr>
            {['Supplier', 'Contact', 'Status', 'Pre-assessment', 'Audit', 'Periodic rating'].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.suppliers.map((s) => <tr key={s.id} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" onClick={() => setOpened(s.id)}>
            <td className={td}><button type="button" dir="auto" className="text-start font-semibold hover:underline focus-visible:underline" onClick={(e) => { e.stopPropagation(); setOpened(s.id) }}>{s.name}</button>
              {s.supplies && <span dir="auto" className="block text-xs text-muted">{s.supplies}</span>}</td>
            <td className={cn(td, 'max-w-56')}><span dir="auto" className="block truncate">{s.info.contactName || '—'}</span><span dir="ltr" className="block truncate text-xs text-muted">{s.info.contactPhone || s.info.contactEmail || ''}</span></td>
            <td className={td}><SupplierStatusBadge status={s.status} /></td>
            <td className={cn(td, 'whitespace-nowrap')}>{s.pre?.status === 'completed' ? <><GradeBadge grade={s.pre.grade} words={false} /> <span className="tabular-nums text-muted">{pct(s.pre.score)}</span></> : s.pre ? <span className="text-muted">{s.pre.status === 'open' ? 'With the supplier' : 'To evaluate'}</span> : '—'}</td>
            <td className={cn(td, 'whitespace-nowrap')}>{s.audit?.status === 'completed' ? <><GradeBadge grade={s.audit.grade} words={false} /> <span className="tabular-nums text-muted">{pct(s.audit.score)}</span></> : s.audit ? <span className="text-muted">In progress</span> : '—'}</td>
            <td className={cn(td, 'whitespace-nowrap')}>{s.rating ? <><GradeBadge grade={s.rating.grade} words={false} /> <span className="tabular-nums text-muted">{s.rating.score} · {s.rating.period}</span></> : '—'}</td>
          </tr>)}</tbody>
        </table>
      </ScrollX></Card>}
    {list.data && <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted"><span>{list.data.total.toLocaleString()} suppliers</span><div className="flex gap-2"><Button disabled={!offset || list.isFetching} onClick={() => setOffset((x) => Math.max(0, x - PAGE))}>Previous</Button><Button disabled={!list.data.hasMore || list.isFetching} onClick={() => setOffset((x) => x + PAGE)}>Next</Button></div></div>}
    {adding && <SupplierDialog onClose={() => setAdding(false)} onSaved={(s) => { setAdding(false); setOpened(s.id) }} />}
    {importing && <ImportRatings today={today} onClose={() => setImporting(false)} />}
    {opened && !adding && <SupplierView id={opened} today={today} onClose={() => setOpened(null)} />}
  </div>
}

