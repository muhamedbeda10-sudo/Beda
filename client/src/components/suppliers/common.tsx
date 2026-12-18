// ============================================================================
// §28 — What the supplier screens share: grades and statuses as badges (the
// words always with the colour), a score as a percentage, and the evidence
// of a question — its files listed, opened, removed and added, from the
// device's camera on site or from its files — for the app and the portal.
// ============================================================================

import { useRef, useState } from 'react'
import { Camera, FileText, Image as ImageIcon, Loader2, Paperclip, X } from 'lucide-react'
import { GRADE_LABELS, SUPPLIER_STATUS_LABELS, type SupplierFile, type SupplierGrade, type SupplierStatus } from '@qc/shared/suppliers'
import { Badge, type BadgeTone } from '@/components/ui'
import { apiBlob } from '@/lib/api'
import { cn } from '@/lib/utils'

export const STATUS_TONE: Record<SupplierStatus, BadgeTone> = {
  'not-assessed': 'neutral', 'pre-assessment': 'blue', 'awaiting-audit': 'amber', audit: 'blue', approved: 'green', rejected: 'red',
}
export const GRADE_TONE: Record<SupplierGrade, BadgeTone> = { A: 'green', B: 'amber', C: 'red' }

export function SupplierStatusBadge({ status }: { status: SupplierStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{SUPPLIER_STATUS_LABELS[status]}</Badge>
}
/** A grade with its meaning: "A · Excellent", "C · Not approved". */
export function GradeBadge({ grade, words = true }: { grade: SupplierGrade | null | undefined; words?: boolean }) {
  if (!grade) return <span className="text-muted">—</span>
  return <Badge tone={GRADE_TONE[grade]} tip={grade === 'C' ? 'Not approved' : 'Approved'}>{grade}{words ? ` · ${grade === 'C' ? 'Not approved' : GRADE_LABELS[grade]}` : ''}</Badge>
}

export const pct = (v: number | null | undefined, digits = 1) => (v === null || v === undefined ? '—' : `${(Math.round(v * 100 * 10 ** digits) / 10 ** digits).toLocaleString()}\u00a0%`)

const DAY = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
export function supDay(day: string | null | undefined): string {
  if (!day) return '—'
  const d = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00`) : new Date(day)
  return Number.isNaN(d.getTime()) ? '—' : DAY.format(d)
}

/** Opens a file the app serves behind sign-in: fetched with the session, shown in a new tab. */
export async function openAppFile(path: string) {
  const tab = window.open('', '_blank')
  try {
    const url = URL.createObjectURL(await apiBlob(path))
    if (tab) tab.location.href = url
    else window.location.href = url
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (e) {
    tab?.close()
    throw e
  }
}

/** What the box needs of a file: any module's stored PDF or photo (suppliers, outsource inspection). */
export interface EvidenceFile { id: string; fileName: string; contentType: string }

/**
 * A question's evidence: its files (opened with `open`, removed with `remove` where allowed) and, where it may be
 * added, a camera button (the device's back camera on a phone or tablet) and an attach button for a PDF or photo.
 */
export function EvidenceBox<F extends EvidenceFile = SupplierFile>({ files, onAdd, onOpen, onRemove, canRemove, required, label, camera = false, disabled, words }: {
  files: F[]
  onAdd?: (file: File) => Promise<void>
  onOpen: (file: F) => void | Promise<void>
  onRemove?: (file: F) => Promise<void>
  canRemove?: (file: F) => boolean
  /** What is asked for, when it must be there. */
  required?: string
  label?: string
  camera?: boolean
  disabled?: boolean
  /** The buttons' words in the reader's language (the portal's Arabic). */
  words?: { required: string; attach: string; photo: string }
}) {
  const w = words ?? { required: 'Required', attach: camera ? 'Attach' : 'Attach file', photo: 'Take photo' }
  const pick = useRef<HTMLInputElement>(null)
  const shoot = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function add(list: FileList | null) {
    if (!list?.length || !onAdd) return
    setBusy(true)
    setError('')
    try {
      for (const f of Array.from(list)) await onAdd(f)
    } catch (e) { setError(e instanceof Error ? e.message : 'The file could not be added.') }
    finally {
      setBusy(false)
      if (pick.current) pick.current.value = ''
      if (shoot.current) shoot.current.value = ''
    }
  }
  const missing = !!required && files.length === 0
  return <div className={cn('rounded-lg border border-dashed p-2', missing ? 'border-warning-400 bg-warning-50/60 dark:border-warning-500/60 dark:bg-warning-500/10' : 'border-slate-300 dark:border-slate-700')}>
    {(required || label) && <p className={cn('mb-1 text-xs', missing ? 'font-semibold text-warning-800 dark:text-warning-300' : 'text-muted')}>
      {required ? <>{w.required}: {required}</> : label}
    </p>}
    <div className="flex flex-wrap items-center gap-1.5">
      {files.map((f) => <span key={f.id} className="inline-flex max-w-full items-center gap-1 rounded-md bg-slate-100 py-1 pe-1 ps-2 text-xs dark:bg-slate-800">
        {f.contentType === 'application/pdf' ? <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden /> : <ImageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />}
        <button type="button" className="max-w-[14rem] truncate text-start hover:underline focus-visible:underline" title={f.fileName} onClick={() => void onOpen(f)}>{f.fileName}</button>
        {onRemove && !disabled && (!canRemove || canRemove(f)) && <button type="button" aria-label={`Remove ${f.fileName}`} className="rounded p-0.5 text-muted hover:bg-slate-200 hover:text-danger-600 dark:hover:bg-slate-700"
          onClick={() => { setBusy(true); void onRemove(f).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not remove.')).finally(() => setBusy(false)) }}><X className="h-3.5 w-3.5" /></button>}
      </span>)}
      {onAdd && !disabled && <>
        {camera && <button type="button" className="btn-secondary h-8 px-2 text-xs" disabled={busy} onClick={() => shoot.current?.click()}><Camera className="h-4 w-4" />{w.photo}</button>}
        <button type="button" className="btn-secondary h-8 px-2 text-xs" disabled={busy} onClick={() => pick.current?.click()}><Paperclip className="h-4 w-4" />{w.attach}</button>
        <input ref={pick} type="file" className="hidden" multiple accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => void add(e.target.files)} />
        {camera && <input ref={shoot} type="file" className="hidden" accept="image/*" capture="environment" onChange={(e) => void add(e.target.files)} />}
      </>}
      {busy && <Loader2 className="h-4 w-4 animate-spin text-muted" aria-label="Working" />}
      {!files.length && !onAdd && <span className="text-xs text-muted">No files</span>}
    </div>
    {error && <p role="alert" className="mt-1 text-xs text-danger-600 dark:text-danger-400">{error}</p>}
  </div>
}

/** A choice of a few values as a row of buttons: what an answer on a form is. */
export function Choice<T extends string>({ value, options, onChange, disabled, label, tones }: {
  value: T | null
  options: readonly { value: T; label: string }[]
  onChange: (v: T | null) => void
  disabled?: boolean
  label: string
  tones?: Partial<Record<T, 'green' | 'red' | 'amber' | 'neutral'>>
}) {
  const on: Record<string, string> = {
    green: 'bg-success-600 text-white ring-success-600 dark:bg-success-500 dark:ring-success-500',
    red: 'bg-danger-600 text-white ring-danger-600 dark:bg-danger-500 dark:ring-danger-500',
    amber: 'bg-warning-500 text-white ring-warning-500',
    neutral: 'bg-slate-700 text-white ring-slate-700 dark:bg-slate-300 dark:text-slate-900 dark:ring-slate-300',
  }
  return <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1">
    {options.map((o) => {
      const active = value === o.value
      return <button key={o.value} type="button" role="radio" aria-checked={active} disabled={disabled}
        className={cn('min-h-9 rounded-lg px-3 text-sm font-semibold ring-1 ring-inset transition disabled:cursor-not-allowed disabled:opacity-60',
          active ? on[tones?.[o.value] ?? 'neutral'] : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700 dark:hover:bg-slate-800')}
        onClick={() => onChange(active ? null : o.value)}>{o.label}</button>
    })}
  </div>
}
