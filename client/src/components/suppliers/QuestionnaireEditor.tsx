// ============================================================================
// §28 — The supplier questionnaires, edited (setup): the pre-assessment's and
// the audit's questions, their sections and weights — typed here, or read
// from an Excel sheet (download the current questions, change them, upload
// them back). Saved as a new version: new evaluations ask it; those already
// started keep the questions they were started with.
// ============================================================================

import { useEffect, useRef, useState } from 'react'
import { Download, FileUp, ListChecks, Loader2, Plus, Trash2 } from 'lucide-react'
import {
  PRE_RESPONSES, PRE_RESPONSE_LABELS, QUESTION_WEIGHT_MAX, parseQuestionnaireSheet, questionnaireDraft, questionnaireProblems, questionnaireSheet,
  type AssessmentKind, type QuestionnaireDraft,
} from '@qc/shared/suppliers'
import { Button, Modal } from '@/components/ui'
import { Segmented } from '@/components/ui/PageShell'
import { downloadWorkbook } from '@/lib/xlsxWrite'
import { readWorkbook, WorkbookReadError } from '@/lib/xlsx'
import { formatDateTime } from '@/lib/utils'
import { useCurrentQuestionnaires, useSaveQuestionnaire } from '@/services/suppliers'
import { useApp } from '@/store/AppContext'

const KIND_WORDS: Record<AssessmentKind, string> = { pre: 'Pre-assessment questionnaire', audit: 'Audit checklist' }
type Question = QuestionnaireDraft['questions'][number]

