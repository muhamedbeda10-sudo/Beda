// ============================================================================
// §7 — the Hold decisions of one session, made from the board.
//
// A Hold is a defect waiting for someone to decide. Tapping the Hold badge on
// a session opens this: one card per defect on Hold, the decision as a row of
// lines — each a quantity, a decision and its notes — whose quantities add up
// to the pieces on Hold (20 repaired, 80 scrapped…), saved in one
// version-checked step; every line is in the audit log.
// ============================================================================

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Ban, CheckCircle2, Loader2, PauseCircle, Plus, Shuffle, Trash2, Trash, Wrench } from 'lucide-react'
import type { SessionWithOrder } from '@qc/shared/api'
import type { Disposition } from '@qc/shared/types'
import type { Permission } from '@qc/shared/permissions'
import { HOLD_DECISION_MAX_LINES, splitsHoldExactly } from '@qc/shared/rules'
import { Button, Modal } from '@/components/ui'
import { useSessionDefects } from '@/services/queries'
import { decideHold } from '@/services/mutations'
import { useApp } from '@/store/AppContext'
import { cn } from '@/lib/utils'

type Decision = Exclude<Disposition, 'Hold'>

/** The decisions a Hold can take, each with the colour it carries elsewhere. */
const CHOICES: { value: Decision; label: string; icon: typeof Wrench; on: string; off: string }[] = [
  { value: 'Repair', label: 'Repair', icon: Wrench, on: 'bg-brand-600 text-white ring-brand-600', off: 'text-brand-700 ring-brand-200 hover:bg-brand-50 dark:text-brand-300 dark:ring-brand-500/40' },
  { value: 'Rejected', label: 'Reject', icon: Ban, on: 'bg-rose-600 text-white ring-rose-600', off: 'text-rose-700 ring-rose-200 hover:bg-rose-50 dark:text-rose-300 dark:ring-rose-500/40' },
  { value: 'Scrap', label: 'Scrap (waste)', icon: Trash, on: 'bg-slate-700 text-white ring-slate-700 dark:bg-slate-200 dark:text-slate-900 dark:ring-slate-200', off: 'text-slate-700 ring-slate-300 hover:bg-slate-100 dark:text-slate-200 dark:ring-slate-600 dark:hover:bg-slate-800' },
  { value: 'Used in another order', label: 'Use in another order', icon: Shuffle, on: 'bg-violet-600 text-white ring-violet-600', off: 'text-violet-700 ring-violet-200 hover:bg-violet-50 dark:text-violet-300 dark:ring-violet-500/40' },
  { value: 'Accept with concession', label: 'Accept with concession', icon: CheckCircle2, on: 'bg-emerald-600 text-white ring-emerald-600', off: 'text-emerald-700 ring-emerald-200 hover:bg-emerald-50 dark:text-emerald-300 dark:ring-emerald-500/40' },
]

/** One line of a decision as typed: the quantity is text until it is saved. */
interface Line { disposition: Decision | null; qty: string; notes: string }

/**
 * Who may decide a session's Holds: whoever holds "Decide Holds" — in an open
 * session or a closed one — or may correct the session anyway. The API
 * enforces the same rule, so this only decides where the way in shows.
 */
export function mayDecideHolds(s: Pick<SessionWithOrder, 'holdCount' | 'status'>, can: (permission: Permission) => boolean): boolean {
  if ((s.holdCount ?? 0) === 0) return false
  return can('decide-holds') || (s.status === 'Open' ? can('edit-open-session') : can('edit-closed-session'))
}

const fmt = (n: number) => String(Math.round(n * 1000) / 1000)

/** What is wrong with a defect's lines, or null when they can be saved. */
export function holdLinesProblem(held: number, lines: readonly Line[]): string | null {
  if (lines.some((l) => !l.disposition)) return 'Pick a decision for every line.'
  const qtys = lines.map((l) => Number(l.qty))
  if (lines.some((l) => l.qty.trim() === '') || qtys.some((q) => !Number.isFinite(q) || !(q > 0))) return 'Every line needs a quantity above zero.'
  if (!splitsHoldExactly(held, qtys)) {
    const left = held - qtys.reduce((a, b) => a + b, 0)
    return left > 0 ? `${fmt(left)} pc${left === 1 ? '' : 's'} not decided yet.` : `${fmt(-left)} pc${left === -1 ? '' : 's'} more than the ${fmt(held)} on Hold.`
  }
  return null
}

