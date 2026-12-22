// ============================================================================
// §20 — The changes to records the assistant drafted from the chat, each as
// what it was and what it becomes. Apply saves one by the record's own route,
// as its screen would: the person's permission, the version it was drafted on
// and the audit log all hold. Nothing is saved until then.
// ============================================================================

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowRight, ExternalLink, Loader2 } from 'lucide-react'
import type { RecordProposal } from '@qc/shared/ai'
import { Button } from '@/components/ui'
import { api } from '@/lib/api'
import { useApp } from '@/store/AppContext'
import { useAi } from './AiAssistantProvider'

const KIND_NAMES: Record<string, string> = {
  'receiving-decision': 'Receiving decision', 'receiving-note': 'Delivery note', 'outsource-inspection': 'Outsource inspection', 'calibration-item': 'Instrument',
  ncr: 'NCR', 'customer-complaint': 'Customer complaint', concession: 'Concession', 'inspection-hold': 'Inspection Hold',
}

export function RecordProposals() {
  const { recordProposals: proposals, settleProposal } = useAi()
  const qc = useQueryClient()
  const { toast } = useApp()
  const [busy, setBusy] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  if (!proposals.length) return null

  async function apply(list: readonly RecordProposal[]) {
    let saved = 0
    for (const p of list) {
      setBusy(p.id)
      try {
        await api(p.path, { method: p.method, body: p.body })
        settleProposal(p.id)
        saved += 1
      } catch (error) {
        setErrors((e) => ({ ...e, [p.id]: error instanceof Error ? error.message : 'Could not save.' }))
      }
    }
    setBusy(null)
    if (saved) {
      toast(saved === 1 && list.length === 1 ? `${list[0].title}: saved.` : `${saved} of ${list.length} changes saved.`, 'success')
      // Any screen behind the chat may show the record: what is drawn is read again.
      void qc.invalidateQueries()
    }
  }

  return <section aria-label="Drafted changes" className="m-2 max-h-[45vh] shrink-0 space-y-2 overflow-auto rounded-xl border border-amber-400 bg-white p-3 text-sm dark:bg-slate-900">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-semibold">{proposals.length === 1 ? 'A change to review' : `${proposals.length} changes to review`} <span className="font-normal text-muted">· nothing is saved until you apply it</span></p>
      {proposals.length > 1 && <Button variant="primary" disabled={!!busy} onClick={() => void apply(proposals)}>Apply all {proposals.length}</Button>}
    </div>
    <ul className="space-y-2">{proposals.map((p) => <li key={p.id} className="space-y-2 rounded-lg border border-slate-200 p-2.5 dark:border-slate-700">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0"><span className="block text-xs text-muted">{KIND_NAMES[p.kind] ?? 'Record'}</span><strong dir="auto" className="break-words">{p.title}</strong></p>
        <Link to={p.link} className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-300 touch:min-h-[44px]"><ExternalLink className="h-3.5 w-3.5" aria-hidden />Open</Link>
      </div>
      <dl className="space-y-1.5">{p.rows.map((r) => <div key={r.label}>
        <dt className="text-xs text-muted">{r.label}</dt>
        <dd className="flex flex-wrap items-center gap-x-2 break-words">
          <span dir="auto" className="min-w-0 whitespace-pre-wrap text-muted line-through"><span className="sr-only">Was </span>{r.before}</span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
          <span dir="auto" className="min-w-0 whitespace-pre-wrap font-semibold"><span className="sr-only">Becomes </span>{r.after}</span>
        </dd>
      </div>)}</dl>
      {errors[p.id] && <p role="alert" className="text-danger-600 dark:text-danger-400">{errors[p.id]} <span className="text-muted">Ask the assistant to draft it again if the record changed meanwhile.</span></p>}
      <div className="flex gap-2">
        <Button variant="primary" disabled={!!busy} onClick={() => void apply([p])}>{busy === p.id && <Loader2 className="h-4 w-4 animate-spin" />}Apply</Button>
        <Button disabled={!!busy} onClick={() => settleProposal(p.id)}>Discard</Button>
      </div>
    </li>)}</ul>
  </section>
}
