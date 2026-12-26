// ============================================================================
// Forms: changing a form before it is printed, for whoever may issue forms.
// A value is pressed on the form and written over here, or the assistant is
// asked: what it proposes is shown on the form and beside its old value, and
// nothing of it is used until the person says so. The records never change.
// ============================================================================

import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, Loader2, PencilLine, Sparkles, Undo2, X } from 'lucide-react'
import { FORM_ASSIST_FIELDS_MAX, FORM_ASSIST_REQUEST_MAX, FORM_EDITS_MAX, FORM_EDIT_TEXT_MAX, type FormEdit, type FormSourceQuery } from '@qc/shared/issuedForms'
import { Button, Card, Field } from '@/components/ui'
import { askFormAssist } from '@/services/issuedForms'
import { useAiMe } from '@/services/queries'
import { changed, type SheetEdit, type SheetField } from './edits'

/** What the assistant proposes for a value, and what the value was then. */
export interface Proposal {
  anchor: string
  from: string
  to: string
}
interface Turn {
  request: string
  reply: string
  refused: string[]
}

const shown = (v: string) => (v === '' ? <i className="text-muted">blank</i> : <span dir="auto" className="whitespace-pre-line break-words">{v}</span>)

/** One value, as it was and as it is to be. */
export function ChangeLine({ name, from, to, children }: { name: string; from: string; to: string; children?: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 py-2">
      <div className="min-w-0 flex-1">
        <span className="block font-semibold" dir="auto">{name}</span>
        <span className="flex flex-wrap items-center gap-x-2">{shown(from)}<ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted" aria-label="changed to" /><b className="min-w-0">{shown(to)}</b></span>
      </div>
      {children}
    </li>
  )
}

function Assistant({ fields, source, proposals, onPropose, onAccept }: { fields: SheetField[]; source: FormSourceQuery; proposals: Proposal[]; onPropose: (p: Proposal[]) => void; onAccept: (p: Proposal[]) => void }) {
  const [request, setRequest] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const asking = useRef<AbortController | null>(null)
  useEffect(() => () => asking.current?.abort(), [])
  const byAnchor = useMemo(() => new Map(fields.map((f) => [f.anchor, f])), [fields])
  // As they stand when the answer comes: one left out meanwhile does not come back.
  const standing = useRef(proposals)
  standing.current = proposals
  const last = turns.at(-1)

  const ask = async () => {
    const text = request.trim()
    if (!text || busy) return
    const stop = new AbortController()
    asking.current = stop
    setBusy(true)
    setError('')
    try {
      const answer = await askFormAssist({ source, fields: fields.map(({ cell, name, value }) => ({ cell, name, value })), request: text, before: turns.slice(-6).map(({ request: r, reply }) => ({ request: r, reply })) }, stop.signal)
      if (stop.signal.aborted) return
      const asked = new Map(fields.map((f) => [f.cell, f]))
      setTurns((prev) => [...prev, { request: text, reply: answer.reply, refused: answer.refused.map((r) => `${asked.get(r.cell)?.name ?? 'a value'}: ${r.to}`) }])
      const offered = answer.changes.flatMap(({ cell, to }) => { const f = asked.get(cell); return f ? [{ anchor: f.anchor, from: f.value, to }] : [] })
      // What was proposed before and not answered stays, but for the values proposed again.
      onPropose([...standing.current.filter((p) => !offered.some((o) => o.anchor === p.anchor)), ...offered])
      setRequest('')
    } catch (e) {
      if (!stop.signal.aborted) setError(e instanceof Error ? e.message : 'The assistant could not answer.')
    } finally {
      if (!stop.signal.aborted) setBusy(false)
    }
  }
  const drop = (anchor: string) => onPropose(proposals.filter((p) => p.anchor !== anchor))

  return (
    <div className="space-y-3">
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void ask() }}>
        <div className="min-w-0 flex-1">
          <Field label="Ask the assistant to change the form">
            <textarea
              className="input min-h-[40px] resize-y touch:min-h-[44px]"
              rows={1}
              dir="auto"
              value={request}
              maxLength={FORM_ASSIST_REQUEST_MAX}
              placeholder="For example: write the remarks in English"
              onChange={(e) => setRequest(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask() } }}
            />
          </Field>
        </div>
        <Button type="submit" disabled={busy || !request.trim()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {busy ? 'Working…' : 'Ask'}</Button>
      </form>
      <div role="status" className="space-y-2 text-13 empty:hidden">
        {error && <p className="text-danger-700 dark:text-danger-300">{error}</p>}
        {last && !busy && (
          <>
            <p className="text-muted" dir="auto">{last.request}</p>
            {last.reply && <p dir="auto">{last.reply}</p>}
            {last.refused.length > 0 && <p className="text-amber-800 dark:text-amber-300">Not offered, because the figure is neither on the form, in its records nor in your request: {last.refused.join('; ')}.</p>}
            {!last.reply && proposals.length === 0 && last.refused.length === 0 && <p>It proposes no change.</p>}
          </>
        )}
      </div>
      {proposals.length > 0 && (
        <section className="rounded-lg border border-violet-300 bg-violet-50 px-3 py-2 text-13 dark:border-violet-500/40 dark:bg-violet-500/10" aria-label="Proposed changes">
          <h3 className="font-bold">Proposed, not used yet</h3>
          <ul className="max-h-60 divide-y divide-violet-200 overflow-y-auto dark:divide-violet-500/30">
            {proposals.map((p) => {
              const f = byAnchor.get(p.anchor)
              return f && (
                <ChangeLine key={p.anchor} name={f.name} from={f.value} to={p.to}>
                  <button type="button" className="btn-ghost shrink-0 p-2" aria-label={`Leave out: ${f.name}`} onClick={() => drop(p.anchor)}><X className="h-4 w-4" /></button>
                </ChangeLine>
              )
            })}
          </ul>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="primary" onClick={() => onAccept(proposals)}><Check className="h-4 w-4" /> Use {proposals.length === 1 ? 'it' : `these ${proposals.length}`}</Button>
            <Button variant="ghost" onClick={() => onPropose([])}>Leave them out</Button>
          </div>
        </section>
      )}
    </div>
  )
}