export function HoldDecisionDialog({ session, onClose }: { session: SessionWithOrder; onClose: () => void }) {
  const queryClient = useQueryClient()
  const { toast } = useApp()
  const { data, isLoading } = useSessionDefects(session.id)
  const holds = (data?.defects ?? []).filter((d) => d.disposition === 'Hold')
  /** The lines typed per defect, before they are saved. A defect starts with one line of all its pieces. */
  const [typed, setTyped] = useState<Record<string, Line[]>>({})
  const [savingId, setSavingId] = useState<string | null>(null)
  const linesOf = (id: string, qty: number): Line[] => typed[id] ?? [{ disposition: null, qty: fmt(qty), notes: '' }]
  const setLines = (id: string, qty: number, change: (lines: Line[]) => Line[]) => setTyped((t) => ({ ...t, [id]: change(t[id] ?? linesOf(id, qty)) }))

  async function decide(id: string) {
    const d = holds.find((x) => x.id === id)
    if (!d || savingId) return
    const lines = linesOf(id, d.qty)
    if (holdLinesProblem(d.qty, lines)) return
    setSavingId(id)
    try {
      await decideHold(queryClient, id, { version: d.version, lines: lines.map((l) => ({ disposition: l.disposition!, qty: Number(l.qty), notes: l.notes.trim() })) })
      setTyped((t) => { const { [id]: _done, ...rest } = t; return rest })
      toast(`"${d.defectName}" — ${lines.map((l) => `${fmt(Number(l.qty))} ${l.disposition}`).join(', ')}. The change is in the audit log.`, 'success')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save the decision.', 'error')
    } finally {
      setSavingId(null)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      icon={<PauseCircle className="h-5 w-5" />}
      title={
        <span>
          On Hold
          {holds.length > 0 && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">{holds.length}</span>}
        </span>
      }
      footer={
        <Button className="min-h-[48px]" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="mb-4 rounded-xl bg-slate-50 px-3 py-2 text-sm dark:bg-slate-800/60">
        <span className="font-bold">{session.order?.orderNumber ?? 'For stock'}</span>
        <span className="text-muted"> · session #{session.seq}</span>
        {session.order?.item && (
          <span className="block truncate text-xs text-muted" dir="auto">
            {session.order.item}
          </span>
        )}
      </div>

      {isLoading ? (
        <p className="py-8 text-center text-sm text-muted">Loading…</p>
      ) : holds.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center">
          <CheckCircle2 className="h-8 w-8 text-emerald-500" />
          <p className="text-sm font-semibold">Nothing on Hold in this session.</p>
          <p className="text-xs text-muted">Every defect here has its decision.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {holds.map((d) => {
            const lines = linesOf(d.id, d.qty)
            const saving = savingId === d.id
            const problem = holdLinesProblem(d.qty, lines)
            const update = (index: number, patch: Partial<Line>) => setLines(d.id, d.qty, (all) => all.map((l, i) => (i === index ? { ...l, ...patch } : l)))
            return (
              <li key={d.id} className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3 dark:border-amber-500/30 dark:bg-amber-500/5 sm:p-4">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <p dir="auto" className="min-w-0 flex-1 text-base font-bold leading-snug">
                    {d.defectName}
                  </p>
                  <span className="flex shrink-0 flex-wrap items-center gap-1.5 text-xs font-semibold">
                    <span className="rounded-full bg-white px-2 py-0.5 tabular-nums text-slate-600 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
                      Sample {session.seq}-{d.sampleIndex}
                    </span>
                    <span className="rounded-full bg-white px-2 py-0.5 tabular-nums text-slate-600 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700">
                      {fmt(d.qty)} pc{d.qty === 1 ? '' : 's'} on Hold
                    </span>
                  </span>
                </div>
                {d.notes && (
                  <p dir="auto" className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    {d.notes}
                  </p>
                )}

                {/* The decision, line by line: the pieces split as they were found (20 repaired, 80 scrapped…). */}
                <fieldset disabled={saving} className="mt-3 space-y-2">
                  <legend className="sr-only">Decision lines for {d.defectName}</legend>
                  {lines.map((line, index) => (
                    <div key={index} className="rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-muted">Line {index + 1}</span>
                        {lines.length > 1 && (
                          <button type="button" className="icon-btn h-8 w-8" aria-label={`Remove line ${index + 1}`} onClick={() => setLines(d.id, d.qty, (all) => all.filter((_, i) => i !== index))}>
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" role="radiogroup" aria-label={`Decision of line ${index + 1}`}>
                        {CHOICES.map((c) => {
                          const Icon = c.icon
                          const on = line.disposition === c.value
                          return (
                            <button
                              key={c.value}
                              type="button"
                              role="radio"
                              aria-checked={on}
                              onClick={() => update(index, { disposition: c.value })}
                              className={cn(
                                'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold ring-1 transition-colors',
                                on ? c.on : cn('bg-white dark:bg-slate-900', c.off),
                              )}
                            >
                              <Icon className="h-4 w-4 shrink-0" />
                              <span className="text-center leading-tight">{c.label}</span>
                            </button>
                          )
                        })}
                      </div>
                      <div className="mt-2 grid gap-2 sm:grid-cols-[8rem_1fr]">
                        <label className="block">
                          <span className="label">Quantity</span>
                          <input className="input" type="number" inputMode="decimal" min={0} step="any" aria-label={`Quantity of line ${index + 1}`} value={line.qty} onChange={(e) => update(index, { qty: e.target.value })} />
                        </label>
                        <label className="block">
                          <span className="label">Notes</span>
                          <input className="input" dir="auto" maxLength={1000} aria-label={`Notes of line ${index + 1}`} placeholder="Optional" value={line.notes} onChange={(e) => update(index, { notes: e.target.value })} />
                        </label>
                      </div>
                    </div>
                  ))}
                </fieldset>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <Button
                    disabled={saving || lines.length >= HOLD_DECISION_MAX_LINES}
                    onClick={() =>
                      setLines(d.id, d.qty, (all) => {
                        const left = d.qty - all.reduce((sum, l) => sum + (Number(l.qty) > 0 ? Number(l.qty) : 0), 0)
                        return [...all, { disposition: null, qty: left > 0 ? fmt(left) : '', notes: '' }]
                      })
                    }
                  >
                    <Plus className="h-4 w-4" />
                    Add line
                  </Button>
                  <Button variant="primary" className="min-h-[44px]" disabled={!!problem || saving} onClick={() => void decide(d.id)}>
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    {saving ? 'Saving…' : 'Save decision'}
                  </Button>
                </div>
                {problem && <p role="status" className="mt-1 text-right text-xs text-amber-700 dark:text-amber-300">{problem}</p>}
              </li>
            )
          })}
        </ul>
      )}
    </Modal>
  )
}