export function QuestionnaireEditor({ onClose }: { onClose: () => void }) {
  const { toast } = useApp()
  const current = useCurrentQuestionnaires()
  const save = useSaveQuestionnaire()
  const [kind, setKind] = useState<AssessmentKind>('pre')
  const [draft, setDraft] = useState<QuestionnaireDraft | null>(null)
  const [source, setSource] = useState<'edited' | 'excel'>('edited')
  const [sheetProblems, setSheetProblems] = useState<string[]>([])
  const [confirming, setConfirming] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const qn = current.data?.[kind]
  // The draft starts from the questions asked now, and again when the kind changes.
  useEffect(() => { if (qn) { setDraft(questionnaireDraft(qn)); setSource('edited'); setSheetProblems([]) } }, [qn, kind])
  const problems = draft ? questionnaireProblems(draft) : []
  const dirty = !!(draft && qn && JSON.stringify(draft) !== JSON.stringify(questionnaireDraft(qn)))

  const setQ = (i: number, patch: Partial<Question>) => setDraft((d) => d && { ...d, questions: d.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) })
  const setS = (i: number, patch: Partial<QuestionnaireDraft['sections'][number]>) => setDraft((d) => d && { ...d, sections: d.sections.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
  const removeSection = (i: number) => setDraft((d) => d && { ...d, sections: d.sections.filter((_, j) => j !== i), questions: d.questions.filter((q) => q.section !== i + 1).map((q) => (q.section > i + 1 ? { ...q, section: q.section - 1 } : q)) })

  function download() {
    if (!qn) return
    const [header, ...rows] = questionnaireSheet(qn)
    downloadWorkbook(`${KIND_WORDS[kind]} v${qn.version}`, [{ name: kind === 'pre' ? 'Pre-assessment' : 'Audit', header: header.map(String), rows }])
  }
  async function upload(f: File | undefined) {
    if (!f) return
    try {
      const book = readWorkbook(new Uint8Array(await f.arrayBuffer()))
      const sheet = book.sheets.find((s) => parseQuestionnaireSheet(kind, s.rows).draft.questions.length) ?? book.sheets[0]
      const read = parseQuestionnaireSheet(kind, sheet?.rows ?? [])
      if (!read.draft.questions.length) { setSheetProblems(read.problems.length ? read.problems : ['No question found in the sheet.']); return }
      setDraft(read.draft); setSource('excel'); setSheetProblems(read.problems)
      toast(`${read.draft.questions.length} questions read from ${f.name}: check them, then save.`, 'info')
    } catch (e) { setSheetProblems([e instanceof WorkbookReadError ? e.message : 'That file could not be read as an Excel workbook (.xlsx).']) }
    finally { if (file.current) file.current.value = '' }
  }
  async function submit() {
    if (!draft) return
    try {
      const saved = await save.mutateAsync({ ...draft, source })
      toast(`Version ${saved.version} saved: new ${kind === 'pre' ? 'pre-assessments' : 'audits'} ask it.`, 'success')
      setConfirming(false)
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not save.', 'error') }
  }

  const versions = (current.data?.versions ?? []).filter((v) => v.kind === kind)
  return <>
    <Modal open size="xl" title="Evaluation questions" icon={<ListChecks className="h-5 w-5" />} onClose={onClose} footer={<>
      <span className="me-auto text-xs text-muted">{problems.length ? <span className="text-danger-600 dark:text-danger-400">{problems[0]}{problems.length > 1 ? ` (+${problems.length - 1} more)` : ''}</span> : dirty ? 'Not saved yet.' : `Version ${qn?.version ?? '—'} is asked now.`}</span>
      <Button onClick={onClose}>Close</Button>
      <Button variant="primary" disabled={!dirty || problems.length > 0 || save.isPending} onClick={() => setConfirming(true)}>Save as version {(versions[0]?.version ?? 1) + 1}</Button>
    </>}>
      {!draft || !qn ? (current.isError ? <p role="alert" className="text-sm text-danger-600">{current.error.message}</p> : <p className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>) : <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented label="Questionnaire" value={kind} onChange={(v) => { if (!dirty || window.confirm('Leave these changes unsaved?')) setKind(v as AssessmentKind) }} options={[{ value: 'pre', label: 'Pre-assessment' }, { value: 'audit', label: 'Audit' }]} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={download}><Download className="h-4 w-4" />Download as Excel</Button>
            <input ref={file} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" aria-label="Upload the questions (Excel)" onChange={(e) => void upload(e.target.files?.[0])} />
            <Button onClick={() => file.current?.click()}><FileUp className="h-4 w-4" />Upload Excel</Button>
          </div>
        </div>
        <p className="text-xs text-muted">{kind === 'pre'
          ? 'Each section’s score is its accepted answers over its questions, each question counted by its weight; the sections then count by theirs (A from 75 %, B from 60 %).'
          : 'The score is (Yes + N/A) over the items, each counted by its weight (A from 80 %, B from 60 %).'} Evaluations already started keep their questions.</p>
        {sheetProblems.length > 0 && <ul role="alert" className="list-disc space-y-0.5 rounded-xl bg-warning-50 px-6 py-2 text-xs text-warning-800 dark:bg-warning-500/10 dark:text-warning-300">{sheetProblems.slice(0, 12).map((p, i) => <li key={i}>{p}</li>)}</ul>}

        <section className="space-y-2" aria-labelledby="qn-sections">
          <h3 id="qn-sections" className="text-sm font-semibold">Sections</h3>
          {draft.sections.map((x, i) => <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_7rem_auto]">
            <label className="block"><span className="label">Section {i + 1}</span><input className="input" dir="auto" maxLength={1000} value={x.en} onChange={(e) => setS(i, { en: e.target.value })} /></label>
            <label className="block"><span className="label">Arabic</span><input className="input" dir="rtl" maxLength={1000} value={x.ar} onChange={(e) => setS(i, { ar: e.target.value })} /></label>
            {kind === 'pre' ? <label className="block"><span className="label">Weight</span><input className="input tabular-nums" type="number" min={0} max={QUESTION_WEIGHT_MAX} step="any" value={x.weight} onChange={(e) => setS(i, { weight: Number(e.target.value) })} /></label> : <span />}
            <button type="button" className="icon-btn mb-1" aria-label={`Remove section ${i + 1} and its questions`} onClick={() => removeSection(i)}><Trash2 className="h-4 w-4" /></button>
          </div>)}
          <Button onClick={() => setDraft((d) => d && { ...d, sections: [...d.sections, { en: '', ar: '', weight: 1 }] })}><Plus className="h-4 w-4" />Add a section</Button>
        </section>

        <section className="space-y-2" aria-labelledby="qn-questions">
          <h3 id="qn-questions" className="text-sm font-semibold">Questions ({draft.questions.length})</h3>
          {draft.questions.map((q, i) => <div key={i} className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
            <div className="grid items-end gap-2 sm:grid-cols-[12rem_6rem_auto]">
              <label className="block"><span className="label">Section</span><select className="input" value={q.section} onChange={(e) => setQ(i, { section: Number(e.target.value) })}>{draft.sections.map((x, j) => <option key={j} value={j + 1}>{j + 1}. {x.en || '—'}</option>)}</select></label>
              <label className="block"><span className="label">Weight</span><input className="input tabular-nums" type="number" min={0} max={QUESTION_WEIGHT_MAX} step="any" value={q.weight} onChange={(e) => setQ(i, { weight: Number(e.target.value) })} /></label>
              <button type="button" className="icon-btn mb-1 justify-self-end" aria-label={`Remove question ${i + 1}`} onClick={() => setDraft((d) => d && { ...d, questions: d.questions.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block"><span className="label">Question {i + 1}</span><textarea className="input min-h-16" dir="auto" maxLength={1000} value={q.en} onChange={(e) => setQ(i, { en: e.target.value })} /></label>
              <label className="block"><span className="label">Arabic</span><textarea className="input min-h-16" dir="rtl" maxLength={1000} value={q.ar} onChange={(e) => setQ(i, { ar: e.target.value })} /></label>
            </div>
            {kind === 'pre' && <div className="grid gap-2 sm:grid-cols-[10rem_1fr_1fr]">
              <label className="block"><span className="label">Asks for more when</span><select className="input" value={q.need?.when ?? ''} onChange={(e) => setQ(i, { need: e.target.value ? { details: q.need?.details, file: q.need?.file ?? { en: 'Supporting document', ar: 'مستند داعم' }, when: e.target.value as 'yes' } : undefined })}>
                <option value="">Nothing more</option>{PRE_RESPONSES.map((r) => <option key={r} value={r}>{PRE_RESPONSE_LABELS[r].en}</option>)}</select></label>
              {q.need && <label className="block"><span className="label">Details asked (blank: none)</span><input className="input" dir="auto" maxLength={1000} value={q.need.details?.en ?? ''} onChange={(e) => setQ(i, { need: { ...q.need!, details: e.target.value ? { en: e.target.value, ar: q.need!.details?.ar || e.target.value } : undefined } })} /></label>}
              {q.need && <label className="block"><span className="label">Evidence asked (blank: none)</span><input className="input" dir="auto" maxLength={1000} value={q.need.file?.en ?? ''} onChange={(e) => setQ(i, { need: { ...q.need!, file: e.target.value ? { en: e.target.value, ar: q.need!.file?.ar || e.target.value } : undefined } })} /></label>}
            </div>}
          </div>)}
          <Button onClick={() => setDraft((d) => d && { ...d, questions: [...d.questions, { section: Math.max(1, d.sections.length), en: '', ar: '', weight: 1 }] })}><Plus className="h-4 w-4" />Add a question</Button>
        </section>

        {versions.length > 0 && <details className="rounded-xl ring-1 ring-slate-200 dark:ring-slate-800">
          <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Versions saved ({versions.length})</summary>
          <ul className="space-y-1 px-3 pb-3 text-xs">{versions.map((v) => <li key={v.id}>Version {v.version} · {v.questions} questions · {v.source === 'excel' ? 'from Excel' : 'edited'} · {v.createdByName} · {formatDateTime(v.createdAt)}</li>)}<li>Version 1 · the built-in form</li></ul>
        </details>}
      </div>}
    </Modal>
    {confirming && draft && <Modal open size="sm" title={`Save as version ${(versions[0]?.version ?? 1) + 1}?`} onClose={() => setConfirming(false)} footer={<>
      <Button onClick={() => setConfirming(false)}>Cancel</Button>
      <Button variant="primary" disabled={save.isPending} onClick={() => void submit()}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Save</Button>
    </>}><p className="text-sm">New {kind === 'pre' ? 'pre-assessments' : 'audits'} will ask these {draft.questions.length} questions. Those already started keep theirs; a version is never changed once saved.</p></Modal>}
  </>
}
