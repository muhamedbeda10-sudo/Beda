import { useEffect, useState } from 'react'
import { FileCheck2, Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import type { Concession } from '@qc/shared/concessions'
import { Button, Card, Drawer, EmptyState, Field, Input, Modal } from '@/components/ui'
import { FilterBar, FilterSelect } from '@/components/ui/PageShell'
import { ScrollX } from '@/components/ui/ScrollX'
import { ServerHeadRow, useServerColumns, type ServerColumn } from '@/components/ui/ColumnFilter'
import { ImagePicker } from '@/components/inspection/ImagePicker'
import { NewConcessionDialog } from '@/components/concessions/NewConcessionDialog'
import { loadConcessionValues, useConcessionOptions, useConcessions, useDeleteConcession } from '@/services/concessions'
import { useDebounced } from '@/services/queries'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'

/** The register's columns, each with Excel's sort and filter on its header (the keys the server reads). */
const HEAD: ServerColumn[] = [
  { key: 'date', label: 'Date', numeric: true }, { key: 'factory', label: 'Factory' }, { key: 'machines', label: 'MC' },
  { key: 'orderNumber', label: 'Order no.' }, { key: 'item', label: 'Item' }, { key: 'description', label: 'Description' },
  { key: 'quantity', label: 'QTY' }, { key: 'category', label: 'Category' }, { key: 'concessionBy', label: 'Concession BY' },
  { key: 'images', label: 'Image', numeric: true },
]

export function ConcessionsPage() {
  const { can } = useAuth()
  const { toast } = useApp()
  const remove = useDeleteConcession()
  const [editing, setEditing] = useState<Concession | null>(null)
  const [deleting, setDeleting] = useState<Concession | null>(null)
  const [search, setSearch] = useState('')
  const [factory, setFactory] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [offset, setOffset] = useState(0)
  const [creating, setCreating] = useState(false)
  const [opened, setOpened] = useState<Concession | null>(null)
  const options = useConcessionOptions()
  const debounced = useDebounced(search, 250)
  const columnsView = useServerColumns()
  const query = { q: debounced || undefined, factory: factory || undefined, categoryId: categoryId || undefined, from: from || undefined, to: to || undefined, cf: columnsView.cf, sort: columnsView.sortParam }
  const list = useConcessions({ ...query, offset, limit: 50 })
  useEffect(() => setOffset(0), [columnsView.cf, columnsView.sortParam])
  const categoryName = options.data?.categories.find((c) => c.id === categoryId)?.name ?? categoryId
  const change = (setter: (v: string) => void) => (value: string) => { setter(value); setOffset(0) }
  async function confirmDelete() {
    if (!deleting) return
    try {
      await remove.mutateAsync({ id: deleting.id, version: deleting.version })
      toast('Concession deleted.', 'success')
      setDeleting(null)
      setOpened(null)
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not delete.', 'error') }
  }
  function reset() { setSearch(''); setFactory(''); setCategoryId(''); setFrom(''); setTo(''); setOffset(0); columnsView.clear() }
  const chips = [
    ...(factory ? [{ key: 'factory', label: `Factory: ${factory}`, onRemove: () => change(setFactory)('') }] : []),
    ...(categoryId ? [{ key: 'category', label: `Category: ${categoryName}`, onRemove: () => change(setCategoryId)('') }] : []),
    ...(from ? [{ key: 'from', label: `From: ${from}`, onRemove: () => change(setFrom)('') }] : []),
    ...(to ? [{ key: 'to', label: `To: ${to}`, onRemove: () => change(setTo)('') }] : []),
    ...columnsView.chips((key) => HEAD.find((c) => c.key === key)?.label ?? key),
  ]

  return <div className="space-y-3">
    <FilterBar search={{ value: search, onChange: change(setSearch), placeholder: 'Order, item, description…', label: 'Search concessions' }} filters={<>
      <FilterSelect label="Factory" value={factory} onChange={change(setFactory)}><option value="">All factories</option>{(options.data?.factories ?? []).map((f) => <option key={f}>{f}</option>)}</FilterSelect>
      <FilterSelect label="Category" value={categoryId} onChange={change(setCategoryId)}><option value="">All categories</option>{(options.data?.categories ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</FilterSelect>
    </>} more={<>
      <Field label="From date"><Input type="date" value={from} onChange={(e) => change(setFrom)(e.target.value)} /></Field>
      <Field label="To date"><Input type="date" value={to} onChange={(e) => change(setTo)(e.target.value)} /></Field>
    </>} moreCount={Number(!!from) + Number(!!to)} chips={chips} onReset={reset} canReset={!!(search || chips.length)} actions={can('record-concession') ? <Button variant="primary" onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New concession</Button> : undefined} />
    {options.isError && <p role="alert" className="text-sm text-danger-600">Could not load filter choices. <button className="underline" onClick={() => void options.refetch()}>Retry</button></p>}
    {list.isPending ? <p className="flex items-center justify-center gap-2 py-14 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading concessions…</p> : list.isError ?
      <p role="alert" className="py-10 text-center text-sm text-danger-600">{list.error.message} <button type="button" className="underline" onClick={() => void list.refetch()}>Retry</button></p> : list.data.concessions.length === 0 ?
        <EmptyState icon={<FileCheck2 className="h-10 w-10" />} title="No concessions found" hint={search || chips.length ? 'Try changing the filters.' : 'Record the first concession using New concession.'} /> :
        <Card className="overflow-hidden"><ScrollX label="Concessions register"><table className="w-full min-w-[1150px] text-left text-sm">
          <thead className="bg-slate-50 text-xs text-muted dark:bg-slate-800"><ServerHeadRow view={columnsView} columns={HEAD} className="px-3 py-3 font-semibold" load={(column, term) => loadConcessionValues(query, column, term)} /></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.concessions.map((c) => <tr key={c.id} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" tabIndex={0} onClick={() => setOpened(c)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && setOpened(c)}>
            <td className="whitespace-nowrap px-3 py-3">{c.date}</td>
            <td className="px-3 py-3">{c.factories.join(', ')}</td>
            <td className="px-3 py-3">{c.machines.map((m) => m.displayName || m.code).join(', ')}</td>
            <td dir="auto" className="px-3 py-3">{c.orderNumber || '—'}</td>
            <td className="px-3 py-3"><span dir="auto">{c.item}</span><span className="block text-xs text-muted">{c.itemCode}</span></td>
            <td className="max-w-64 px-3 py-3"><span dir="auto" className="line-clamp-3 break-words">{c.description}</span></td>
            <td dir="auto" className="px-3 py-3">{c.quantity}</td><td className="px-3 py-3">{c.categoryName}</td><td dir="auto" className="px-3 py-3">{c.concessionBy}</td>
            <td className="px-3 py-3">{c.imageIds.length ? <button type="button" className="min-h-11 text-brand-700 underline dark:text-brand-300" onClick={(e) => { e.stopPropagation(); setOpened(c) }} aria-label={`View ${c.imageIds.length} email screenshots for ${c.item}`}>{c.imageIds.length} image{c.imageIds.length === 1 ? '' : 's'}</button> : '—'}</td>
          </tr>)}</tbody>
        </table></ScrollX></Card>}
    {list.data && <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
      <span>{list.data.total.toLocaleString()} concession{list.data.total === 1 ? '' : 's'}{list.data.total > 0 && ` · ${offset + 1}–${offset + list.data.concessions.length}`}</span>
      <div className="flex gap-2"><Button disabled={!offset || list.isFetching} onClick={() => setOffset((v) => Math.max(0, v - 50))}>Previous</Button><Button disabled={!list.data.hasMore || list.isFetching} onClick={() => setOffset((v) => v + 50)}>Next</Button></div>
    </div>}
    {creating && <NewConcessionDialog onClose={() => setCreating(false)} />}
    {editing && <NewConcessionDialog concession={editing} onClose={() => { setEditing(null); setOpened(null) }} />}
    {opened && !editing && <Drawer open onClose={() => setOpened(null)} title="Concession" subtitle={`${opened.date} · ${opened.categoryName}`} footer={<>
      {can('delete-concession') && <Button variant="danger" className="me-auto" onClick={() => setDeleting(opened)}><Trash2 className="h-4 w-4" />Delete</Button>}
      <Button onClick={() => setOpened(null)}>Close</Button>
      {can('record-concession') && <Button variant="primary" onClick={() => setEditing(opened)}><Pencil className="h-4 w-4" />Edit</Button>}
    </>}>
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        {[
          ['Factory', opened.factories.join(', ')], ['MC', opened.machines.map((m) => m.displayName || m.code).join(', ')],
          ['Order no.', opened.orderNumber || '—'], ['Item', [opened.itemCode, opened.item].filter(Boolean).join(' · ')],
          ['QTY', opened.quantity], ['Concession BY', opened.concessionBy],
        ].map(([label, value]) => <div key={label}><dt className="label">{label}</dt><dd dir="auto" className="break-words">{value}</dd></div>)}
        <div className="sm:col-span-2"><dt className="label">Description</dt><dd dir="auto" className="whitespace-pre-wrap break-words">{opened.description}</dd></div>
        <div className="sm:col-span-2"><dt className="label">Image · email screenshots</dt><dd>{opened.imageIds.length ? <ImagePicker imageIds={opened.imageIds} onChange={() => undefined} readOnly /> : 'No screenshots attached.'}</dd></div>
      </dl>
      <p className="mt-6 text-xs text-muted">Recorded by {opened.createdByName} · {new Date(opened.createdAt).toLocaleString()}</p>
      {opened.updatedAt && <p className="text-xs text-muted">Last edited by {opened.updatedByName} · {new Date(opened.updatedAt).toLocaleString()}</p>}
    </Drawer>}
    {deleting && <Modal open size="sm" title="Delete this concession?" onClose={() => !remove.isPending && setDeleting(null)} footer={<>
      <Button disabled={remove.isPending} onClick={() => setDeleting(null)}>Keep it</Button>
      <Button variant="danger" disabled={remove.isPending} onClick={() => void confirmDelete()}>{remove.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Delete</Button>
    </>}>
      <p className="text-sm"><span dir="auto">{deleting.item}</span> · {deleting.date}</p>
      <p className="mt-2 text-sm">It leaves the register; the audit log keeps it and who deleted it.</p>
    </Modal>}
  </div>
}
