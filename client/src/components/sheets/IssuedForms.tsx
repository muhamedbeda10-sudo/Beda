// ============================================================================
// Forms: the forms issued so far, for whoever may issue them. Each opens as
// it was printed, with what was changed before printing, and prints again.
// ============================================================================

import { useMemo, useRef, useState } from 'react'
import { FileText, Loader2, Search } from 'lucide-react'
import { FORM_REGISTRY } from '@qc/shared/forms'
import type { IssuedFormSummary } from '@qc/shared/issuedForms'
import { Card, EmptyState, Field, Input, Button } from '@/components/ui'
import { cn, formatDateTime } from '@/lib/utils'
import { useIssuedForm, useIssuedForms } from '@/services/issuedForms'
import { useDebounced } from '@/services/queries'
import { paperDay } from './build'
import { ChangeLine } from './FormEditor'
import { SheetPreview } from './GridSheet'
import { SheetActions } from './SheetActions'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const formName = (code: string) => FORM_REGISTRY.find((f) => f.code === code)?.name ?? ''
const changes = (n: number) => (n === 0 ? 'no changes' : n === 1 ? '1 change' : `${n} changes`)

function Row({ form: f, on, onPick }: { form: IssuedFormSummary; on: boolean; onPick: () => void }) {
  return (
    <li>
      <button type="button" aria-pressed={on} onClick={onPick} className={cn('w-full rounded-lg border px-3 py-2 text-left text-13 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 touch:min-h-[44px]', on ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/15' : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800')}>
        <span className="block break-words font-semibold" dir="auto">#{f.number} · {f.codes.join(', ')} · {f.items.join(', ') || 'Item not named'}</span>
        <span className="block text-muted" dir="auto">{[f.orderNumber || 'No CUS number', paperDay(f.day), f.factory, f.machine && `Machine ${f.machine}`].filter(Boolean).join(' · ')}</span>
        <span className="block text-muted" dir="auto">{f.issuedByName} · {formatDateTime(f.issuedAt)} · {changes(f.editCount)}</span>
      </button>
    </li>
  )
}

function Opened({ id }: { id: string }) {
  const form = useIssuedForm(id)
  const tones = useMemo(() => new Map(form.data?.edits.map((e) => [e.cell, 'edited' as const])), [form.data])
  if (form.isLoading) return <p className="flex items-center gap-2 py-8 text-13 text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading the form…</p>
  if (form.isError || !form.data) return <p className="py-8 text-13 text-danger-700 dark:text-danger-300">This form could not be loaded. <button type="button" className="font-semibold underline" onClick={() => void form.refetch()}>Try again</button></p>
  const f = form.data
  return (
    <>
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-[12rem] flex-1">
            <h2 className="font-bold">Form #{f.number}</h2>
            <p className="text-13 text-muted" dir="auto">{f.codes.map((c) => `${c} ${formName(c)}`.trim()).join(', ')}. Issued by {f.issuedByName}, {formatDateTime(f.issuedAt)}.</p>
          </div>
          <SheetActions pages={f.pages} title={`${f.codes[0]} ${f.orderNumber} #${f.number}`} day={f.day} />
        </div>
        {f.edits.length > 0 ? (
          <details className="text-13" open={f.edits.length <= 5}>
            <summary className="cursor-pointer font-bold touch:min-h-[44px]">{changes(f.edits.length)} before printing</summary>
            <ul className="max-h-60 divide-y divide-slate-200 overflow-y-auto dark:divide-slate-700">
              {f.edits.map((e) => <ChangeLine key={e.cell} name={e.by === 'assistant' ? `${e.name} (assistant)` : e.name} from={e.from} to={e.to} />)}
            </ul>
          </details>
        ) : <p className="text-13 text-muted">Printed as the records gave it.</p>}
        {f.edits.length > 0 && <p className="text-13 text-muted">The changed values are marked on the screen, not on paper.</p>}
      </Card>
      <SheetPreview pages={f.pages} tones={tones} />
    </>
  )
}

export function IssuedForms() {
  const [term, setTerm] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [id, setId] = useState<string | null>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const q = useDebounced(term.trim(), 300)
  const rangeOk = !(DAY.test(from) && DAY.test(to) && from > to)
  const list = useIssuedForms({ q: q || undefined, from: DAY.test(from) ? from : undefined, to: DAY.test(to) ? to : undefined }, rangeOk)
  const forms = list.data?.pages.flatMap((p) => p.forms) ?? []
  const pick = (f: IssuedFormSummary) => {
    setId(f.id)
    if (window.matchMedia('(max-width: 1023px)').matches) requestAnimationFrame(() => sheet.current?.scrollIntoView({ block: 'start' }))
  }
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <Card className="max-h-[65vh] space-y-3 overflow-y-auto p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-6rem)] lg:self-start">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input value={term} onChange={(e) => setTerm(e.target.value)} maxLength={120} placeholder="Number, form, CUS, item, person" aria-label="Search the issued forms" className="pl-9" dir="auto" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Form’s day from"><Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        {!rangeOk ? (
          <p className="text-13 text-danger-700 dark:text-danger-300">The range ends before it starts.</p>
        ) : list.isLoading ? (
          <p className="flex items-center gap-2 py-4 text-13 text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading the forms…</p>
        ) : list.isError && !forms.length ? (
          <p className="text-13 text-danger-700 dark:text-danger-300">The issued forms could not be loaded. <button type="button" className="font-semibold underline" onClick={() => void list.refetch()}>Try again</button></p>
        ) : forms.length === 0 ? (
          <p className="py-4 text-13 text-muted">{q || from || to ? 'No issued form matches.' : 'No form has been issued yet. Pick an item under Standard forms, then press “Issue and print”.'}</p>
        ) : (
          <>
            <ul className="space-y-1" aria-label="Issued forms">{forms.map((f) => <Row key={f.id} form={f} on={f.id === id} onPick={() => pick(f)} />)}</ul>
            {list.hasNextPage && <Button className="w-full" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Show older forms</Button>}
          </>
        )}
      </Card>
      <div ref={sheet} className="min-w-0 scroll-mt-20 space-y-3">
        {id ? <Opened key={id} id={id} /> : <EmptyState icon={<FileText className="h-6 w-6" />} title="Pick an issued form" hint="It opens as it was printed, with what was changed before printing, ready to print again." />}
      </div>
    </div>
  )
}
