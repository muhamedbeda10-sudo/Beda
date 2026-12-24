// ============================================================================
// §31 — Outsource inspection (a part of QA): the projects done at outside
// suppliers. The outer page lists the projects (open ones first; closed and
// all a tap away), searched and exported; a project opens to its items (the
// closed ones folded away), an item to its inspection visits with their files
// and photos. Beside the projects, over all of them: On hold & rejected (decided
// from its rows, as on a visit's card) and History (each decision, old → new).
// Addresses: /qa/outsource, …/held, …/history, …/projects/:id, …/items/:id.
// ============================================================================

import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ClipboardCheck, FolderKanban, History, Loader2, Package, PauseCircle, Pencil, Plus, Trash2 } from 'lucide-react'
import {
  DECISIONS, DECISION_NAMES, ITEM_STATUS_NAMES, OUTSOURCE_PERMISSIONS, OUTSOURCE_PROCESSES, OUTSOURCE_PROCESS_NAMES, PROJECT_STATUS_NAMES, historyWords, itemLabel, overQuantity, stagesOf,
  type OutsourceHistoryRow, type OutsourceInspection, type OutsourceItem, type OutsourceItemStatus, type OutsourceProcess, type OutsourceProject, type OutsourceProjectStatus, type OutsourceStage, type OutsourceTotals, type RedecidableDecision,
} from '@qc/shared/outsource'
import { calendarDay } from '@qc/shared/rules'
import { Badge, Button, Card, EmptyState, type BadgeTone } from '@/components/ui'
import { ExportMenu, FilterBar, Segmented } from '@/components/ui/PageShell'
import { ScrollX } from '@/components/ui/ScrollX'
import { EvidenceBox, openAppFile, supDay } from '@/components/suppliers/common'
import { DecideDialog, ItemStatusDialog } from '@/components/outsource/DecideDialogs'
import { HeldRegister, HistoryRegister } from '@/components/outsource/OutsourceRegisters'
import { InspectionDialog, ItemDialog, ProjectDialog } from '@/components/outsource/OutsourceDialogs'
import { downloadWorkbook } from '@/lib/xlsxWrite'
import { api, qs } from '@/lib/api'
import { cn, formatDateTime } from '@/lib/utils'
import {
  deleteOutsourceFile, outsourceFilePath, uploadOutsourceFile, useDeleteOutsource, useInvalidateOutsource, useOutsourceItem, useOutsourceProject, useOutsourceProjects,
} from '@/services/outsource'
import { useDebounced } from '@/services/queries'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'
import type { OutsourceProjectList } from '@qc/shared/outsource'

export const OUTSOURCE_PATH = '/qa/outsource'
const PAGE = 50

const ITEM_TONE: Record<OutsourceItemStatus, BadgeTone> = { open: 'green', hold: 'amber', closed: 'neutral' }
const PROJECT_TONE: Record<OutsourceProjectStatus, BadgeTone> = { open: 'green', closed: 'neutral' }
const n = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString())
/** Of the pieces inspected, those accepted at the project's last stage. Until that stage is inspected a rate would read as a failure. */
const acceptedPct = ({ totals: t, processes }: Pick<OutsourceProject, 'totals' | 'processes'>, stages: OutsourceStage[] = []) => {
  const last = [...OUTSOURCE_PROCESSES].reverse().find((p) => processes.includes(p))
  return t.inspected && (!last || stages.some((s) => s.process === last)) ? `${Math.round((t.accepted / t.inspected) * 1000) / 10} %` : '—'
}

type Section = 'projects' | 'held' | 'history'

