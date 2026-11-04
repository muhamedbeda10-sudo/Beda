// ============================================================================
// §28 — A pre-assessment opened by quality (F-QHSE-0.13-05): while it is with
// the supplier, its answers as the supplier leaves them (quality may enter a
// paper questionnaire for it, and send it, under the portal's checks); once
// sent, each answer read with its details and evidence and evaluated,
// Accepted or Rejected, with remarks; the grade worked out as it goes, and
// completed. Saved as it is written.
// ============================================================================

import { useMemo, useState } from 'react'
import { CheckCheck, ClipboardCheck, Loader2, RefreshCw, RotateCcw, Save, Send, Trash2 } from 'lucide-react'
import {
  PRE_EVALUATIONS, PRE_RESPONSES, PRE_RESPONSE_LABELS, PRE_PASS, SUPPLIER_PERMISSIONS,
  preAssessmentScore, preMissing, weightOf, type Assessment, type PreQuestionnaire, type PreAnswer, type PreAnswers, type PreHeader,
} from '@qc/shared/suppliers'
import { Badge, Button, Modal } from '@/components/ui'
import { formatDateTime } from '@/lib/utils'
import { deleteSupplierFile, supplierFilePath, uploadAssessmentFile, useDeleteAssessment, useQuestionnaire } from '@/services/suppliers'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'
import { Choice, EvidenceBox, GradeBadge, openAppFile, pct } from './common'
import { SupplierInfoFields } from './SupplierDialog'
import { useAssessmentEditor } from './useAssessmentEditor'

const EMPTY: PreAnswer = { response: null, details: '', evaluation: null, remarks: '' }
const STATUS_WORDS = { open: 'With the supplier', submitted: 'Sent — to evaluate', completed: 'Completed' } as const
const WHAT = { response: 'a response', details: 'the details', file: 'the evidence' } as const

/** The form, once the questions it asks are known (its version, or the built-in form). */
export function PreAssessmentForm({ assessment, onClose }: { assessment: Assessment; onClose: () => void }) {
  const qn = useQuestionnaire('pre', assessment.questionnaireId)
  if (!qn) return <Modal open size="xl" title="Pre-assessment" onClose={onClose}><p className="flex items-center justify-center gap-2 py-10 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading the questions…</p></Modal>
  return <PreAssessmentFormOf assessment={assessment} qn={qn} onClose={onClose} />
}

