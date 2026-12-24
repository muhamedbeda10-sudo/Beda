// ============================================================================
// §31 — The outsource inspection forms: a project, an item, and a visit (one
// process, the pieces inspected and how many were accepted, rejected, held or
// accepted with a concession — added up as they are typed, and who gave the
// concession), with the visit's files and photos picked before it is saved.
// ============================================================================

import { FormAssistant } from '@/components/ai/FormAssistant'
import { useState } from 'react'
import { ClipboardCheck, FolderKanban, Loader2, Package } from 'lucide-react'
import {
  DECISIONS, DECISION_NAMES, ITEM_STATUSES, ITEM_STATUS_NAMES, OUTSOURCE_MAX_FILES, OUTSOURCE_PROCESSES, OUTSOURCE_PROCESS_NAMES, PROJECT_STATUSES,
  PROJECT_STATUS_NAMES, decisionTotal, inspectionProblem, overQuantity,
  type DecisionCounts, type OutsourceInspection, type OutsourceItem, type OutsourceItemStatus, type OutsourceProcess, type OutsourceProject, type OutsourceProjectStatus,
} from '@qc/shared/outsource'
import { Button, Modal } from '@/components/ui'
import { Choice, EvidenceBox } from '@/components/suppliers/common'
import { cn } from '@/lib/utils'
import { uploadOutsourceFile, useInvalidateOutsource, useOutsourcePeople, useSaveOutsourceInspection, useSaveOutsourceItem, useSaveOutsourceProject } from '@/services/outsource'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'

/** A whole number as typed ("1,200" read as 1200): null when blank, undefined when it is not one. */
export function readCount(raw: string): number | null | undefined {
  const t = raw.trim().replace(/[,\s]/g, '')
  if (!t) return null
  return /^\d+$/.test(t) && Number(t) <= 10_000_000 ? Number(t) : undefined
}
function readWeight(raw: string): number | null | undefined {
  const t = raw.trim().replace(/\s/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? n : undefined
}
const shown = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))

export function ProjectDialog({ project, today, onClose, onSaved }: { project?: OutsourceProject; today: string; onClose: () => void; onSaved: (p: OutsourceProject) => void }) {
  const { toast } = useApp()
  const { profile } = useAuth()
  const people = useOutsourcePeople()
  const save = useSaveOutsourceProject(project?.id)
  const [submissionId] = useState(() => crypto.randomUUID())
  // The version the form was filled from, frozen with its data: a refetch after someone else's save must not let this form overwrite it.
  const [version] = useState(project?.version)
  const [name, setName] = useState(project?.name ?? '')
  const [supplier, setSupplier] = useState(project?.supplier ?? '')
  const [startDate, setStartDate] = useState(project ? project.startDate ?? '' : today)
  const [inspectorId, setInspectorId] = useState<string>(project ? project.inspectorId ?? '' : profile?.id ?? '')
  const [plannedItems, setPlannedItems] = useState(shown(project?.plannedItems))
  const [weight, setWeight] = useState(shown(project?.estimatedWeightKg))
  const [processes, setProcesses] = useState<OutsourceProcess[]>(project?.processes ?? [])
  const [status, setStatus] = useState<OutsourceProjectStatus>(project?.status ?? 'open')
  const [notes, setNotes] = useState(project?.notes ?? '')
  const items = readCount(plannedItems)
  const kg = readWeight(weight)
  // A project whose inspector no longer signs in keeps the name it was saved with.
  const keptName = project && !project.inspectorId ? project.inspectorName : ''
  const options = people.data ?? []
  const missingInspector = !!project?.inspectorId && !options.some((p) => p.id === project.inspectorId)
  async function submit() {
    if (items === undefined || kg === undefined) return
    try {
      const body = {
        name: name.trim(), supplier: supplier.trim(), startDate: startDate || null, inspectorId: inspectorId || null, inspectorName: inspectorId ? '' : keptName,
        plannedItems: items, estimatedWeightKg: kg, processes, status, notes: notes.trim(),
      }
      const saved = await save.mutateAsync(project ? { ...body, version: version! } : { ...body, submissionId })
      toast(project ? 'Project saved.' : `${saved.name} added.`, 'success')
      onSaved(saved)
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not save.', 'error') }
  }
  const toggle = (p: OutsourceProcess) => setProcesses((list) => (list.includes(p) ? list.filter((x) => x !== p) : OUTSOURCE_PROCESSES.filter((x) => x === p || list.includes(x))))
  return <Modal open size="lg" title={project ? `Edit ${project.name}` : 'New outsource project'} icon={<FolderKanban className="h-5 w-5" />} onClose={onClose} footer={<>
    <Button variant="ghost" onClick={onClose}>Cancel</Button>
    <Button variant="primary" disabled={!name.trim() || items === undefined || kg === undefined || save.isPending} onClick={() => void submit()}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Save</Button>
  </>}>
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2"><span className="label">Project name</span><input dir="auto" className="input" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
        <label className="block"><span className="label">Supplier (optional)</span><input dir="auto" className="input" maxLength={200} value={supplier} placeholder="Where the work is done" onChange={(e) => setSupplier(e.target.value)} /></label>
        <label className="block"><span className="label">Start date</span><input type="date" className="input" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></label>
        <label className="block"><span className="label">Responsible inspector</span>
          <select className="input" value={inspectorId} onChange={(e) => setInspectorId(e.target.value)}>
            <option value="">{keptName || '— None —'}</option>
            {missingInspector && <option value={project.inspectorId!}>{project.inspectorName}</option>}
            {options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
        <label className="block"><span className="label">Status</span>
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value as OutsourceProjectStatus)}>
            {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_NAMES[s]}</option>)}
          </select></label>
        <label className="block"><span className="label">Number of items (optional)</span>
          <input inputMode="numeric" className="input tabular-nums" aria-invalid={items === undefined} value={plannedItems} onChange={(e) => setPlannedItems(e.target.value)} /></label>
        <label className="block"><span className="label">Estimated weight, kg (optional)</span>
          <input inputMode="decimal" className="input tabular-nums" aria-invalid={kg === undefined} value={weight} onChange={(e) => setWeight(e.target.value)} /></label>
      </div>
      <fieldset>
        <legend className="label">Processes</legend>
        <div className="flex flex-wrap gap-2">
          {OUTSOURCE_PROCESSES.map((p) => <label key={p} className={cn('inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm ring-1 ring-inset',
            processes.includes(p) ? 'bg-brand-50 font-semibold text-brand-800 ring-brand-300 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/40' : 'ring-slate-300 dark:ring-slate-700')}>
            <input type="checkbox" className="h-4 w-4" checked={processes.includes(p)} onChange={() => toggle(p)} />{OUTSOURCE_PROCESS_NAMES[p]}
          </label>)}
        </div>
      </fieldset>
      <label className="block"><span className="label">Notes</span><textarea dir="auto" rows={2} maxLength={4000} className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
    </div>
  </Modal>
}

