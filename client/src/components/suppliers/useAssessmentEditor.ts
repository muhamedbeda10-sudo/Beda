// ============================================================================
// §28 — An evaluation being written (a pre-assessment or an audit): the
// form's copy of it, saved a pause after the last change and on demand, its
// steps (send, complete, reopen) after a save, and — when someone else saved
// it first (the supplier through its link, a colleague) — the latest taken
// back, the changes here given up.
// ============================================================================

import { useEffect, useRef, useState } from 'react'
import type { Assessment, AssessmentStatus, AuditAnswers, AuditHeader, PreAnswers, PreHeader, SupplierInfo } from '@qc/shared/suppliers'
import { useHoldUpdates } from '@/lib/appUpdate'
import { useAssessmentStep, useInvalidateSuppliers, useSaveAssessment } from '@/services/suppliers'
import { useApp } from '@/store/AppContext'

const AUTOSAVE_MS = 2500

export interface AssessmentDraft {
  answers: PreAnswers | AuditAnswers
  header: Partial<PreHeader & AuditHeader>
  remarks: string
  assessedOn: string | null
  info: SupplierInfo
}

export function useAssessmentEditor(assessment: Assessment, editable: boolean) {
  const { toast } = useApp()
  const save = useSaveAssessment(assessment.id)
  const step = useAssessmentStep(assessment.id)
  const invalidate = useInvalidateSuppliers()
  const of = (a: Assessment): AssessmentDraft => ({ answers: a.answers, header: a.header, remarks: a.remarks, assessedOn: a.assessedOn, info: a.supplierInfo })
  const [draft, setDraft] = useState<AssessmentDraft>(() => of(assessment))
  const [version, setVersion] = useState(assessment.version)
  const [status, setStatus] = useState<AssessmentStatus>(assessment.status)
  const [dirty, setDirty] = useState(false)
  // A save that failed waits for the next change (or Save) rather than trying again and again.
  const [stalled, setStalled] = useState(false)
  const [reloading, setReloading] = useState(false)
  const busy = save.isPending || step.isPending
  useHoldUpdates(dirty || busy)

  function adopt(a: Assessment) {
    setDraft(of(a)); setVersion(a.version); setStatus(a.status); setDirty(false); setStalled(false)
  }
  function change(patch: Partial<AssessmentDraft> | ((d: AssessmentDraft) => Partial<AssessmentDraft>)) {
    setDraft((d) => ({ ...d, ...(typeof patch === 'function' ? patch(d) : patch) }))
    setDirty(true)
    setStalled(false)
  }

  async function persist(quiet = false): Promise<number | null> {
    if (!dirty) return version
    try {
      const saved = await save.mutateAsync({ version, answers: draft.answers, header: draft.header, remarks: draft.remarks, assessedOn: draft.assessedOn, supplierInfo: draft.info })
      adopt(saved)
      return saved.version
    } catch (error) {
      const why = error instanceof Error ? error.message : 'Could not save.'
      toast(quiet ? `Not saved: ${why}` : why, 'error')
      setStalled(true)
      return null
    }
  }
  const latest = useRef(persist)
  latest.current = persist
  useEffect(() => {
    if (!dirty || busy || !editable || stalled) return
    const t = window.setTimeout(() => void latest.current(true), AUTOSAVE_MS)
    return () => window.clearTimeout(t)
  }, [dirty, busy, editable, stalled, draft])

  async function run(which: 'submit' | 'complete' | 'reopen'): Promise<Assessment | null> {
    const v = await persist()
    if (v === null) return null
    try {
      const a = await step.mutateAsync({ step: which, version: v })
      adopt(a)
      return a
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not do that.', 'error')
      return null
    }
  }

  /** Gives up the changes here for the latest saved copy (fetched again: the parent hands it down as `assessment`). */
  async function reloadLatest() {
    await invalidate()
    setReloading(true)
  }
  useEffect(() => {
    if (!reloading) return
    adopt(assessment)
    setReloading(false)
  }, [assessment, reloading])

  return { draft, change, version, status, dirty, stalled, busy, saving: save.isPending, stepping: step.isPending, persist, run, reloadLatest, invalidate }
}
