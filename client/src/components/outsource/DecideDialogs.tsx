// ============================================================================
// §31 — A visit's held (or rejected) pieces given another decision, and an
// item opened, held or closed: each on its own small form with why it
// changes, so the visit's date, process and quantity stay as recorded. Some
// of the pieces may be decided and the rest left as they are.
// ============================================================================

import { useState, type FormEvent } from 'react'
import { Loader2, PauseCircle } from 'lucide-react'
import {
  DECISION_NAMES, ITEM_STATUSES, ITEM_STATUS_NAMES, OUTSOURCE_PROCESS_NAMES, nextDecisions, redecide,
  type DecisionCounts, type OutsourceItemStatus, type OutsourceProcess, type RedecidableDecision,
} from '@qc/shared/outsource'
import { Button, Modal } from '@/components/ui'
import { Segmented } from '@/components/ui/PageShell'
import { Choice, supDay } from '@/components/suppliers/common'
import { useDecideOutsource, useSetOutsourceItemStatus } from '@/services/outsource'
import { useApp } from '@/store/AppContext'
import { cn } from '@/lib/utils'
import { DECISION_TONE, readCount } from './OutsourceDialogs'

/** What the form needs of a visit: from its card, or from the On hold & rejected list. */
export interface DecidableVisit {
  id: string
  version: number
  counts: DecisionCounts
  concessionBy: string
  inspectedOn: string | null
  process: OutsourceProcess | null
}