export function OutsourcePage() {
  const navigate = useNavigate()
  const [sub, id] = (useParams()['*'] ?? '').split('/')
  if (sub === 'projects' && id) return <ProjectView key={id} id={id} />
  if (sub === 'items' && id) return <ItemView key={id} id={id} />
  const section: Section = sub === 'held' || sub === 'history' ? sub : 'projects'
  const openItem = (itemId: string) => navigate(`${OUTSOURCE_PATH}/items/${itemId}`)
  return <div className="space-y-3">
    <Segmented value={section} onChange={(s) => navigate(s === 'projects' ? OUTSOURCE_PATH : `${OUTSOURCE_PATH}/${s}`)} label="Outsource inspection" options={[
      { value: 'projects', label: 'Projects', icon: <FolderKanban className="h-4 w-4" /> },
      { value: 'held', label: 'On hold & rejected', icon: <PauseCircle className="h-4 w-4" /> },
      { value: 'history', label: 'History', icon: <History className="h-4 w-4" /> },
    ]} />
    {section === 'held' ? <HeldRegister onOpen={openItem} /> : section === 'history' ? <HistoryRegister onOpen={openItem} /> : <ProjectList />}
  </div>
}

/** One change on its visit's card, or the item's: what it was, what it became, who, when and why. */
function Change({ h }: { h: OutsourceHistoryRow }) {
  const w = historyWords(h)
  return <li className="text-sm">
    <span className="tabular-nums"><span className="text-muted">{w.was || '—'}</span> <span aria-label="became">→</span> <b>{w.became || '—'}</b></span>
    <span className="text-xs text-muted"> · {h.byName}, {formatDateTime(h.at)}{h.kind === 'corrected' ? ' · visit corrected' : ''}</span>
    {h.reason && <span dir="auto" className="block whitespace-pre-wrap">{h.reason}</span>}
  </li>
}

/** The four decisions as a compact row of figures. */
function Decisions({ t }: { t: Pick<OutsourceTotals, 'accepted' | 'rejected' | 'hold' | 'concession'> }) {
  const tone = { accepted: 'text-success-700 dark:text-success-400', rejected: 'text-danger-700 dark:text-danger-400', hold: 'text-warning-800 dark:text-warning-400', concession: 'text-violet-700 dark:text-violet-300' }
  return <span className="inline-flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
    {DECISIONS.map((d) => <span key={d} className={t[d] ? tone[d] : 'text-muted'}>{DECISION_NAMES[d]} <b>{t[d].toLocaleString()}</b></span>)}
  </span>
}

/** A line for each stage: the project's own, then any other that was inspected. On an item, how much of its quantity each has seen. */
function Stages({ stages, processes, totalQty = null }: { stages: OutsourceStage[]; processes: OutsourceProcess[]; totalQty?: number | null }) {
  const shown = OUTSOURCE_PROCESSES.filter((p) => processes.includes(p) || stages.some((s) => s.process === p))
  if (!shown.length || !stages.length) return null
  return <div className="space-y-1">
    <p className="text-xs text-muted">By stage. The totals count an item once: inspected is its largest stage, accepted its project’s last stage, rejected and hold every stage.</p>
    <ScrollX label="Stages">
    <table className="w-full min-w-[560px] text-left text-sm">
      <thead className="text-xs font-semibold text-muted"><tr>
        <th className="py-1 pe-3">Stage</th><th className="px-3 py-1 text-end">Visits</th><th className="px-3 py-1 text-end">Inspected</th>
        {DECISIONS.map((d) => <th key={d} className="px-3 py-1 text-end">{DECISION_NAMES[d]}</th>)}
      </tr></thead>
      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{shown.map((p) => {
        const s = stages.find((x) => x.process === p)
        const over = s ? overQuantity(s.inspected, totalQty) : 0
        return <tr key={p} className="tabular-nums">
          <th scope="row" className="py-1.5 pe-3 font-medium">{OUTSOURCE_PROCESS_NAMES[p]}</th>
          {!s ? <td className="px-3 py-1.5 text-end text-muted" colSpan={2 + DECISIONS.length}>Not inspected yet</td> : <>
            <td className="px-3 py-1.5 text-end">{s.inspections.toLocaleString()}</td>
            <td className="px-3 py-1.5 text-end">{s.inspected.toLocaleString()}{totalQty ? <span className="text-muted"> / {totalQty.toLocaleString()}</span> : null}
              {over > 0 && <span className="block"><Badge tone="amber">{over.toLocaleString()} over the quantity</Badge></span>}</td>
            {DECISIONS.map((d) => <td key={d} className={cn('px-3 py-1.5 text-end', !s[d] && 'text-muted')}>{s[d].toLocaleString()}</td>)}
          </>}
        </tr>
      })}</tbody>
    </table>
    </ScrollX>
  </div>
}

