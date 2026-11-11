// ============================================================================
// §30 — measuring a piece. The dimensions by name down the left, the part in
// 3D beside them: picking a dimension (in the list or by its balloon on the
// model) turns the model to it, draws it out and shows its nominal and limits;
// the actual is typed under the model, judged as it is saved, and the next
// dimension still to measure is picked — so a piece is measured with the
// number keys and Enter alone. Each reading is saved as it is typed.
// ============================================================================

import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Check, CheckCircle2, ChevronLeft, ChevronRight, Eraser, Loader2, Pencil, RotateCcw, Trash2 } from 'lucide-react'
import { featureInfo, nextUnmeasured, readingLimits, type ThreeDMeasurement, type ThreeDReading } from '@qc/shared/threeD'
import { Badge, Button, Card, Field, Input, Modal, resultTone } from '@/components/ui'
import { normaliseDecimal, parseDecimal } from '@/lib/decimal'
import { cn } from '@/lib/utils'
import { useThreeDMeasurementActions } from '@/services/threeD'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'
import { PartViewer } from './PartViewer'
import type { SceneMark } from './partScene'
import { STATUS_WORD, fmt, resultBadge, specText, toleranceText } from './format'

const ROW_TONE = {
  Pass: 'text-emerald-700 dark:text-emerald-300',
  Warning: 'text-amber-700 dark:text-amber-300',
  Fail: 'text-rose-700 dark:text-rose-300',
  Pending: 'text-muted',
} as const