/** A list of changes with one more, against what the records give. */
const write = (recorded: SheetField[], list: SheetEdit[], anchor: string, to: string, by: FormEdit['by']) => {
  const f = recorded.find((x) => x.anchor === anchor)
  return f ? changed(list, { cell: f.cell, name: f.name, anchor, from: f.value, to, by }) : list
}

/** The value pressed on the form, to write over. It stays at the top while the form is scrolled, so the value and its place are seen together. */
export function ValueEditor({ recorded, fields, edits, picked, onPick, onEdits }: {
  recorded: SheetField[]
  fields: SheetField[]
  edits: SheetEdit[]
  picked: string | null
  /** Null: done; the focus goes back to the value on the form. */
  onPick: (cell: string | null) => void
  onEdits: (edits: SheetEdit[]) => void
}) {
  const box = useRef<HTMLTextAreaElement>(null)
  const from = recorded.find((f) => f.cell === picked)
  const now = fields.find((f) => f.cell === picked)
  useEffect(() => {
    if (!picked || !box.current) return
    box.current.focus({ preventScroll: true })
    // A value near the top of the screen would be under the box that opened: the form comes down to show it.
    const value = document.querySelector(`[data-cell="${picked}"]`)?.getBoundingClientRect()
    const over = box.current.closest('.sticky')?.getBoundingClientRect()
    if (value && over && value.top < over.bottom) window.scrollBy({ top: value.top - over.bottom - 24 })
  }, [picked])
  if (!from || !now) return <p className="flex items-center gap-2 px-1 text-13 text-muted"><PencilLine className="h-4 w-4 shrink-0" aria-hidden /> Press a value on the form to change it. Only this printed form changes, never the records.</p>
  const done = () => {
    document.querySelector<HTMLElement>(`[data-cell="${from.cell}"]`)?.focus({ preventScroll: true })
    onPick(null)
  }
  return (
    <Card className="sticky top-[4.5rem] z-10 space-y-1 p-3">
      <Field label={from.name}>
        <textarea ref={box} className="input min-h-[40px] resize-y touch:min-h-[44px]" rows={now.value.length > 60 || now.value.includes('\n') ? 3 : 1} dir="auto" maxLength={FORM_EDIT_TEXT_MAX} value={now.value}
          disabled={edits.length >= FORM_EDITS_MAX && !edits.some((e) => e.cell === picked)}
          onChange={(e) => onEdits(write(recorded, edits, from.anchor, e.target.value, 'hand'))}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); done() } }} />
      </Field>
      <div className="flex flex-wrap items-center gap-2 text-13 text-muted">
        <span className="line-clamp-2 min-w-0 flex-1" dir="auto">From the records: {from.value || 'blank'}</span>
        {now.value !== from.value && <Button variant="ghost" onClick={() => onEdits(edits.filter((e) => e.cell !== picked))}><Undo2 className="h-4 w-4" /> Put it back</Button>}
        <Button onClick={done}>Done</Button>
      </div>
    </Card>
  )
}

