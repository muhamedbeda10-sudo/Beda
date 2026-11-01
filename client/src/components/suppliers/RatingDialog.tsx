// ============================================================================
// §28 — A periodic rating added or corrected: the period, the day, quality,
// price, delivery and terms (0–100, any of them), who rated; the score and
// grade worked out as they are typed.
// ============================================================================

import { useState } from 'react'
import { Loader2, Star } from 'lucide-react'
import { RATING_CRITERIA, RATING_PASS, ratingScore, type RatingCriterion, type SupplierRating } from '@qc/shared/suppliers'
import { Button, Modal } from '@/components/ui'
import { useSaveRating } from '@/services/suppliers'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'
import { GradeBadge } from './common'

const text = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))
/** A score as typed: "" for none, 0–100 otherwise ("85,5" read as 85.5); undefined when it is not one. */
function readScore(raw: string): number | null | undefined {
  const t = raw.trim().replace(',', '.').replace('%', '')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : undefined
}

export function RatingDialog({ supplierId, supplierName, rating, today, onClose }: { supplierId: string; supplierName: string; rating?: SupplierRating; today: string; onClose: () => void }) {
  const { toast } = useApp()
  const { profile } = useAuth()
  const save = useSaveRating(supplierId, rating?.id)
  const [submissionId] = useState(() => crypto.randomUUID())
  const [period, setPeriod] = useState(rating?.period ?? today.slice(0, 4))
  const [ratedOn, setRatedOn] = useState(rating?.ratedOn ?? today)
  const [scores, setScores] = useState<Record<RatingCriterion, string>>({
    quality: text(rating?.quality), price: text(rating?.price), delivery: text(rating?.delivery), terms: text(rating?.terms),
  })
  const [ratedBy, setRatedBy] = useState(rating?.ratedBy ?? profile?.name ?? '')
  const [notes, setNotes] = useState(rating?.notes ?? '')
  const read = Object.fromEntries(RATING_CRITERIA.map((c) => [c.key, readScore(scores[c.key])])) as Record<RatingCriterion, number | null | undefined>
  const bad = RATING_CRITERIA.some((c) => read[c.key] === undefined)
  const result = bad ? null : ratingScore(read as Record<RatingCriterion, number | null>)
  async function submit() {
    if (!result) return
    try {
      const body = { period: period.trim(), ratedOn, quality: read.quality ?? null, price: read.price ?? null, delivery: read.delivery ?? null, terms: read.terms ?? null, ratedBy: ratedBy.trim(), notes: notes.trim() }
      await save.mutateAsync(rating ? { ...body, version: rating.version } : { ...body, submissionId })
      toast('Rating saved.', 'success')
      onClose()
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not save.', 'error') }
  }
  return <Modal open size="md" title={`${rating ? 'Edit the rating' : 'Rate'} — ${supplierName}`} icon={<Star className="h-5 w-5" />} onClose={onClose} footer={<>
    <Button variant="ghost" onClick={onClose}>Cancel</Button>
    <Button variant="primary" disabled={!result || !period.trim() || !ratedOn || save.isPending} onClick={() => void submit()}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Save</Button>
  </>}>
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">Period</span><input className="input" maxLength={40} value={period} placeholder="2026, 2026-H1, 2026-Q3" onChange={(e) => setPeriod(e.target.value)} /></label>
        <label className="block"><span className="label">Rated on</span><input type="date" className="input" value={ratedOn} max={today} onChange={(e) => setRatedOn(e.target.value)} /></label>
        {RATING_CRITERIA.map((c) => <label key={c.key} className="block"><span className="label">{c.en} <span dir="rtl" className="font-normal text-muted">/ {c.ar}</span> (0–100)</span>
          <input inputMode="decimal" className="input tabular-nums" aria-invalid={read[c.key] === undefined} value={scores[c.key]} onChange={(e) => setScores({ ...scores, [c.key]: e.target.value })} /></label>)}
      </div>
      <p className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm dark:bg-slate-800/60">
        {bad ? <span className="text-danger-700 dark:text-danger-400">Each score is a number from 0 to 100.</span>
          : result ? <>Score <b className="tabular-nums">{result.score}</b> (the average of those rated) <GradeBadge grade={result.grade} /></> : 'Rate at least one criterion.'}
        <span className="ms-auto text-xs text-muted">A from {RATING_PASS.A * 100}, B from {RATING_PASS.B * 100}</span>
      </p>
      <label className="block"><span className="label">Rated by</span><input dir="auto" className="input" maxLength={200} value={ratedBy} onChange={(e) => setRatedBy(e.target.value)} /></label>
      <label className="block"><span className="label">Notes</span><textarea dir="auto" rows={2} maxLength={4000} className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
    </div>
  </Modal>
}