export function MeasureScreen({ measurement: m }: { measurement: ThreeDMeasurement }) {
  const navigate = useNavigate()
  const { can, profile } = useAuth()
  const { toast } = useApp()
  const actions = useThreeDMeasurementActions(m.id)
  const mine = m.createdById === profile?.id || can('manage-3d-setup')
  const editable = m.status === 'open' && can('record-3d') && mine
  const [selected, setSelected] = useState<string | null>(() => (m.readings.find((r) => r.actual === null) ?? m.readings[0])?.id ?? null)
  const [text, setText] = useState('')
  const [problem, setProblem] = useState('')
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const index = Math.max(0, m.readings.findIndex((r) => r.id === selected))
  const reading: ThreeDReading | undefined = m.readings[index]

  // The field shows the picked dimension's saved value, ready to be typed over.
  useEffect(() => {
    setText(reading?.actual === null || reading?.actual === undefined ? '' : fmt(reading.actual))
    setProblem('')
  }, [reading?.id, reading?.actual])
  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  // With a keyboard at hand the piece is measured without touching the mouse: the field is ready as the page opens.
  // On a touch screen it waits for a tap, so the keyboard does not cover the model unasked.
  useEffect(() => {
    if (editable && window.matchMedia('(pointer: fine)').matches) input.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const marks = useMemo<SceneMark[]>(
    () => m.readings.map((r, i) => ({ id: r.id, n: i + 1, name: r.name, feature: r.feature, status: r.status, text: r.nominal === null ? '' : `${fmt(r.nominal)} ${toleranceText(r.tolPlus, r.tolMinus)}` })),
    [m.readings],
  )

  function pick(id: string, focus = true) {
    setSelected(id)
    if (focus && editable) requestAnimationFrame(() => input.current?.select())
  }
  const step = (by: number) => pick(m.readings[(index + by + m.readings.length) % m.readings.length].id)

  async function save() {
    if (!reading || !editable) return
    const actual = parseDecimal(text)
    if (actual === null) return setProblem('Type the measured value.')
    if (Number.isNaN(actual)) return setProblem('That is not a number.')
    try {
      const saved = await actions.reading.mutateAsync({ readingId: reading.id, actual })
      const next = nextUnmeasured(saved.readings, index)
      if (next >= 0) pick(saved.readings[next].id)
      else input.current?.blur()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The reading was not saved.', 'error')
    }
  }
  async function clear() {
    if (!reading) return
    try {
      await actions.reading.mutateAsync({ readingId: reading.id, actual: null })
      input.current?.focus()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The reading was not cleared.', 'error')
    }
  }
  async function finish() {
    try {
      const done = await actions.complete.mutateAsync(m.version)
      toast(done.result === 'Pass' ? 'Piece finished: every dimension is in tolerance.' : `Piece finished: ${done.failed} out of tolerance.`, done.result === 'Pass' ? 'success' : 'error')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The piece was not finished.', 'error')
    }
  }
  async function reopen() {
    try {
      await actions.reopen.mutateAsync(m.version)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The piece was not reopened.', 'error')
    }
  }
  async function remove() {
    try {
      await actions.remove.mutateAsync(m.version)
      toast('Piece deleted.', 'success')
      navigate('/3d/records')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The piece was not deleted.', 'error')
    }
  }

  const limits = reading ? readingLimits(reading) : null
  const typed = parseDecimal(text)
  const deviation = reading && reading.nominal !== null && typed !== null && !Number.isNaN(typed) ? typed - reading.nominal : null
  const busy = actions.reading.isPending
  const allMeasured = m.measured === m.total
  const mayDelete = can('manage-3d-setup') || (m.createdById === profile?.id && m.measured === 0 && can('record-3d'))

  return (
    <div className="flex min-h-0 flex-col gap-3 lg:h-full lg:[contain:size]">
      {/* The piece: what it is, how far along, its verdict, and what can be done with it. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" className="icon-btn" aria-label="Back to 3D" onClick={() => navigate(m.status === 'open' ? '/3d' : '/3d/records')}>
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="min-w-0">
          <h1 dir="auto" className="truncate text-base font-bold text-slate-900 dark:text-white">{m.partName}</h1>
          <p dir="auto" className="truncate text-xs text-muted">
            {[m.orderNumber && `Order ${m.orderNumber}`, m.pieceLabel && `Piece ${m.pieceLabel}`, m.createdByName, new Date(m.createdAt).toLocaleString()].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="ms-auto flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">{m.measured} / {m.total}</span>
          <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" role="progressbar" aria-label="Dimensions measured" aria-valuemin={0} aria-valuemax={m.total} aria-valuenow={m.measured}>
            <div className={cn('h-full rounded-full transition-[width] duration-300', m.failed ? 'bg-rose-500' : 'bg-emerald-500')} style={{ width: `${m.total ? (m.measured / m.total) * 100 : 0}%` }} />
          </div>
          <Badge tone={resultBadge(m.result)}>{m.result === 'Incomplete' ? (m.status === 'open' ? 'In progress' : 'Incomplete') : m.result}</Badge>
          {m.failed > 0 && <Badge tone="red">{m.failed} out</Badge>}
          {can('record-3d') && mine && (
            <button type="button" className="icon-btn" aria-label="Edit the piece’s details" data-tip="Order, piece, notes" onClick={() => setEditing(true)}>
              <Pencil className="h-4 w-4" />
            </button>
          )}
          {mayDelete && (
            <button type="button" className="icon-btn hover:text-rose-600" aria-label="Delete this piece" data-tip="Delete" onClick={() => setDeleting(true)}>
              <Trash2 className="h-4 w-4" />
            </button>
          )}
          {editable && (
            <Button variant="primary" disabled={!allMeasured || actions.complete.isPending} onClick={() => void finish()} data-tip={allMeasured ? undefined : 'Measure every dimension first'}>
              {actions.complete.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}Finish
            </Button>
          )}
          {m.status === 'done' && can('record-3d') && mine && (
            <Button disabled={actions.reopen.isPending} onClick={() => void reopen()}>
              <RotateCcw className="h-4 w-4" />Reopen
            </Button>
          )}
        </div>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(280px,340px)_1fr]">
        {/* The model and, under it, the picked dimension: first on a phone, beside the list from a laptop up. */}
        <div className="flex min-h-0 flex-col gap-3 lg:order-2">
          <PartViewer params={m.params} marks={marks} selected={selected} onSelect={(id) => pick(id)} className="h-[300px] sm:h-[380px] lg:h-auto lg:flex-1" />
          {reading && (
            <Card className="shrink-0 p-3 sm:p-4 lg:pe-24">
              <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
                <div className="flex shrink-0 self-center">
                  <button type="button" className="icon-btn" aria-label="Previous dimension" onClick={() => step(-1)}><ChevronLeft className="h-5 w-5 rtl:rotate-180" /></button>
                  <button type="button" className="icon-btn" aria-label="Next dimension" onClick={() => step(1)}><ChevronRight className="h-5 w-5 rtl:rotate-180" /></button>
                </div>
                <div className="min-w-0 flex-1 basis-48">
                  <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted">
                    <span className="grid h-5 min-w-5 place-items-center rounded-full bg-slate-200 px-1 text-[11px] tabular-nums text-slate-700 dark:bg-slate-700 dark:text-slate-100">{index + 1}</span>
                    {reading.feature ? featureInfo(reading.feature).help : 'Not placed on the model'}
                  </p>
                  <p dir="auto" className="mt-1 truncate text-lg font-bold text-slate-900 dark:text-white">{reading.name}</p>
                </div>
                <dl className="flex gap-6 text-sm">
                  <div>
                    <dt className="label">Nominal</dt>
                    <dd className="text-2xl font-bold tabular-nums text-brand-800 dark:text-brand-200">{reading.nominal === null ? '—' : fmt(reading.nominal)}<span className="ms-1 text-sm font-semibold text-muted">{reading.unit}</span></dd>
                  </div>
                  <div>
                    <dt className="label">Tolerance</dt>
                    <dd className="text-base font-semibold tabular-nums">{reading.nominal === null ? '—' : toleranceText(reading.tolPlus, reading.tolMinus)}</dd>
                    {limits && <dd className="text-xs tabular-nums text-muted">{fmt(limits.min)} – {fmt(limits.max)}</dd>}
                  </div>
                </dl>
                <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
                  <label className="block">
                    <span className="label">Actual</span>
                    <input
                      ref={input}
                      className={cn('input-cell h-12 w-32 px-3 text-xl font-bold', problem && 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/25')}
                      inputMode="decimal"
                      autoComplete="off"
                      enterKeyHint="next"
                      value={text}
                      disabled={!editable}
                      aria-invalid={!!problem}
                      aria-describedby={problem ? 'reading-problem' : undefined}
                      placeholder={editable ? '0.00' : '—'}
                      onChange={(e) => { setText(normaliseDecimal(e.target.value)); setProblem('') }}
                    />
                  </label>
                  {editable && (
                    <Button type="submit" variant="primary" className="h-12" disabled={busy}>
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Save
                    </Button>
                  )}
                  {editable && reading.actual !== null && (
                    <button type="button" className="icon-btn h-12" aria-label="Clear this reading" data-tip="Clear" disabled={busy} onClick={() => void clear()}>
                      <Eraser className="h-4 w-4" />
                    </button>
                  )}
                </form>
                <div className="flex items-center gap-2">
                  <div className="min-w-[88px] text-sm">
                    <Badge tone={resultTone(reading.status)}>{reading.status === 'Pending' ? 'Not measured' : STATUS_WORD[reading.status]}</Badge>
                    {deviation !== null && <p className="mt-1 text-xs tabular-nums text-muted">Δ {deviation > 0 ? '+' : ''}{fmt(deviation)}</p>}
                  </div>
                </div>
              </div>
              {problem && <p id="reading-problem" role="alert" className="mt-2 text-sm text-danger-600">{problem}</p>}
              {m.status === 'done' && <p className="mt-2 text-xs text-muted">Finished {m.completedAt ? new Date(m.completedAt).toLocaleString() : ''}. Reopen it to correct a reading.</p>}
              {m.notes && <p dir="auto" className="mt-2 whitespace-pre-wrap text-xs text-muted">{m.notes}</p>}
            </Card>
          )}
        </div>

        {/* The dimensions by name. */}
        <Card className="flex min-h-0 flex-col overflow-hidden lg:order-1">
          <p className="shrink-0 border-b border-slate-100 px-4 py-2.5 text-xs font-bold uppercase tracking-wide text-muted dark:border-slate-800">Dimensions</p>
          <div ref={list} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5" role="listbox" aria-label="Dimensions">
            {m.readings.map((r, i) => {
              const on = r.id === selected
              return (
                <button
                  key={r.id}
                  type="button"
                  role="option"
                  aria-selected={on}
                  aria-current={on}
                  onClick={() => pick(r.id)}
                  className={cn(
                    'flex min-h-[52px] w-full items-center gap-3 rounded-xl px-2.5 py-2 text-start transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500',
                    on ? 'bg-brand-50 ring-1 ring-brand-200 dark:bg-brand-500/15 dark:ring-brand-500/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60',
                  )}
                >
                  <span className={cn('grid h-7 min-w-7 shrink-0 place-items-center rounded-full px-1 text-xs font-bold tabular-nums ring-1',
                    r.status === 'Pass' ? 'bg-emerald-600 text-white ring-emerald-700' : r.status === 'Warning' ? 'bg-amber-400 text-slate-900 ring-amber-500'
                      : r.status === 'Fail' ? 'bg-rose-600 text-white ring-rose-700' : 'bg-white text-slate-700 ring-slate-300 dark:bg-slate-800 dark:text-slate-100 dark:ring-slate-600')}>
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span dir="auto" className="block truncate text-sm font-semibold text-slate-900 dark:text-white">{r.name}</span>
                    <span className="block truncate text-xs tabular-nums text-muted">{specText(r)}</span>
                  </span>
                  <span className="shrink-0 text-end">
                    <span className={cn('block text-sm font-bold tabular-nums', ROW_TONE[r.status])}>{r.actual === null ? '—' : fmt(r.actual)}</span>
                    {r.status !== 'Pending' && <span className={cn('block text-[11px] font-semibold', ROW_TONE[r.status])}>{STATUS_WORD[r.status]}</span>}
                  </span>
                </button>
              )
            })}
          </div>
        </Card>
      </div>

      {editing && <PieceDetailsDialog measurement={m} onClose={() => setEditing(false)} />}
      {deleting && (
        <Modal open size="sm" title="Delete this piece?" onClose={() => !actions.remove.isPending && setDeleting(false)} footer={<>
          <Button disabled={actions.remove.isPending} onClick={() => setDeleting(false)}>Keep it</Button>
          <Button variant="danger" disabled={actions.remove.isPending} onClick={() => void remove()}>{actions.remove.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Delete</Button>
        </>}>
          <p className="text-sm">Its {m.measured} reading{m.measured === 1 ? '' : 's'} leave the record; the audit log keeps who deleted it.</p>
        </Modal>
      )}
    </div>
  )
}

function PieceDetailsDialog({ measurement: m, onClose }: { measurement: ThreeDMeasurement; onClose: () => void }) {
  const { toast } = useApp()
  const { details } = useThreeDMeasurementActions(m.id)
  const [orderNumber, setOrderNumber] = useState(m.orderNumber)
  const [pieceLabel, setPieceLabel] = useState(m.pieceLabel)
  const [notes, setNotes] = useState(m.notes)
  async function save() {
    try {
      await details.mutateAsync({ orderNumber, pieceLabel, notes, version: m.version })
      onClose()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The details were not saved.', 'error')
    }
  }
  return (
    <Modal open size="sm" title="Piece details" onClose={() => !details.isPending && onClose()} footer={<>
      <Button disabled={details.isPending} onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={details.isPending} onClick={() => void save()}>{details.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Save</Button>
    </>}>
      <div className="space-y-3">
        <Field label="Order no."><Input dir="auto" maxLength={500} value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} /></Field>
        <Field label="Piece" hint="Which piece this is: its number, the coil, first-off…"><Input dir="auto" maxLength={200} value={pieceLabel} onChange={(e) => setPieceLabel(e.target.value)} /></Field>
        <Field label="Notes"><textarea dir="auto" className="input min-h-[88px]" maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}