function Back({ to, label }: { to: string; label: string }) {
  const navigate = useNavigate()
  return <button type="button" className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => navigate(to)}><ArrowLeft className="h-4 w-4 rtl:rotate-180" />{label}</button>
}

const Loading = () => <p className="flex items-center justify-center gap-2 py-14 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>

// ---- The projects ---------------------------------------------------------------------------------------

const EXPORT: { label: string; value: (p: OutsourceProject) => string | number | null }[] = [
  { label: 'Project', value: (p) => p.name },
  { label: 'Supplier', value: (p) => p.supplier },
  { label: 'Start date', value: (p) => p.startDate },
  { label: 'Responsible inspector', value: (p) => p.inspectorName },
  { label: 'Processes', value: (p) => p.processes.map((x) => OUTSOURCE_PROCESS_NAMES[x]).join(', ') },
  { label: 'Status', value: (p) => PROJECT_STATUS_NAMES[p.status] },
  { label: 'Planned items', value: (p) => p.plannedItems },
  { label: 'Estimated weight (kg)', value: (p) => p.estimatedWeightKg },
  { label: 'Items', value: (p) => p.items },
  { label: 'Items open', value: (p) => p.itemsOpen },
  { label: 'Items on hold', value: (p) => p.itemsHold },
  { label: 'Items closed', value: (p) => p.itemsClosed },
  { label: 'Inspections', value: (p) => p.totals.inspections },
  { label: 'Inspected', value: (p) => p.totals.inspected },
  { label: 'Accepted (last stage)', value: (p) => p.totals.accepted },
  { label: 'Rejected', value: (p) => p.totals.rejected },
  { label: 'Hold', value: (p) => p.totals.hold },
  { label: 'Concession (last stage)', value: (p) => p.totals.concession },
  { label: 'Last inspection', value: (p) => p.totals.lastInspectedOn },
  { label: 'Notes', value: (p) => p.notes },
]

