// ============================================================================
// §28 — Periodic rating (a part of QA, a tab of its own): every supplier rated
// on quality, price, delivery and terms, period by period. It stands apart
// from the pre-assessment and the audit (the Suppliers tab): its own list,
// searched by supplier, filtered by period and grade, exported to Excel; a
// rating added for any supplier or corrected; the purchasing manager's
// workbook imported here.
// ============================================================================

import { useEffect, useState } from 'react'
import { FileUp, Loader2, Pencil, Plus, Star, Trash2 } from 'lucide-react'
import { RATING_CRITERIA, SUPPLIER_GRADES, SUPPLIER_PERMISSIONS, type SupplierRatingRow } from '@qc/shared/suppliers'
import { calendarDay } from '@qc/shared/rules'
import { Button, Card, EmptyState, Modal } from '@/components/ui'
import { ExportMenu, FilterBar, FilterSelect } from '@/components/ui/PageShell'
import { ScrollX } from '@/components/ui/ScrollX'
import { useServerColumns, type ServerColumn } from '@/components/ui/ColumnFilter'
import { SearchSelect } from '@/components/dashboard/filters'
import { GradeBadge, supDay } from '@/components/suppliers/common'
import { ImportRatings } from '@/components/suppliers/ImportRatings'
import { RatingDialog } from '@/components/suppliers/RatingDialog'
import { downloadWorkbook } from '@/lib/xlsxWrite'
import { cn } from '@/lib/utils'
import { fetchAllRatings, loadRatingValues, useDeleteRating, useRatings, useSuppliers, type RatingListQuery } from '@/services/suppliers'
import { useDebounced } from '@/services/queries'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'

const PAGE = 50

const COLUMNS: { label: string; value: (r: SupplierRatingRow) => string | number | null }[] = [
  { label: 'Supplier', value: (r) => r.supplierName },
  { label: 'Supplies', value: (r) => r.supplies },
  { label: 'Period', value: (r) => r.period },
  { label: 'Rated on', value: (r) => r.ratedOn },
  ...RATING_CRITERIA.map((c) => ({ label: `${c.en} / ${c.ar}`, value: (r: SupplierRatingRow) => r[c.key] })),
  { label: 'Score', value: (r) => r.score },
  { label: 'Grade', value: (r) => r.grade },
  { label: 'Rated by', value: (r) => r.ratedBy },
  { label: 'Notes', value: (r) => r.notes },
]

/** A new rating starts by choosing whom it rates. */
function PickSupplier({ onPick, onClose }: { onPick: (s: { id: string; name: string }) => void; onClose: () => void }) {
  const [term, setTerm] = useState('')
  const list = useSuppliers({ q: useDebounced(term, 250) || undefined, limit: 50 })
  return <Modal open size="sm" title="Rate a supplier" icon={<Star className="h-5 w-5" />} onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
    <span className="label">Supplier</span>
    <SearchSelect ariaLabel="Supplier" value={null} options={(list.data?.suppliers ?? []).map((s) => ({ value: s.id, label: s.name, sub: s.supplies }))} search={term} onSearch={setTerm}
      onPick={(o) => o && onPick({ id: o.value, name: o.label })} placeholder="Select the supplier" clearLabel="Clear" loading={list.isFetching} />
    <p className="mt-2 text-xs text-muted">Not listed? Add it on the Suppliers tab, or import the ratings’ workbook (its new suppliers are added).</p>
  </Modal>
}

/** The table's columns, each with Excel's sort and filter on its header (the keys the server reads); the last, the actions, has none. */
const HEAD: ServerColumn[] = [
  { key: 'supplier', label: 'Supplier' }, { key: 'period', label: 'Period' }, { key: 'ratedOn', label: 'Rated on', numeric: true, formatValue: supDay },
  ...RATING_CRITERIA.map((c) => ({ key: c.key, label: c.en, numeric: true })),
  { key: 'score', label: 'Score', numeric: true }, { key: 'grade', label: 'Grade' }, { key: 'ratedBy', label: 'Rated by' },
]