const pieces = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'piece' : 'pieces'}`

export function DecideDialog({ visit: opened, itemName, from: first, onClose }: { visit: DecidableVisit; itemName: string; from: RedecidableDecision; onClose: () => void }) {
  const { toast } = useApp()
  const decide = useDecideOutsource()
  // The visit as it was when the form opened: a refetch after someone else's save must not let this form overwrite it.
  const [visit] = useState(opened)
  const [from, setFrom] = useState(first)
  const [typed, setTyped] = useState<Partial<Record<keyof DecisionCounts, string>>>({})
  const [concessionBy, setConcessionBy] = useState(visit.concessionBy)
  const [reason, setReason] = useState('')
  const held = visit.counts[from]
  const targets = nextDecisions(from)
  const read = targets.map((d) => [d, readCount(typed[d] ?? '')] as const)
  const bad = read.some(([, n]) => n === undefined)
  const to: Partial<DecisionCounts> = Object.fromEntries(read.map(([d, n]) => [d, n ?? 0]))
  const moved = read.reduce((sum, [, n]) => sum + (n ?? 0), 0)
  const left = held - moved
  const result = redecide(visit.counts, { from, to, concessionBy, reason })
  const problem = bad ? 'Each figure is a whole number.' : 'error' in result ? result.error : ''
  const state = from === 'hold' ? 'on hold' : 'rejected'

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (problem || decide.isPending) return
    try {
      await decide.mutateAsync({ id: visit.id, version: visit.version, from, to, concessionBy: to.concession ? concessionBy.trim() : '', reason: reason.trim() })
      toast(`${read.filter(([, n]) => n).map(([d, n]) => `${DECISION_NAMES[d]} ${n!.toLocaleString()}`).join(', ')}. The change is in History.`, 'success')
      onClose()
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not save.', 'error') }
  }

  return <Modal open size="lg" title={`${from === 'hold' ? 'Decide the Hold' : 'Change the rejection'} — ${itemName}`} icon={<PauseCircle className="h-5 w-5" />} onClose={() => { if (!decide.isPending) onClose() }} footer={<>
    <Button type="button" variant="ghost" disabled={decide.isPending} onClick={onClose}>Cancel</Button>
    <Button type="submit" form="outsource-decide" variant="primary" disabled={!!problem || decide.isPending}>{decide.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Save decision</Button>
  </>}>
    <form id="outsource-decide" onSubmit={(e) => void submit(e)} className="space-y-4">
      {visit.counts.hold > 0 && visit.counts.rejected > 0 && <Segmented value={from} onChange={(v) => { setFrom(v); setTyped({}) }} label="Pieces to decide"
        options={[{ value: 'hold', label: `On hold (${visit.counts.hold.toLocaleString()})` }, { value: 'rejected', label: `Rejected (${visit.counts.rejected.toLocaleString()})` }]} />}
      <p className="text-sm"><b className={cn('tabular-nums', DECISION_TONE[from])}>{pieces(held)} {state}</b>
        {visit.process && <span className="text-muted"> · {OUTSOURCE_PROCESS_NAMES[visit.process]}, visit of {supDay(visit.inspectedOn)}</span>}</p>
      <fieldset disabled={decide.isPending} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          {targets.map((d) => <div key={d}>
            <label className="block"><span className={cn('label', DECISION_TONE[d])}>{d === 'hold' ? 'Back on hold' : DECISION_NAMES[d]}</span>
              <input inputMode="numeric" className="input tabular-nums" placeholder="0" aria-invalid={readCount(typed[d] ?? '') === undefined} value={typed[d] ?? ''} onChange={(e) => setTyped({ ...typed, [d]: e.target.value })} /></label>
            <button type="button" className="mt-1 min-h-8 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300 touch:min-h-11" aria-label={`All ${held.toLocaleString()} ${d === 'hold' ? 'back on hold' : DECISION_NAMES[d].toLowerCase()}`} onClick={() => setTyped({ [d]: String(held) })}>All {held.toLocaleString()}</button>
          </div>)}
        </div>
        {!bad && moved > 0 && <p role="status" className={cn('rounded-xl px-3 py-2 text-sm', left < 0 ? 'bg-warning-50 text-warning-900 dark:bg-warning-500/10 dark:text-warning-300' : 'bg-slate-50 dark:bg-slate-800/60')}>
          {left < 0 ? `${pieces(-left)} too many` : left ? `${pieces(left)} ${left === 1 ? 'stays' : 'stay'} ${state}` : 'Every piece decided'}</p>}
        {(to.concession ?? 0) > 0 && <label className="block"><span className="label">Concession given by</span>
          <input dir="auto" className="input" maxLength={200} value={concessionBy} placeholder="Who approved the concession" onChange={(e) => setConcessionBy(e.target.value)} /></label>}
        <label className="block"><span className="label">Why the decision changes</span>
          <textarea dir="auto" rows={3} maxLength={2000} className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        {moved > 0 && left >= 0 && problem && <p role="alert" className="text-sm text-danger-600 dark:text-danger-400">{problem}</p>}
      </fieldset>
    </form>
  </Modal>
}

export function ItemStatusDialog({ item: opened, itemName, onClose }: { item: { id: string; version: number; status: OutsourceItemStatus }; itemName: string; onClose: () => void }) {
  const { toast } = useApp()
  const save = useSetOutsourceItemStatus()
  const [item] = useState(opened)
  const [status, setStatus] = useState<OutsourceItemStatus | null>(null)
  const [reason, setReason] = useState('')
  const ready = !!status && !!reason.trim() && !save.isPending
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready || !status) return
    try {
      await save.mutateAsync({ id: item.id, version: item.version, status, reason: reason.trim() })
      toast(`The item is now ${ITEM_STATUS_NAMES[status]}.`, 'success')
      onClose()
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not save.', 'error') }
  }
  return <Modal open size="md" title={`Change the status — ${itemName}`} icon={<PauseCircle className="h-5 w-5" />} onClose={() => { if (!save.isPending) onClose() }} footer={<>
    <Button type="button" variant="ghost" disabled={save.isPending} onClick={onClose}>Cancel</Button>
    <Button type="submit" form="outsource-status" variant="primary" disabled={!ready}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Save</Button>
  </>}>
    <form id="outsource-status" onSubmit={(e) => void submit(e)} className="space-y-4">
      <p className="text-sm text-muted">The item is {ITEM_STATUS_NAMES[item.status]} now.</p>
      <div><span className="label">New status</span>
        <Choice label="New status" value={status} options={ITEM_STATUSES.filter((s) => s !== item.status).map((s) => ({ value: s, label: ITEM_STATUS_NAMES[s] }))} tones={{ open: 'green', hold: 'amber', closed: 'neutral' }} onChange={setStatus} /></div>
      <label className="block"><span className="label">Why it changes</span>
        <textarea dir="auto" rows={3} maxLength={2000} className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
    </form>
  </Modal>
}