function ProjectList() {
  const { can, factoryTimeZone } = useAuth()
  const { toast } = useApp()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<OutsourceProjectStatus | 'all'>('open')
  const [offset, setOffset] = useState(0)
  const [adding, setAdding] = useState(false)
  const [exporting, setExporting] = useState(false)
  const today = calendarDay(new Date(), factoryTimeZone)
  const q = useDebounced(search, 250) || undefined
  const list = useOutsourceProjects({ q, status, offset, limit: PAGE })
  const counts = list.data?.counts
  const open = (p: OutsourceProject) => navigate(`${OUTSOURCE_PATH}/projects/${p.id}`)

  async function exportList() {
    setExporting(true)
    try {
      const all = await api<OutsourceProjectList>(`/outsource/projects${qs({ q, status, offset: 0, limit: 5000 })}`)
      downloadWorkbook(`Outsource projects ${today}`, [
        { name: 'Projects', header: EXPORT.map((c) => c.label), rows: all.projects.map((p) => EXPORT.map((c) => c.value(p))) },
        { name: 'By stage', header: ['Project', 'Supplier', 'Stage', 'Inspections', 'Inspected', ...DECISIONS.map((d) => DECISION_NAMES[d])],
          rows: all.projects.flatMap((p) => (all.stages[p.id] ?? []).map((s) => [p.name, p.supplier, OUTSOURCE_PROCESS_NAMES[s.process], s.inspections, s.inspected, ...DECISIONS.map((d) => s[d])])) },
      ])
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not export.', 'error') }
    finally { setExporting(false) }
  }

  const tabs: { id: OutsourceProjectStatus | 'all'; label: string; count?: number }[] = [
    { id: 'open', label: 'Open', count: counts?.open }, { id: 'closed', label: 'Closed', count: counts?.closed },
    { id: 'all', label: 'All', count: counts ? counts.open + counts.closed : undefined },
  ]
  const th = 'whitespace-nowrap px-3 py-2.5'
  const td = 'px-3 py-2.5'
  return <div className="space-y-3">
    <div role="tablist" aria-label="Projects by status" className="inline-flex rounded-xl bg-slate-50 p-1 ring-1 ring-inset ring-slate-200 dark:bg-slate-800 dark:ring-slate-700">
      {tabs.map((t) => <button key={t.id} type="button" role="tab" aria-selected={status === t.id}
        className={cn('min-h-9 rounded-lg px-3 text-sm font-semibold', status === t.id ? 'bg-white shadow-sm dark:bg-slate-900' : 'text-muted hover:text-slate-900 dark:hover:text-slate-100')}
        onClick={() => { setStatus(t.id); setOffset(0) }}>{t.label}{t.count !== undefined && <span className="ms-1.5 tabular-nums text-muted">{t.count.toLocaleString()}</span>}</button>)}
    </div>
    <FilterBar search={{ value: search, onChange: (v) => { setSearch(v); setOffset(0) }, placeholder: 'Project, supplier, inspector…', label: 'Search the projects' }}
      chips={[]} onReset={() => { setSearch(''); setOffset(0) }} canReset={!!search}
      actions={<>
        <ExportMenu busy={exporting} items={[{ label: 'Export to Excel', onClick: () => void exportList(), disabled: !list.data?.total }]} />
        {can(OUTSOURCE_PERMISSIONS.record) && <Button variant="primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />New project</Button>}
      </>} />
    {list.isPending ? <Loading />
      : list.isError ? <p role="alert" className="py-10 text-center text-sm text-danger-600">{list.error.message} <button type="button" className="underline" onClick={() => void list.refetch()}>Retry</button></p>
      : !list.data.projects.length ? <EmptyState icon={<FolderKanban className="h-10 w-10" />} title={search ? 'No projects found' : status === 'closed' ? 'No closed projects' : 'No outsource projects yet'}
        hint={!search && status !== 'closed' ? 'Add a project done at a supplier, then its items, and record each inspection visit.' : undefined} />
      : <Card className="overflow-hidden"><ScrollX label="Outsource projects">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold text-muted dark:bg-slate-800/60"><tr>
            <th className={th}>Project</th><th className={th}>Start</th><th className={th}>Inspector</th><th className={th}>Processes</th>
            <th className={cn(th, 'text-end')}>Items</th><th className={cn(th, 'text-end')}>Inspected</th><th className={cn(th, 'text-end')}>Accepted (last stage)</th><th className={th}>Last visit</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.projects.map((p) => <tr key={p.id} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" onClick={() => open(p)}>
            <td className={td}><button type="button" dir="auto" className="text-start font-semibold hover:underline focus-visible:underline" onClick={(e) => { e.stopPropagation(); open(p) }}>{p.name}</button>
              {p.status === 'closed' && <Badge className="ms-2" tone="neutral">Closed</Badge>}
              {p.supplier && <span dir="auto" className="block text-xs text-muted">{p.supplier}</span>}</td>
            <td className={cn(td, 'whitespace-nowrap')}>{supDay(p.startDate)}</td>
            <td className={td}><span dir="auto">{p.inspectorName || '—'}</span></td>
            <td className={td}><span className="flex flex-wrap gap-1">{p.processes.length ? p.processes.map((x) => <Badge key={x} tone="blue">{OUTSOURCE_PROCESS_NAMES[x]}</Badge>) : '—'}</span></td>
            <td className={cn(td, 'whitespace-nowrap text-end tabular-nums')}>{p.items.toLocaleString()}{p.plannedItems !== null && <span className="text-muted"> / {p.plannedItems.toLocaleString()}</span>}
              {(p.itemsOpen > 0 || p.itemsHold > 0) && <span className="block text-xs text-muted">{p.itemsOpen} open{p.itemsHold ? ` · ${p.itemsHold} hold` : ''}</span>}</td>
            <td className={cn(td, 'text-end tabular-nums')}>{p.totals.inspected.toLocaleString()}</td>
            <td className={cn(td, 'text-end tabular-nums')}>{acceptedPct(p, list.data?.stages[p.id])}</td>
            <td className={cn(td, 'whitespace-nowrap')}>{supDay(p.totals.lastInspectedOn)}</td>
          </tr>)}</tbody>
        </table>
      </ScrollX></Card>}
    {list.data && <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted"><span>{list.data.total.toLocaleString()} projects</span><div className="flex gap-2"><Button disabled={!offset || list.isFetching} onClick={() => setOffset((x) => Math.max(0, x - PAGE))}>Previous</Button><Button disabled={!list.data.hasMore || list.isFetching} onClick={() => setOffset((x) => x + PAGE)}>Next</Button></div></div>}
    {adding && <ProjectDialog today={today} onClose={() => setAdding(false)} onSaved={(p) => { setAdding(false); open(p) }} />}
  </div>
}

// ---- A project and its items --------------------------------------------------------------------------------

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="min-w-0"><dt className="text-xs text-muted">{label}</dt><dd className="truncate font-medium">{children}</dd></div>
}

function ProjectView({ id }: { id: string }) {
  const { can, factoryTimeZone } = useAuth()
  const { toast } = useApp()
  const navigate = useNavigate()
  const detail = useOutsourceProject(id)
  const remove = useDeleteOutsource()
  const [editing, setEditing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [showClosed, setShowClosed] = useState(false)
  const today = calendarDay(new Date(), factoryTimeZone)
  if (detail.isPending) return <Loading />
  if (detail.isError) return <div className="space-y-3"><Back to={OUTSOURCE_PATH} label="All projects" /><p role="alert" className="py-10 text-center text-sm text-danger-600">{detail.error.message}</p></div>
  const { project: p, items, stages } = detail.data
  const closed = items.filter((i) => i.status === 'closed')
  const shown = showClosed ? items : items.filter((i) => i.status !== 'closed')
  async function drop() {
    if (!window.confirm(`Delete the project "${p.name}" with its ${p.items} items and their inspections?`)) return
    try { await remove.mutateAsync({ kind: 'projects', id: p.id }); toast('Project deleted.', 'success'); navigate(OUTSOURCE_PATH) }
    catch (error) { toast(error instanceof Error ? error.message : 'Could not delete.', 'error') }
  }
  const openItem = (i: OutsourceItem) => navigate(`${OUTSOURCE_PATH}/items/${i.id}`)
  const th = 'whitespace-nowrap px-3 py-2.5'
  const td = 'px-3 py-2.5'
  return <div className="space-y-3">
    <Back to={OUTSOURCE_PATH} label="All projects" />
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1"><h2 dir="auto" className="text-lg font-bold">{p.name} <Badge tone={PROJECT_TONE[p.status]}>{PROJECT_STATUS_NAMES[p.status]}</Badge></h2>
          {p.supplier && <p dir="auto" className="text-sm text-muted">{p.supplier}</p>}</div>
        {can(OUTSOURCE_PERMISSIONS.record) && <Button onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Edit</Button>}
        {can(OUTSOURCE_PERMISSIONS.manage) && <Button variant="ghost" onClick={() => void drop()} disabled={remove.isPending}><Trash2 className="h-4 w-4" />Delete</Button>}
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Fact label="Start date">{supDay(p.startDate)}</Fact>
        <Fact label="Responsible inspector"><span dir="auto">{p.inspectorName || '—'}</span></Fact>
        <Fact label="Items">{p.items.toLocaleString()}{p.plannedItems !== null && <span className="text-muted"> of {p.plannedItems.toLocaleString()} planned</span>}</Fact>
        <Fact label="Estimated weight">{p.estimatedWeightKg === null ? '—' : `${p.estimatedWeightKg.toLocaleString()} kg`}</Fact>
      </dl>
      <div className="flex flex-wrap gap-1">{p.processes.map((x) => <Badge key={x} tone="blue">{OUTSOURCE_PROCESS_NAMES[x]}</Badge>)}</div>
      <p className="text-sm"><span className="text-muted">{p.totals.inspections.toLocaleString()} inspections · {p.totals.inspected.toLocaleString()} pieces inspected:</span> <Decisions t={p.totals} /></p>
      <Stages stages={stages} processes={p.processes} />
      {p.notes && <p dir="auto" className="whitespace-pre-wrap text-sm text-muted">{p.notes}</p>}
    </Card>
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="me-auto text-base font-semibold">Items <span className="text-sm font-normal text-muted">{p.itemsOpen} open · {p.itemsHold} hold · {p.itemsClosed} closed</span></h3>
      {closed.length > 0 && <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />Show closed ({closed.length})</label>}
      {can(OUTSOURCE_PERMISSIONS.record) && <Button variant="primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add item</Button>}
    </div>
    {!shown.length ? <EmptyState icon={<Package className="h-10 w-10" />} title={items.length ? 'Every item is closed' : 'No items yet'} hint={items.length ? 'Tick “Show closed” to see them.' : 'Add the items to inspect: a name, a drawing, a quantity — whatever you know.'} />
      : <Card className="overflow-hidden"><ScrollX label="Items">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold text-muted dark:bg-slate-800/60"><tr>
            <th className={th}>Item</th><th className={th}>Drawing</th><th className={cn(th, 'text-end')}>Total qty</th><th className={th}>Status</th>
            <th className={cn(th, 'text-end')}>Inspected</th><th className={th}>Decisions</th><th className={th}>Last visit</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{shown.map((i) => <tr key={i.id} className={cn('cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50', i.status === 'closed' && 'opacity-70')} onClick={() => openItem(i)}>
            <td className={td}><button type="button" dir="auto" className="text-start font-semibold hover:underline focus-visible:underline" onClick={(e) => { e.stopPropagation(); openItem(i) }}>{i.name || <span className="text-muted">Unnamed</span>}</button></td>
            <td className={cn(td, 'whitespace-nowrap')} dir="ltr">{i.drawingNo || '—'}{i.drawingRev && <span className="text-muted"> rev {i.drawingRev}</span>}</td>
            <td className={cn(td, 'text-end tabular-nums')}>{n(i.totalQty)}</td>
            <td className={td}><Badge tone={ITEM_TONE[i.status]}>{ITEM_STATUS_NAMES[i.status]}</Badge></td>
            <td className={cn(td, 'text-end tabular-nums')}>{i.totals.inspected.toLocaleString()}{i.totalQty ? <span className="text-muted"> / {i.totalQty.toLocaleString()}</span> : null}</td>
            <td className={cn(td, 'text-xs')}>{i.totals.inspections ? <Decisions t={i.totals} /> : <span className="text-muted">Not inspected yet</span>}</td>
            <td className={cn(td, 'whitespace-nowrap')}>{supDay(i.totals.lastInspectedOn)}{i.lastProcess && <span className="block text-xs text-muted">{OUTSOURCE_PROCESS_NAMES[i.lastProcess]}</span>}</td>
          </tr>)}</tbody>
        </table>
      </ScrollX></Card>}
    {editing && <ProjectDialog project={p} today={today} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
    {adding && <ItemDialog projectId={p.id} onClose={() => setAdding(false)} />}
  </div>
}

// ---- An item and its visits -----------------------------------------------------------------------------------

function ItemView({ id }: { id: string }) {
  const { can, factoryTimeZone } = useAuth()
  const { toast } = useApp()
  const navigate = useNavigate()
  const detail = useOutsourceItem(id)
  const remove = useDeleteOutsource()
  const [editing, setEditing] = useState(false)
  const [visit, setVisit] = useState<OutsourceInspection | 'new' | null>(null)
  const [deciding, setDeciding] = useState<{ visit: OutsourceInspection; from: RedecidableDecision } | null>(null)
  const [changingStatus, setChangingStatus] = useState(false)
  const today = calendarDay(new Date(), factoryTimeZone)
  if (detail.isPending) return <Loading />
  if (detail.isError) return <div className="space-y-3"><Back to={OUTSOURCE_PATH} label="All projects" /><p role="alert" className="py-10 text-center text-sm text-danger-600">{detail.error.message}</p></div>
  const { item, project, inspections, history } = detail.data
  const statusChanges = history.filter((h) => h.kind === 'item-status')
  const projectPath = `${OUTSOURCE_PATH}/projects/${project.id}`
  const label = itemLabel(item)
  async function drop() {
    if (!window.confirm(`Delete the item "${label}" with its ${item.totals.inspections} inspections?`)) return
    try { await remove.mutateAsync({ kind: 'items', id: item.id }); toast('Item deleted.', 'success'); navigate(projectPath) }
    catch (error) { toast(error instanceof Error ? error.message : 'Could not delete.', 'error') }
  }
  return <div className="space-y-3">
    <Back to={projectPath} label={project.name} />
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 basis-full sm:basis-0"><h2 dir="auto" className="text-lg font-bold">{item.name || 'Unnamed item'} <Badge tone={ITEM_TONE[item.status]}>{ITEM_STATUS_NAMES[item.status]}</Badge></h2>
          <p className="text-sm text-muted" dir="auto">{project.name}{project.supplier ? ` · ${project.supplier}` : ''}</p></div>
        {can(OUTSOURCE_PERMISSIONS.record) && <Button onClick={() => setChangingStatus(true)}><PauseCircle className="h-4 w-4" />Change status</Button>}
        {can(OUTSOURCE_PERMISSIONS.record) && <Button onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Edit</Button>}
        {can(OUTSOURCE_PERMISSIONS.manage) && <Button variant="ghost" onClick={() => void drop()} disabled={remove.isPending}><Trash2 className="h-4 w-4" />Delete</Button>}
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <Fact label="Drawing number"><span dir="ltr">{item.drawingNo || '—'}</span></Fact>
        <Fact label="Drawing version"><span dir="ltr">{item.drawingRev || '—'}</span></Fact>
        <Fact label="Total quantity">{n(item.totalQty)}</Fact>
        <Fact label="Inspected so far">{item.totals.inspected.toLocaleString()} pieces, {item.totals.inspections.toLocaleString()} visits</Fact>
      </dl>
      {item.totals.inspections > 0 && <p className="text-sm"><Decisions t={item.totals} /></p>}
      <Stages stages={stagesOf(inspections)} processes={project.processes} totalQty={item.totalQty} />
      {item.notes && <p dir="auto" className="whitespace-pre-wrap text-sm text-muted">{item.notes}</p>}
      {statusChanges.length > 0 && <div><p className="text-xs font-semibold text-muted">Status changes</p><ul className="mt-1 space-y-1">{statusChanges.map((h) => <Change key={h.id} h={h} />)}</ul></div>}
    </Card>
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="me-auto text-base font-semibold">Inspections</h3>
      {can(OUTSOURCE_PERMISSIONS.record) && <Button variant="primary" onClick={() => setVisit('new')}><Plus className="h-4 w-4" />New inspection</Button>}
    </div>
    {!inspections.length ? <EmptyState icon={<ClipboardCheck className="h-10 w-10" />} title="No inspections yet" hint="Record each visit: the process, how many pieces were inspected and the decision on them." />
      : <div className="space-y-2">{inspections.map((v) => <VisitCard key={v.id} v={v} changes={history.filter((h) => h.inspectionId === v.id)} onEdit={() => setVisit(v)} onDecide={(from) => setDeciding({ visit: v, from })} />)}</div>}
    {editing && <ItemDialog projectId={project.id} item={item} onClose={() => setEditing(false)} />}
    {changingStatus && <ItemStatusDialog item={item} itemName={label} onClose={() => setChangingStatus(false)} />}
    {deciding && <DecideDialog visit={deciding.visit} itemName={label} from={deciding.from} onClose={() => setDeciding(null)} />}
    {visit && <InspectionDialog itemId={item.id} itemName={label} projectProcesses={project.processes} totalQty={item.totalQty} visits={inspections} inspection={visit === 'new' ? undefined : visit} today={today} onClose={() => setVisit(null)} />}
  </div>
}

function VisitCard({ v, changes, onEdit, onDecide }: { v: OutsourceInspection; changes: OutsourceHistoryRow[]; onEdit: () => void; onDecide: (from: RedecidableDecision) => void }) {
  const { can } = useAuth()
  const { toast } = useApp()
  const remove = useDeleteOutsource()
  const invalidate = useInvalidateOutsource()
  const record = can(OUTSOURCE_PERMISSIONS.record)
  async function drop() {
    if (!window.confirm(`Delete the ${OUTSOURCE_PROCESS_NAMES[v.process]} inspection of ${supDay(v.inspectedOn)}?`)) return
    try { await remove.mutateAsync({ kind: 'inspections', id: v.id }); toast('Inspection deleted.', 'success') }
    catch (error) { toast(error instanceof Error ? error.message : 'Could not delete.', 'error') }
  }
  return <Card className="space-y-2 p-3">
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-semibold">{supDay(v.inspectedOn)}</span>
      <Badge tone="blue">{OUTSOURCE_PROCESS_NAMES[v.process]}</Badge>
      <span className="text-sm tabular-nums">{v.inspected.toLocaleString()} inspected</span>
      <span className="ms-auto flex gap-1">
        {record && <Button variant="ghost" onClick={onEdit} aria-label="Edit the inspection"><Pencil className="h-4 w-4" /></Button>}
        {can(OUTSOURCE_PERMISSIONS.manage) && <Button variant="ghost" onClick={() => void drop()} disabled={remove.isPending} aria-label="Delete the inspection"><Trash2 className="h-4 w-4" /></Button>}
      </span>
    </div>
    <p className="text-sm"><Decisions t={v.counts} /></p>
    {record && (v.counts.hold > 0 || v.counts.rejected > 0) && <div className="flex flex-wrap gap-2">
      {v.counts.hold > 0 && <Button variant="primary" onClick={() => onDecide('hold')}><PauseCircle className="h-4 w-4" />Decide the Hold ({v.counts.hold.toLocaleString()})</Button>}
      {v.counts.rejected > 0 && <Button onClick={() => onDecide('rejected')}>Change the rejected ({v.counts.rejected.toLocaleString()})</Button>}
    </div>}
    {v.counts.concession > 0 && <p className="text-sm"><span className="text-muted">Concession given by</span> <b dir="auto">{v.concessionBy}</b></p>}
    {v.notes && <p dir="auto" className="whitespace-pre-wrap text-sm">{v.notes}</p>}
    <EvidenceBox camera files={v.files} label="Files and photos"
      onOpen={(f) => openAppFile(outsourceFilePath(f.id)).catch(() => toast('The file could not be opened.', 'error'))}
      onAdd={record ? async (file) => { await uploadOutsourceFile(v.id, file); await invalidate() } : undefined}
      onRemove={record ? async (f) => { if (!window.confirm(`Remove ${f.fileName}?`)) return; await deleteOutsourceFile(f.id); await invalidate() } : undefined} />
    {changes.length > 0 && <div><p className="text-xs font-semibold text-muted">Decision changes</p><ul className="mt-1 space-y-1">{changes.map((h) => <Change key={h.id} h={h} />)}</ul></div>}
    <p className="text-xs text-muted">Recorded by {v.createdByName}{v.updatedByName ? ` · last changed by ${v.updatedByName}` : ''}</p>
  </Card>
}
