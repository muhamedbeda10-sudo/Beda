// ============================================================================
// §28 — The audit checklist filled on site (F-QHSE-13-03): the visit's
// header, each of the 50 items answered Yes, N/A or No with remarks and its
// evidence photographed there and then (or a document attached), the
// overall evaluation worked out by section as it goes, and completed with
// its grade — A Excellent, B Good, C Poor (not approved). Saved as it is
// written, so a tablet that loses the network loses little.
// ============================================================================

import { useMemo, useState } from 'react'
import { CheckCheck, ClipboardList, Loader2, RefreshCw, RotateCcw, Save, Trash2 } from 'lucide-react'
import {
  AUDIT_ANSWERS, AUDIT_ANSWER_LABELS, AUDIT_PASS, type AuditQuestionnaire, GRADE_LABELS, SUPPLIER_PERMISSIONS,
  auditScore, type Assessment, type AuditAnswer, type AuditAnswers, type AuditHeader,
} from '@qc/shared/suppliers'
import { Badge, Button, Modal } from '@/components/ui'
import { formatDateTime } from '@/lib/utils'
import { deleteSupplierFile, supplierFilePath, uploadAssessmentFile, useDeleteAssessment, useQuestionnaire } from '@/services/suppliers'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'
import { Choice, EvidenceBox, GradeBadge, openAppFile, pct } from './common'
import { useAssessmentEditor } from './useAssessmentEditor'

const EMPTY: AuditAnswer = { answer: null, remarks: '' }
const HEADER_FIELDS: { key: keyof AuditHeader; label: string }[] = [
  { key: 'scope', label: 'Scope' }, { key: 'address', label: 'Address' }, { key: 'contactName', label: 'Contact person' }, { key: 'contactMobile', label: 'Mobile' },
  { key: 'auditor', label: 'Audited by' }, { key: 'auditorTitle', label: 'Title' },
]

/** The checklist, once the questions it asks are known (its version, or the built-in form). */
export function AuditForm({ assessment, onClose }: { assessment: Assessment; onClose: () => void }) {
  const qn = useQuestionnaire('audit', assessment.questionnaireId)
  if (!qn) return <Modal open size="xl" title="Audit" onClose={onClose}><p className="flex items-center justify-center gap-2 py-10 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading the questions…</p></Modal>
  return <AuditFormOf assessment={assessment} qn={qn} onClose={onClose} />
}