function PreAssessmentFormOf({ assessment, qn, onClose }: { assessment: Assessment; qn: PreQuestionnaire; onClose: () => void }) {
  const { can } = useAuth()
  const { toast } = useApp()
  const remove = useDeleteAssessment()
  const canRecord = can(SUPPLIER_PERMISSIONS.record)
  const canSetup = can(SUPPLIER_PERMISSIONS.setup)
  const ed = useAssessmentEditor(assessment, canRecord && assessment.status !== 'completed')
  const { draft, status } = ed
  const answers = draft.answers as PreAnswers
  const header = draft.header as Partial<PreHeader>
  const [confirmDelete, setConfirmDelete] = useState(false)
  const locked = status === 'completed' || !canRecord
  const evaluating = status !== 'open'
  const score = useMemo(() => preAssessmentScore(answers, qn), [answers, qn])
  const files = assessment.files
  const counts = useMemo(() => Object.fromEntries(qn.questions.map((q) => [q.id, files.filter((f) => f.questionId === q.id).length])), [files, qn])
  const missing = useMemo(() => preMissing(answers, counts, qn), [answers, counts, qn])
  const unevaluated = qn.questions.filter((q) => !answers[q.id]?.evaluation).length

  const setAnswer = (id: string, patch: Partial<PreAnswer>) => ed.change((d) => ({ answers: { ...(d.answers as PreAnswers), [id]: { ...EMPTY, ...(d.answers as PreAnswers)[id], ...patch } } }))
  const setHeader = (patch: Partial<PreHeader>) => ed.change((d) => ({ header: { ...d.header, ...patch } }))
  const open = (id: string) => openAppFile(supplierFilePath(id)).catch(() => toast('The file could not be opened.', 'error'))
  const add = (questionId: string) => async (file: File) => { await uploadAssessmentFile(assessment.id, file, questionId); await ed.invalidate() }
  const drop = async (f: { id: string }) => { await deleteSupplierFile(f.id); await ed.invalidate() }

  async function step(which: 'submit' | 'complete' | 'reopen') {
    const a = await ed.run(which)
    if (a) toast(which === 'submit' ? 'Sent: the answers are ready to evaluate.' : which === 'complete' ? `Completed: grade ${a.grade} — ${a.accepted ? 'approved' : 'not approved'}.` : 'Reopened.', 'success')
  }
  function acceptAnswered() {
    ed.change((d) => {
      const next: PreAnswers = { ...(d.answers as PreAnswers) }
      for (const q of qn.questions) {
        const a = next[q.id]
        if (a?.response && !a.evaluation) next[q.id] = { ...a, evaluation: a.response === 'no' ? 'rejected' : 'accepted' }
      }
      return { answers: next }
    })
  }
  async function del() {
    try { await remove.mutateAsync(assessment.id); toast('Pre-assessment deleted.', 'success'); onClose() } catch (error) { toast(error instanceof Error ? error.message : 'Could not delete.', 'error') }
  }

  return <Modal open size="xl" onClose={onClose} icon={<ClipboardCheck className="h-5 w-5" />}
    title={<span className="flex flex-wrap items-center gap-2">Pre-assessment — {assessment.supplierName} <Badge tone={status === 'completed' ? 'green' : status === 'submitted' ? 'amber' : 'blue'}>{STATUS_WORDS[status]}</Badge></span>}
    footer={<>
      {canSetup && <Button variant="ghost" className="mr-auto text-danger-700 dark:text-danger-400" onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" />Delete</Button>}
      {!locked && <span className="text-xs text-muted" aria-live="polite">{ed.saving ? 'Saving…' : ed.stalled ? 'Not saved' : ed.dirty ? 'Unsaved changes' : 'Saved'}</span>}
      {!locked && ed.stalled && <Button onClick={() => void ed.reloadLatest()}><RefreshCw className="h-4 w-4" />Load the latest</Button>}
      {!locked && <Button disabled={!ed.dirty || ed.busy} onClick={() => void ed.persist()}><Save className="h-4 w-4" />Save</Button>}
      {!locked && status === 'open' && <Button variant="primary" disabled={ed.busy || missing.length > 0} title={missing.length ? `${missing.length} answers still need a response, details or evidence` : undefined}
        onClick={() => void step('submit')}><Send className="h-4 w-4" />Send for the supplier</Button>}
      {!locked && status === 'submitted' && <Button variant="primary" disabled={ed.busy || unevaluated > 0} title={unevaluated ? `${unevaluated} answers to evaluate` : undefined}
        onClick={() => void step('complete')}>{ed.stepping ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCheck className="h-4 w-4" />}{unevaluated ? `Complete (${unevaluated} left)` : `Complete — grade ${score.grade}`}</Button>}
      {status === 'completed' && canSetup && <Button onClick={() => void step('reopen')} disabled={ed.busy}><RotateCcw className="h-4 w-4" />Reopen</Button>}
    </>}>
    <div className="space-y-4">
      {/* Where it stands: the supplier's own score, quality's, by section, and the grade they give. */}
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60"><span className="block text-xs font-semibold uppercase tracking-wide text-muted">Answered</span>
          <span className="text-xl font-bold tabular-nums">{score.answered} / {score.total}</span>
          <span className="block text-xs text-muted">{status === 'open' ? (missing.length ? `${missing.length} still owed` : 'Ready to send') : assessment.submittedAt ? `Sent ${formatDateTime(assessment.submittedAt)} by ${assessment.submittedBy}` : ''}</span></div>
        <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60"><span className="block text-xs font-semibold uppercase tracking-wide text-muted">Supplier self-assessment</span>
          <span className="text-xl font-bold tabular-nums">{pct(score.supplierScore)}</span><span className="block text-xs text-muted">Yes or not applicable</span></div>
        <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60"><span className="block text-xs font-semibold uppercase tracking-wide text-muted">Link Misr evaluation</span>
          <span className="flex flex-wrap items-center gap-2 text-xl font-bold tabular-nums">{pct(score.score)} {status === 'completed' ? <GradeBadge grade={assessment.grade} /> : evaluating && !unevaluated ? <GradeBadge grade={score.grade} /> : null}</span>
          <span className="block text-xs text-muted">A from {PRE_PASS.A * 100} %, B from {PRE_PASS.B * 100} %, C not approved</span></div>
      </div>
      <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm">
        <thead className="text-xs text-muted"><tr><th scope="col" className="py-1 text-start">Section (50 % each)</th><th scope="col" className="text-end">Supplier: Yes / N/A</th><th scope="col" className="text-end">Accepted</th><th scope="col" className="text-end">Rejected</th><th scope="col" className="text-end">Result</th></tr></thead>
        <tbody>{score.sections.map((s) => <tr key={s.section} className="border-t border-slate-100 dark:border-slate-800">
          <td className="py-1.5 pe-2">{(qn.sections.find((x) => x.id === s.section)?.en ?? '')}</td><td className="text-end tabular-nums">{s.supplierCount} / {s.total}</td>
          <td className="text-end tabular-nums">{s.accepted}</td><td className="text-end tabular-nums">{s.rejected}</td><td className="text-end font-semibold tabular-nums">{pct(s.result)}</td>
        </tr>)}</tbody>
      </table></div>

      <details className="rounded-xl ring-1 ring-slate-200 dark:ring-slate-800">
        <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Supplier information (as the supplier gave it)</summary>
        <div className="px-3 pb-3"><SupplierInfoFields info={draft.info} onChange={(info) => ed.change({ info })} disabled={locked || status !== 'open'} bilingual /></div>
      </details>

      {evaluating && !locked && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-blue-50 px-3 py-2 text-sm dark:bg-blue-500/10">
        <span>Evaluate each answer: Accepted or Rejected. {unevaluated ? `${unevaluated} left.` : 'All evaluated.'}</span>
        {unevaluated > 0 && <Button className="h-8 text-xs" onClick={acceptAnswered}><CheckCheck className="h-4 w-4" />Accept Yes and N/A, reject No (the rest)</Button>}
      </div>}

      {qn.sections.map((s) => <section key={s.id} className="space-y-2">
        <h3 className="text-sm font-bold">Section {s.id}: {s.en}<span dir="rtl" className="block font-normal text-muted sm:mx-2 sm:inline">{s.ar}</span></h3>
        {qn.questions.filter((q) => q.section === s.id).map((q) => {
          const a = { ...EMPTY, ...answers[q.id] }
          const needs = q.need && a.response === q.need.when ? q.need : null
          const owed = missing.filter((m) => m.questionId === q.id && m.what !== 'response')
          return <div key={q.id} className="rounded-xl p-3 ring-1 ring-slate-200 dark:ring-slate-800">
            <p className="text-sm font-medium"><span className="me-1 text-muted">{s.id}.{q.no}</span>{q.en}</p>
            <p dir="rtl" className="text-sm text-muted">{q.ar}</p>
            <div className="mt-2 grid gap-3 lg:grid-cols-2">
              <div className="space-y-2">
                <span className="label">Supplier’s response</span>
                <Choice label={`Response to ${s.id}.${q.no}`} value={a.response} disabled={locked} options={PRE_RESPONSES.map((r) => ({ value: r, label: PRE_RESPONSE_LABELS[r].en }))}
                  tones={{ yes: 'green', no: 'red', na: 'neutral' }} onChange={(v) => setAnswer(q.id, { response: v })} />
                {(needs?.details || a.details) && <label className="block"><span className="label">{needs?.details ? `Required: ${needs.details.en}` : 'Details'}</span>
                  <textarea dir="auto" rows={2} maxLength={4000} disabled={locked} className="input" value={a.details} onChange={(e) => setAnswer(q.id, { details: e.target.value })} /></label>}
                {(q.need?.file || counts[q.id] > 0) && <EvidenceBox files={files.filter((f) => f.questionId === q.id)} required={needs?.file?.en} label="Evidence"
                  disabled={locked} onOpen={(f) => open(f.id)} onAdd={add(q.id)} onRemove={drop} />}
                {status === 'open' && owed.length > 0 && <p className="text-xs text-warning-800 dark:text-warning-300">Still owed: {owed.map((m) => WHAT[m.what]).join(', ')}</p>}
              </div>
              {evaluating && <div className="space-y-2 rounded-lg bg-slate-50 p-2 dark:bg-slate-800/50">
                <span className="label">Link Misr evaluation</span>
                <Choice label={`Evaluation of ${s.id}.${q.no}`} value={a.evaluation} disabled={locked} options={PRE_EVALUATIONS.map((v) => ({ value: v, label: v === 'accepted' ? 'Accepted' : 'Rejected' }))}
                  tones={{ accepted: 'green', rejected: 'red' }} onChange={(v) => setAnswer(q.id, { evaluation: v })} />
                <input dir="auto" className="input" placeholder="Remarks" maxLength={4000} disabled={locked} value={a.remarks} onChange={(e) => setAnswer(q.id, { remarks: e.target.value })} aria-label={`Remarks on ${s.id}.${q.no}`} />
              </div>}
            </div>
          </div>
        })}
      </section>)}

      {(files.some((f) => !f.questionId) || !locked) && <div><span className="label">Other documents</span>
        <EvidenceBox files={files.filter((f) => !f.questionId)} disabled={locked} onOpen={(f) => open(f.id)} onAdd={add('')} onRemove={drop} /></div>}

      {evaluating && <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">Evaluated by — name</span><input dir="auto" className="input" disabled={locked} value={header.evaluatorName ?? ''} onChange={(e) => setHeader({ evaluatorName: e.target.value })} /></label>
        <label className="block"><span className="label">Title</span><input dir="auto" className="input" disabled={locked} value={header.evaluatorTitle ?? ''} onChange={(e) => setHeader({ evaluatorTitle: e.target.value })} /></label>
        <label className="block"><span className="label">Second evaluator — name</span><input dir="auto" className="input" disabled={locked} value={header.secondEvaluatorName ?? ''} onChange={(e) => setHeader({ secondEvaluatorName: e.target.value })} /></label>
        <label className="block"><span className="label">Title</span><input dir="auto" className="input" disabled={locked} value={header.secondEvaluatorTitle ?? ''} onChange={(e) => setHeader({ secondEvaluatorTitle: e.target.value })} /></label>
        <label className="block sm:col-span-2"><span className="label">General remarks</span><textarea dir="auto" rows={2} maxLength={4000} className="input" disabled={locked} value={draft.remarks} onChange={(e) => ed.change({ remarks: e.target.value })} /></label>
      </div>}
      {status === 'completed' && assessment.completedAt && <p className="text-sm">Completed {formatDateTime(assessment.completedAt)} by {assessment.completedByName}: {pct(assessment.score)} <GradeBadge grade={assessment.grade} /></p>}
    </div>
    {confirmDelete && <Modal open size="sm" title="Delete this pre-assessment?" onClose={() => setConfirmDelete(false)} footer={<><Button onClick={() => setConfirmDelete(false)}>Keep it</Button>
      <Button variant="danger" disabled={remove.isPending} onClick={() => void del()}>Delete</Button></>}>
      <p className="text-sm">Its link stops working, and the supplier goes back to where its earlier evaluations put it. The audit log keeps that it was deleted, and by whom.</p>
    </Modal>}
  </Modal>
}