/** What was changed, what the records took back, and the assistant. Nothing to say, nothing shown. */
export function FormEditor({ recorded, fields, edits, lost, away, source, proposals, onEdits, onForget, onDiscardAway, onPropose }: {
  /** The values as the records give them, and as they read now. */
  recorded: SheetField[]
  fields: SheetField[]
  edits: SheetEdit[]
  /** Changes whose value has changed in the records since. */
  lost: SheetEdit[]
  /** Changes of a page or an item that is not on this sheet now. */
  away: SheetEdit[]
  source: FormSourceQuery
  proposals: Proposal[]
  onEdits: (edits: SheetEdit[]) => void
  onForget: () => void
  onDiscardAway: () => void
  onPropose: (p: Proposal[]) => void
}) {
  const { data: me } = useAiMe()
  const full = edits.length >= FORM_EDITS_MAX
  if (!lost.length && !away.length && !edits.length && !me?.available) return null

  return (
    <Card className="space-y-3 p-4">
      {lost.length > 0 && (
        <div role="status" className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-13 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="min-w-0 flex-1" dir="auto">The records have changed since, so these changes are no longer on the form: {lost.map((e) => `${e.name}: ${e.to || 'blank'}`).join('; ')}.</p>
          <Button variant="ghost" onClick={onForget}>OK</Button>
        </div>
      )}
      {away.length > 0 && (
        <div role="status" className="flex items-start gap-3 text-13 text-amber-800 dark:text-amber-300">
          <p className="min-w-0 flex-1" dir="auto">These changes are of a page or an item that is not on this sheet, and are used only if it is: {away.map((e) => `${e.name}: ${e.to || 'blank'}`).join('; ')}.</p>
          <Button variant="ghost" onClick={onDiscardAway}>Discard {away.length === 1 ? 'it' : 'them'}</Button>
        </div>
      )}
      {full && <p className="text-13 text-amber-800 dark:text-amber-300">A form takes at most {FORM_EDITS_MAX} changes.</p>}
      {edits.length > 0 && (
        <details className="text-13">
          <summary className="cursor-pointer font-bold touch:min-h-[44px]">{edits.length === 1 ? '1 change' : `${edits.length} changes`}</summary>
          <ul className="max-h-60 divide-y divide-slate-200 overflow-y-auto dark:divide-slate-700">
            {edits.map((e) => (
              <ChangeLine key={e.cell} name={e.by === 'assistant' ? `${e.name} (assistant)` : e.name} from={e.from} to={e.to}>
                <button type="button" className="btn-ghost shrink-0 p-2" aria-label={`Put back: ${e.name}`} onClick={() => onEdits(edits.filter((x) => x !== e))}><Undo2 className="h-4 w-4" /></button>
              </ChangeLine>
            ))}
          </ul>
          {edits.length > 1 && <Button variant="ghost" className="mt-1" onClick={() => onEdits([])}><Undo2 className="h-4 w-4" /> Put all back</Button>}
        </details>
      )}
      {me?.available && fields.length > FORM_ASSIST_FIELDS_MAX && <p className="text-13 text-muted">The assistant takes fewer items at a time: untick some to ask it.</p>}
      {me?.available && fields.length <= FORM_ASSIST_FIELDS_MAX && (
        <Assistant fields={fields} source={source} proposals={proposals} onPropose={onPropose}
          onAccept={(list) => { onEdits(list.reduce((all, p) => write(recorded, all, p.anchor, p.to, 'assistant'), edits).slice(0, FORM_EDITS_MAX)); onPropose([]) }} />
      )}
    </Card>
  )
}