export function ItemDialog({ projectId, item, onClose, onSaved }: { projectId: string; item?: OutsourceItem; onClose: () => void; onSaved?: (i: OutsourceItem) => void }) {
  const { toast } = useApp()
  const save = useSaveOutsourceItem(projectId, item?.id)
  const [submissionId] = useState(() => crypto.randomUUID())
  const [version] = useState(item?.version)
  const [name, setName] = useState(item?.name ?? '')
  const [drawingNo, setDrawingNo] = useState(item?.drawingNo ?? '')
  const [drawingRev, setDrawingRev] = useState(item?.drawingRev ?? '')
  const [total, setTotal] = useState(shown(item?.totalQty))
  const [status, setStatus] = useState<OutsourceItemStatus>(item?.status ?? 'open')
  const [notes, setNotes] = useState(item?.notes ?? '')
  const qty = readCount(total)
  async function submit() {
    if (qty === undefined) return
    try {
      const body = { name: name.trim(), drawingNo: drawingNo.trim(), drawingRev: drawingRev.trim(), totalQty: qty, status, notes: notes.trim() }
      const saved = await save.mutateAsync(item ? { ...body, version: version! } : { ...body, submissionId })
      toast(item ? 'Item saved.' : 'Item added.', 'success')
      onSaved?.(saved)
      onClose()
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not save.', 'error') }
  }
  return <Modal open size="md" title={item ? 'Edit the item' : 'Add an item'} icon={<Package className="h-5 w-5" />} onClose={onClose} footer={<>
    <Button variant="ghost" onClick={onClose}>Cancel</Button>
    <Button variant="primary" disabled={qty === undefined || save.isPending} onClick={() => void submit()}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Save</Button>
  </>}>
    <div className="space-y-3">
      <p className="text-xs text-muted">Nothing here is required: fill in what you know.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2"><span className="label">Item name</span><input dir="auto" className="input" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
        <label className="block"><span className="label">Drawing number</span><input dir="ltr" className="input" maxLength={200} value={drawingNo} onChange={(e) => setDrawingNo(e.target.value)} /></label>
        <label className="block"><span className="label">Drawing version</span><input dir="ltr" className="input" maxLength={40} value={drawingRev} placeholder="A, 01, R2…" onChange={(e) => setDrawingRev(e.target.value)} /></label>
        <label className="block"><span className="label">Total quantity</span><input inputMode="numeric" className="input tabular-nums" aria-invalid={qty === undefined} value={total} onChange={(e) => setTotal(e.target.value)} /></label>
        <div><span className="label">Status</span>
          <Choice label="Status" value={status} options={ITEM_STATUSES.map((s) => ({ value: s, label: ITEM_STATUS_NAMES[s] }))} tones={{ open: 'green', hold: 'amber', closed: 'neutral' }}
            onChange={(v) => v && setStatus(v)} /></div>
      </div>
      <label className="block"><span className="label">Notes</span><textarea dir="auto" rows={2} maxLength={4000} className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
    </div>
  </Modal>
}

export const DECISION_TONE: Record<keyof DecisionCounts, string> = {
  accepted: 'text-success-700 dark:text-success-400', rejected: 'text-danger-700 dark:text-danger-400', hold: 'text-warning-800 dark:text-warning-400', concession: 'text-violet-700 dark:text-violet-300',
}

interface Pending { id: string; fileName: string; contentType: string; file: File }

export function InspectionDialog({ itemId, itemName, projectProcesses, totalQty, visits, inspection, today, onClose }: {
  itemId: string
  itemName: string
  projectProcesses: OutsourceProcess[]
  totalQty: number | null
  /** The item's visits so far: with this one, a stage may pass the item's quantity. */
  visits: OutsourceInspection[]
  inspection?: OutsourceInspection
  today: string
  onClose: () => void
}) {
  const { toast } = useApp()
  const save = useSaveOutsourceInspection(itemId, inspection?.id)
  const invalidate = useInvalidateOutsource()
  const [submissionId] = useState(() => crypto.randomUUID())
  const [version] = useState(inspection?.version)
  const [inspectedOn, setInspectedOn] = useState(inspection?.inspectedOn ?? today)
  const first = projectProcesses.length === 1 ? projectProcesses[0] : null
  const [process, setProcess] = useState<OutsourceProcess | null>(inspection?.process ?? first)
  const [inspected, setInspected] = useState(shown(inspection?.inspected))
  const [counts, setCounts] = useState<Record<keyof DecisionCounts, string>>({
    accepted: shown(inspection?.counts.accepted), rejected: shown(inspection?.counts.rejected), hold: shown(inspection?.counts.hold), concession: shown(inspection?.counts.concession),
  })
  const [concessionBy, setConcessionBy] = useState(inspection?.concessionBy ?? '')
  const [notes, setNotes] = useState(inspection?.notes ?? '')
  const [pending, setPending] = useState<Pending[]>([])
  const [saving, setSaving] = useState(false)
  // The project's own processes first, then the rest.
  const order = [...projectProcesses, ...OUTSOURCE_PROCESSES.filter((p) => !projectProcesses.includes(p))]
  const total = readCount(inspected)
  const read = Object.fromEntries(DECISIONS.map((d) => [d, readCount(counts[d])])) as Record<keyof DecisionCounts, number | null | undefined>
  const badNumber = total === undefined || DECISIONS.some((d) => read[d] === undefined)
  const values: DecisionCounts = { accepted: read.accepted ?? 0, rejected: read.rejected ?? 0, hold: read.hold ?? 0, concession: read.concession ?? 0 }
  const sum = decisionTotal(values)
  const problem = badNumber ? 'Each figure is a whole number.' : total ? inspectionProblem({ inspected: total, counts: values, concessionBy }) : null
  const left = total ? total - sum : 0
  // Every visit to a stage counts as other pieces, so past the item's quantity something was likely counted twice: said, never refused.
  const stageTotal = (total ?? 0) + visits.filter((v) => v.process === process && v.id !== inspection?.id).reduce((sum, v) => sum + v.inspected, 0)
  const over = process && total ? overQuantity(stageTotal, totalQty) : 0
  const ready = !!process && !!inspectedOn && !!total && !problem
  const draftVisit = { inspectedOn, process, inspected: total, counts: values, concessionBy: values.concession > 0 ? concessionBy.trim() : '', notes: notes.trim() }
  async function submit(changes: Record<string, unknown> = {}) {
    const proposed = Object.keys(changes).length > 0
    const visit = { ...draftVisit, ...changes }
    if (saving || !visit.process || !visit.inspected || (!proposed && !ready)) return
    setSaving(true)
    try {
      const body = { ...visit, process: visit.process, inspected: visit.inspected }
      const saved = await save.mutateAsync(inspection ? { ...body, version: version! } : { ...body, submissionId })
      let failed = 0
      for (const p of pending) {
        try { await uploadOutsourceFile(saved.id, p.file) } catch { failed++ }
      }
      if (pending.length) await invalidate()
      if (failed) toast(`Inspection saved, but ${failed} file${failed > 1 ? 's' : ''} could not be attached: add ${failed > 1 ? 'them' : 'it'} again on the visit.`, 'error')
      else toast('Inspection saved.', 'success')
      onClose()
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not save.', 'error') }
    finally { setSaving(false) }
  }
  const room = OUTSOURCE_MAX_FILES - (inspection?.files.length ?? 0) - pending.length
  return <Modal open size="lg" title={`${inspection ? 'Edit the inspection' : 'New inspection'} — ${itemName}`} icon={<ClipboardCheck className="h-5 w-5" />} onClose={onClose} footer={<>
    <Button variant="ghost" onClick={onClose}>Cancel</Button>
    <Button variant="primary" disabled={!ready || saving} onClick={() => void submit()}>{saving && <Loader2 className="h-4 w-4 animate-spin" />}Save</Button>
  </>}>
    <FormAssistant page="outsource" ids={{ itemId, visit: inspection?.id ?? submissionId }} values={draftVisit} disabled={badNumber || saving} apply={submit} />
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">Inspection date</span><input type="date" className="input" value={inspectedOn} max={today} onChange={(e) => setInspectedOn(e.target.value)} /></label>
        <label className="block"><span className="label">Quantity inspected</span>
          <input inputMode="numeric" className="input tabular-nums" aria-invalid={total === undefined} value={inspected} onChange={(e) => setInspected(e.target.value)} /></label>
      </div>
      <div><span className="label">Process</span>
        <Choice label="Process" value={process} options={order.map((p) => ({ value: p, label: OUTSOURCE_PROCESS_NAMES[p] }))} onChange={setProcess} /></div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {DECISIONS.map((d) => <label key={d} className="block"><span className={cn('label', DECISION_TONE[d])}>{DECISION_NAMES[d]}</span>
          <input inputMode="numeric" className="input tabular-nums" placeholder="0" aria-invalid={read[d] === undefined} value={counts[d]} onChange={(e) => setCounts({ ...counts, [d]: e.target.value })} /></label>)}
      </div>
      <p role="status" className={cn('rounded-xl px-3 py-2 text-sm', problem && total ? 'bg-warning-50 text-warning-900 dark:bg-warning-500/10 dark:text-warning-300' : 'bg-slate-50 dark:bg-slate-800/60')}>
        <span className="tabular-nums">Total <b>{sum.toLocaleString()}</b>{total ? <> of <b>{total.toLocaleString()}</b> inspected</> : ''}</span>
        {total && !badNumber && left > 0 && <span className="ms-2">— {left.toLocaleString()} still to decide</span>}
        {total && !badNumber && left < 0 && <span className="ms-2">— {(-left).toLocaleString()} too many</span>}
        {total && !problem && <span className="ms-2 font-semibold text-success-700 dark:text-success-400">✓ Adds up</span>}
        {badNumber && <span className="ms-2">Each figure is a whole number.</span>}
      </p>
      {process && over > 0 && <p role="status" className="rounded-xl bg-warning-50 px-3 py-2 text-sm text-warning-900 dark:bg-warning-500/10 dark:text-warning-300">
        With this visit {OUTSOURCE_PROCESS_NAMES[process]} comes to {stageTotal.toLocaleString()} pieces, but the item has {totalQty!.toLocaleString()}. Each visit counts as other pieces: for a repaired piece, change its decision on its first visit instead. You can still save.
      </p>}
      {values.concession > 0 && <label className="block"><span className="label">Concession given by</span>
        <input dir="auto" className="input" maxLength={200} value={concessionBy} aria-invalid={!concessionBy.trim()} placeholder="Who approved the concession" onChange={(e) => setConcessionBy(e.target.value)} /></label>}
      <label className="block"><span className="label">Notes</span><textarea dir="auto" rows={2} maxLength={4000} className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      <EvidenceBox<Pending> camera label={inspection ? 'Add files and photos (the visit’s saved files are on its card)' : 'Files and photos'} files={pending}
        onOpen={(p) => { const url = URL.createObjectURL(p.file); window.open(url, '_blank'); setTimeout(() => URL.revokeObjectURL(url), 60_000) }}
        onRemove={async (p) => setPending((list) => list.filter((x) => x.id !== p.id))}
        onAdd={room > 0 ? async (file) => setPending((list) => [...list, { id: crypto.randomUUID(), fileName: file.name, contentType: file.type, file }]) : undefined} />
    </div>
  </Modal>
}