export function PeriodicRatingPage() {
  const { can, factoryTimeZone } = useAuth()
  const { toast } = useApp()
  const today = calendarDay(new Date(), factoryTimeZone)
  const [search, setSearch] = useState('')
  const [period, setPeriod] = useState('')
  const [grade, setGrade] = useState('')
  const [offset, setOffset] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [picking, setPicking] = useState(false)
  const [editing, setEditing] = useState<{ supplierId: string; supplierName: string; rating?: SupplierRatingRow } | null>(null)
  const [deleting, setDeleting] = useState<SupplierRatingRow | null>(null)
  const remove = useDeleteRating()
  const columnsView = useServerColumns()
  const query: RatingListQuery = { q: useDebounced(search, 250) || undefined, period: period || undefined, grade: (grade || undefined) as 'A' | undefined, cf: columnsView.cf, sort: columnsView.sortParam }
  const list = useRatings({ ...query, offset, limit: PAGE })
  useEffect(() => setOffset(0), [columnsView.cf, columnsView.sortParam])
  const change = (setter: (v: string) => void) => (v: string) => { setter(v); setOffset(0) }
  const canRecord = can(SUPPLIER_PERMISSIONS.record)
  const canSetup = can(SUPPLIER_PERMISSIONS.setup)
  const chips = [
    ...(period ? [{ key: 'period', label: `Period ${period}`, onRemove: () => change(setPeriod)('') }] : []),
    ...(grade ? [{ key: 'grade', label: `Grade ${grade}`, onRemove: () => change(setGrade)('') }] : []),
    ...columnsView.chips((key) => HEAD.find((c) => c.key === key)?.label ?? key),
  ]

  async function exportList() {
    setExporting(true)
    try {
      const all = await fetchAllRatings(query)
      downloadWorkbook(`Supplier periodic rating ${period || today}`, [{ name: 'Periodic rating', header: COLUMNS.map((c) => c.label), rows: all.ratings.map((r) => COLUMNS.map((c) => c.value(r))) }])
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not export.', 'error') }
    finally { setExporting(false) }
  }

  const th = 'whitespace-nowrap px-3 py-2.5'
  const td = 'px-3 py-2.5'
  return <div className="space-y-3">
    <FilterBar search={{ value: search, onChange: change(setSearch), placeholder: 'Supplier, rated by, notes…', label: 'Search the periodic ratings' }}
      filters={<>
        <FilterSelect label="Period" value={period} onChange={change(setPeriod)}><option value="">All periods</option>{(list.data?.periods ?? []).map((p) => <option key={p} value={p}>{p}</option>)}</FilterSelect>
        <FilterSelect label="Grade" value={grade} onChange={change(setGrade)}><option value="">All grades</option>{SUPPLIER_GRADES.map((g) => <option key={g} value={g}>Grade {g}</option>)}</FilterSelect>
      </>}
      chips={chips} onReset={() => { setSearch(''); setPeriod(''); setGrade(''); setOffset(0); columnsView.clear() }} canReset={!!(search || chips.length)}
      actions={<>
        <ExportMenu busy={exporting} items={[{ label: 'Export to Excel', onClick: () => void exportList(), disabled: !list.data?.total }]} />
        {canSetup && <Button onClick={() => setImporting(true)}><FileUp className="h-4 w-4" />Import ratings</Button>}
        {canRecord && <Button variant="primary" onClick={() => setPicking(true)}><Plus className="h-4 w-4" />Rate a supplier</Button>}
      </>} />
    {list.isPending ? <p className="flex items-center justify-center gap-2 py-14 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>
      : list.isError ? <p role="alert" className="py-10 text-center text-sm text-danger-600">{list.error.message} <button type="button" className="underline" onClick={() => void list.refetch()}>Retry</button></p>
      : !list.data.ratings.length ? <EmptyState icon={<Star className="h-10 w-10" />} title="No ratings found" hint={!chips.length && !search ? 'Rate a supplier on quality, price, delivery and terms, or import the ratings’ workbook.' : undefined} />
      : <Card className="overflow-hidden"><ScrollX label="Periodic ratings">
        <table className="w-full min-w-[980px] text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold text-muted dark:bg-slate-800/60"><tr>
            {HEAD.map((c) => <th key={c.key} scope="col" className={th}><span className="inline-flex items-center gap-1">{c.label}
              {columnsView.menu(c.key, c.label, (term) => loadRatingValues(query, c.key, term), { numeric: c.numeric, formatValue: c.formatValue })}</span></th>)}
            <th scope="col" className={th}><span className="sr-only">Actions</span></th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.ratings.map((r) => <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
            <td className={td}><span dir="auto" className="font-semibold">{r.supplierName}</span>{r.supplies && <span dir="auto" className="block text-xs text-muted">{r.supplies}</span>}</td>
            <td className={cn(td, 'whitespace-nowrap font-semibold')}>{r.period}</td>
            <td className={cn(td, 'whitespace-nowrap tabular-nums')}>{supDay(r.ratedOn)}</td>
            {RATING_CRITERIA.map((c) => <td key={c.key} className={cn(td, 'tabular-nums')}>{r[c.key] ?? '—'}</td>)}
            <td className={cn(td, 'font-semibold tabular-nums')}>{r.score}</td>
            <td className={td}><GradeBadge grade={r.grade} words={false} /></td>
            <td dir="auto" className={td}>{r.ratedBy}{r.source === 'import' && <span className="ms-1 text-xs text-muted">(imported)</span>}</td>
            <td className={cn(td, 'whitespace-nowrap text-end')}>
              {canRecord && <button type="button" className="rounded p-1.5 text-muted hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Edit the rating of ${r.supplierName}, ${r.period}`} onClick={() => setEditing({ supplierId: r.supplierId, supplierName: r.supplierName, rating: r })}><Pencil className="h-4 w-4" /></button>}
              {canSetup && <button type="button" className="rounded p-1.5 text-muted hover:bg-slate-100 hover:text-danger-600 dark:hover:bg-slate-800" aria-label={`Delete the rating of ${r.supplierName}, ${r.period}`} onClick={() => setDeleting(r)}><Trash2 className="h-4 w-4" /></button>}
            </td>
          </tr>)}</tbody>
        </table>
      </ScrollX></Card>}
    {list.data && <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted"><span>{list.data.total.toLocaleString()} ratings</span><div className="flex gap-2"><Button disabled={!offset || list.isFetching} onClick={() => setOffset((x) => Math.max(0, x - PAGE))}>Previous</Button><Button disabled={!list.data.hasMore || list.isFetching} onClick={() => setOffset((x) => x + PAGE)}>Next</Button></div></div>}
    {picking && <PickSupplier onClose={() => setPicking(false)} onPick={(s) => { setPicking(false); setEditing({ supplierId: s.id, supplierName: s.name }) }} />}
    {editing && <RatingDialog supplierId={editing.supplierId} supplierName={editing.supplierName} rating={editing.rating} today={today} onClose={() => setEditing(null)} />}
    {importing && <ImportRatings today={today} onClose={() => setImporting(false)} />}
    {deleting && <Modal open size="sm" title={`Delete the rating of ${deleting.supplierName} for ${deleting.period}?`} onClose={() => setDeleting(null)} footer={<>
      <Button onClick={() => setDeleting(null)}>Cancel</Button>
      <Button variant="danger" disabled={remove.isPending} onClick={() => void remove.mutateAsync(deleting.id).then(() => { setDeleting(null); toast('Rating deleted.', 'success') }, (e: unknown) => toast(e instanceof Error ? e.message : 'Could not delete.', 'error'))}>Delete</Button>
    </>}><p className="text-sm">The audit log keeps who did it, and when.</p></Modal>}
  </div>
}