function AuditFormOf({ assessment, qn, onClose }: { assessment: Assessment; qn: AuditQuestionnaire; onClose: () => void }) {
  const { can } = useAuth()
  const { toast } = useApp()
  const remove = useDeleteAssessment()
  const canRecord = can(SUPPLIER_PERMISSIONS.record)
  const canSetup = can(SUPPLIER_PERMISSIONS.setup)
  const ed = useAssessmentEditor(assessment, canRecord && assessment.status !== 'completed')
  const { draft, status } = ed
  const answers = draft.answers as AuditAnswers
  const header = draft.header as Partial<AuditHeader>
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [section, setSection] = useState(0)
  const locked = status === 'completed' || !canRecord
  const score = useMemo(() => auditScore(answers, qn), [answers, qn])
  const files = assessment.files
  const left = score.total - score.answered

  const setAnswer = (id: string, patch: Partial<AuditAnswer>) => ed.change((d) => ({ answers: { ...(d.answers as AuditAnswers), [id]: { ...EMPTY, ...(d.answers as AuditAnswers)[id], ...patch } } }))
  const setHeader = (patch: Partial<AuditHeader>) => ed.change((d) => ({ header: { ...d.header, ...patch } }))
  const open = (id: string) => openAppFile(supplierFilePath(id)).catch(() => toast('The file could not be opened.', 'error'))
  const add = (questionId: string) => async (file: File) => { await uploadAssessmentFile(assessment.id, file, questionId); await ed.invalidate() }
  const drop = async (f: { id: string }) => { await deleteSupplierFile(f.id); await ed.invalidate() }

  async function step(which: 'complete' | 'reopen') {
    const a = await ed.run(which)
    if (a) toast(which === 'complete' ? `Audit completed: ${pct(a.score)} — grade ${a.grade} (${a.accepted ? 'approved' : 'not approved'}).` : 'Reopened.', 'success')
  }
  async function del() {
    try { await remove.mutateAsync(assessment.id); toast('Audit deleted.', 'success'); onClose() } catch (error) { toast(error instanceof Error ? error.message : 'Could not delete.', 'error') }
  }
  const sectionLeft = (id: number) => qn.questions.filter((q) => q.section === id && !answers[q.id]?.answer).length

  return <Modal open size="xl" onClose={onClose} icon={<ClipboardList className="h-5 w-5" />}
    title={<span className="flex flex-wrap items-center gap-2">Audit — {assessment.supplierName} <Badge tone={status === 'completed' ? 'green' : 'blue'}>{status === 'completed' ? 'Completed' : 'In progress'}</Badge></span>}
    footer={<>
      {canSetup && <Button variant="ghost" className="mr-auto text-danger-700 dark:text-danger-400" onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" />Delete</Button>}
      {!locked && <span className="text-xs text-muted" aria-live="polite">{ed.saving ? 'Saving…' : ed.stalled ? 'Not saved' : ed.dirty ? 'Unsaved changes' : 'Saved'}</span>}
      {!locked && ed.stalled && <Button onClick={() => void ed.reloadLatest()}><RefreshCw className="h-4 w-4" />Load the latest</Button>}
      {!locked && <Button disabled={!ed.dirty || ed.busy} onClick={() => void ed.persist()}><Save className="h-4 w-4" />Save</Button>}
      {!locked && <Button variant="primary" disabled={ed.busy || left > 0 || !draft.assessedOn} title={left ? `${left} items to answer` : !draft.assessedOn ? 'Give the day of the visit' : undefined}
        onClick={() => void step('complete')}>{ed.stepping ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCheck className="h-4 w-4" />}{left ? `Complete (${left} left)` : `Complete — grade ${score.grade}`}</Button>}
      {status === 'completed' && canSetup && <Button onClick={() => void step('reopen')} disabled={ed.busy}><RotateCcw className="h-4 w-4" />Reopen</Button>}
    </>}>
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="block"><span className="label">Day of the visit</span><input type="date" className="input" disabled={locked} value={draft.assessedOn ?? ''} onChange={(e) => ed.change({ assessedOn: e.target.value || null })} /></label>
        {HEADER_FIELDS.map((f) => <label key={f.key} className="block"><span className="label">{f.label}</span>
          <input dir="auto" className="input" disabled={locked} maxLength={300} value={header[f.key] ?? ''} onChange={(e) => setHeader({ [f.key]: e.target.value })} /></label>)}
      </div>

      {/* The overall evaluation, as the checklist's table. */}
      <div className="overflow-x-auto rounded-xl ring-1 ring-slate-200 dark:ring-slate-800"><table className="w-full min-w-[520px] text-sm">
        <thead className="bg-slate-50 text-xs text-muted dark:bg-slate-800/60"><tr>
          <th scope="col" className="px-3 py-2 text-start">Clause</th><th scope="col" className="px-2 text-end">Yes</th><th scope="col" className="px-2 text-end">N/A</th><th scope="col" className="px-2 text-end">No</th><th scope="col" className="px-3 text-end">Total</th>
        </tr></thead>
        <tbody>{score.sections.map((s) => <tr key={s.section} className="border-t border-slate-100 dark:border-slate-800">
          <td className="px-3 py-1.5">{s.section}. {(qn.sections.find((x) => x.id === s.section)?.en ?? '')}</td>
          <td className="px-2 text-end tabular-nums">{s.yes}</td><td className="px-2 text-end tabular-nums">{s.na}</td><td className="px-2 text-end tabular-nums">{s.no}</td>
          <td className="px-3 text-end font-semibold tabular-nums">{pct(s.result)}</td>
        </tr>)}</tbody>
        <tfoot><tr className="border-t-2 border-slate-200 font-semibold dark:border-slate-700">
          <td className="px-3 py-2">Overall evaluation · {score.answered} of {score.total} answered</td>
          <td colSpan={3} className="px-2 text-end">{left === 0 || status === 'completed' ? <GradeBadge grade={status === 'completed' ? assessment.grade : score.grade} /> : <span className="text-xs font-normal text-muted">Graded once every item is answered</span>}</td>
          <td className="px-3 text-end tabular-nums">{pct(score.score)}</td>
        </tr></tfoot>
      </table></div>
      <p className="text-xs text-muted">A {GRADE_LABELS.A} from {AUDIT_PASS.A * 100} %, B {GRADE_LABELS.B} from {AUDIT_PASS.B * 100} %, C {GRADE_LABELS.C} (not approved). Yes and N/A count for the supplier.</p>

      {/* One section at a time: the auditor walks the site section by section. */}
      <div role="tablist" aria-label="Sections" className="flex gap-1 overflow-x-auto">
        {qn.sections.map((s, i) => <button key={s.id} type="button" role="tab" aria-selected={section === i} onClick={() => setSection(i)}
          className={section === i ? 'btn-primary h-9 shrink-0 px-3 text-xs' : 'btn-secondary h-9 shrink-0 px-3 text-xs'}>
          {s.id}. {s.en.split(/[,&]/)[0]}{sectionLeft(s.id) > 0 && <span className="ms-1 tabular-nums opacity-80">({sectionLeft(s.id)})</span>}
        </button>)}
      </div>
      {[qn.sections[section]].map((s) => <section key={s.id} className="space-y-2" role="tabpanel">
        <h3 className="text-sm font-bold">{s.id}. {s.en}<span dir="rtl" className="block font-normal text-muted sm:mx-2 sm:inline">{s.ar}</span></h3>
        {qn.questions.filter((q) => q.section === s.id).map((q) => {
          const a = { ...EMPTY, ...answers[q.id] }
          return <div key={q.id} className="rounded-xl p-3 ring-1 ring-slate-200 dark:ring-slate-800">
            <p className="text-sm font-medium"><span className="me-1 text-muted">{q.id}</span>{q.en}</p>
            <p dir="rtl" className="text-sm text-muted">{q.ar}</p>
            <div className="mt-2 grid gap-2 lg:grid-cols-[auto_1fr]">
              <Choice label={`Answer to ${q.id}`} value={a.answer} disabled={locked} options={AUDIT_ANSWERS.map((v) => ({ value: v, label: AUDIT_ANSWER_LABELS[v] }))}
                tones={{ yes: 'green', na: 'neutral', no: 'red' }} onChange={(v) => setAnswer(q.id, { answer: v })} />
              <input dir="auto" className="input" placeholder="Remarks" maxLength={4000} disabled={locked} value={a.remarks} onChange={(e) => setAnswer(q.id, { remarks: e.target.value })} aria-label={`Remarks on ${q.id}`} />
            </div>
            <div className="mt-2"><EvidenceBox files={files.filter((f) => f.questionId === q.id)} camera disabled={locked} onOpen={(f) => open(f.id)} onAdd={add(q.id)} onRemove={drop} /></div>
          </div>
        })}
        <div className="flex justify-between gap-2">
          <Button disabled={section === 0} onClick={() => setSection((x) => x - 1)}>Previous section</Button>
          <Button disabled={section === qn.sections.length - 1} onClick={() => setSection((x) => x + 1)}>Next section</Button>
        </div>
      </section>)}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2"><span className="label">General remarks</span><textarea dir="auto" rows={2} maxLength={4000} className="input" disabled={locked} value={draft.remarks} onChange={(e) => ed.change({ remarks: e.target.value })} /></label>
        <label className="block"><span className="label">Reviewed by (QA &amp; compliance team leader)</span><input dir="auto" className="input" disabled={locked} value={header.reviewedBy ?? ''} onChange={(e) => setHeader({ reviewedBy: e.target.value })} /></label>
        <label className="block"><span className="label">Approved by (QHSE manager)</span><input dir="auto" className="input" disabled={locked} value={header.approvedBy ?? ''} onChange={(e) => setHeader({ approvedBy: e.target.value })} /></label>
      </div>
      {(files.some((f) => !f.questionId) || !locked) && <div><span className="label">Other photos and documents</span>
        <EvidenceBox files={files.filter((f) => !f.questionId)} camera disabled={locked} onOpen={(f) => open(f.id)} onAdd={add('')} onRemove={drop} /></div>}
      {status === 'completed' && assessment.completedAt && <p className="text-sm">Completed {formatDateTime(assessment.completedAt)} by {assessment.completedByName}: {pct(assessment.score)} <GradeBadge grade={assessment.grade} /></p>}
    </div>
    {confirmDelete && <Modal open size="sm" title="Delete this audit?" onClose={() => setConfirmDelete(false)} footer={<><Button onClick={() => setConfirmDelete(false)}>Keep it</Button>
      <Button variant="danger" disabled={remove.isPending} onClick={() => void del()}>Delete</Button></>}>
      <p className="text-sm">The supplier goes back to where its earlier evaluations put it. The audit log keeps that it was deleted, and by whom.</p>
    </Modal>}
  </Modal>
}
