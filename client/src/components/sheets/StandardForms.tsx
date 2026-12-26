// ============================================================================
// Forms, the standard ones: choose the day, the factory, the machine and the
// CUS number; what was made or inspected is listed, each item on the form of
// its machine, with what it lacks said beside it. A check sheet holds one
// item; the Inspection Sheet and the Final Inspection hold several of one CUS
// number, day and factory.
// What is on the screen is what prints, less the yellow that marks a blank.
// ============================================================================

import { useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { AlertTriangle, CheckCircle2, CircleDashed, FileCheck2, FileText, Info, Loader2, Printer, Search, ZoomIn } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FORM_REGISTRY, GENERAL_FORM, formRule, formsOfMachine } from '@qc/shared/forms'
import { FORM_RECORDS_MAX, FORM_RECORDS_MAX_DAYS, type FormRecordsResponse } from '@qc/shared/inspectionSheets'
import type { FormSourceQuery } from '@qc/shared/issuedForms'
import { Button, Card, EmptyState, Field, Input, Select } from '@/components/ui'
import { ApiError, api, qs } from '@/lib/api'
import { usePersistedState } from '@/lib/usePersistedState'
import { cn } from '@/lib/utils'
import { issueForm } from '@/services/issuedForms'
import { useDebounced, useMaster } from '@/services/queries'
import { useApp } from '@/store/AppContext'
import { useAuth } from '@/store/AuthContext'
import { buildFormSheet, buildItemsSheet, paperDay, particulars, sheetNumber } from './build'
import { formFields, placeEdits, plainEdits, withEdits, type SheetEdit } from './edits'
import { FormEditor, ValueEditor, type Proposal } from './FormEditor'
import { SheetPreview, type CellTone } from './GridSheet'
import type { GPage } from './grid'
import type { FormNotes } from './notes'
import { buildReport, isReport, reportName } from './reports'
import { MAIN_ONLY, codesOfLines, formLines, groupLines, pagesOfLines, papersOf, scopeOf, whyNotTogether, type FormLine, type Papers } from './selection'
import { SheetActions, useSheetPrint } from './SheetActions'
import { itemKey, templateById } from './templates'

const pad = (n: number) => String(n).padStart(2, '0')
/** The factory's day by this device's clock: before 08:00 it is still yesterday. */
const factoryToday = () => {
  const d = new Date(Date.now() - 8 * 3_600_000)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const DAY = /^\d{4}-\d{2}-\d{2}$/
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const nameOf = (id: string) => { const f = formRule(id)!; return `${f.code}: ${f.name}` }
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function rangeProblem(from: string, to: string): string | null {
  if (!DAY.test(from) || !DAY.test(to)) return 'Choose both days.'
  if (from > to) return 'The range ends before it starts.'
  return (Date.parse(to) - Date.parse(from)) / 86_400_000 >= FORM_RECORDS_MAX_DAYS ? `Choose at most ${FORM_RECORDS_MAX_DAYS} days.` : null
}

/** What the form leaves blank, and what else to know, above the sheet. */
function Notes({ lines }: { lines: { title: string | null; notes: FormNotes }[] }) {
  const problems = lines.filter((l) => l.notes.problems.length > 0)
  const info = lines.filter((l) => l.notes.info.length > 0)
  const list = (of: typeof lines, pick: keyof FormNotes) => (
    <ul className="space-y-0.5">
      {of.map((l, i) => <li key={i} dir="auto">{l.title && <b>{l.title}: </b>}{l.notes[pick].join('. ').replace(/\.?$/, '.')}</li>)}
    </ul>
  )
  return (
    <>
      {problems.length > 0 && (
        <div role="status" className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-13 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1"><b className="block">Look at this before printing</b>{list(problems, 'problems')}</div>
        </div>
      )}
      {info.length > 0 && (
        <div className="flex gap-3 rounded-xl border border-slate-200 px-4 py-3 text-13 text-muted dark:border-slate-700">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">{list(info, 'info')}</div>
        </div>
      )}
    </>
  )
}

function LineRow({ line, on, off, showDay, onPick }: { line: FormLine; on: boolean; off: string | null; showDay: boolean; onPick: () => void }) {
  const { record: r, notes } = line
  const p = particulars(r)
  const box = cn(
    'flex w-full gap-2 rounded-lg border px-3 py-2 text-left text-13 transition-colors touch:min-h-[44px]',
    on ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/15' : 'border-slate-200 dark:border-slate-700',
    off ? 'opacity-60' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800',
    on && 'hover:bg-brand-50 dark:hover:bg-brand-500/15',
  )
  const words = (
    <span className="min-w-0 flex-1">
      <span className="block break-words font-semibold" dir="auto">{p.product || 'Item not named'}</span>
      <span className="block text-muted">
        {[showDay ? paperDay(r.day) : '', r.orderNumber || 'No CUS number', r.factory, `Machine ${r.workCenterCode}`, p.drawing && `Drawing ${p.drawing}`, p.inspector, r.samples.length ? plural(r.samples.length, 'sample') : '', r.quantity === null ? '' : `${sheetNumber(r.quantity)} pcs`].filter(Boolean).join(' · ')}
      </span>
      {off ? <span className="block text-muted">Not on this sheet: {off}</span>
        : r.samples.length > 0 && notes.problems.length > 0 && <span className="block font-semibold text-amber-800 dark:text-amber-300" dir="auto">{notes.problems.join('. ')}</span>}
    </span>
  )
  return (
    <li>
      {line.multi ? (
        <label className={cn(box, 'focus-within:outline focus-within:outline-2 focus-within:outline-brand-500')}>
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={on} disabled={off !== null} onChange={onPick} />
          {words}
        </label>
      ) : (
        <button type="button" aria-pressed={on} onClick={onPick} className={cn(box, 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500')}>{words}</button>
      )}
    </li>
  )
}

/** The changes made, by the item or the items of one sheet (scopeOf): they stay while the page is open, whatever is looked at between. */
export type SheetEdits = Record<string, SheetEdit[]>

export function StandardForms({ factories, sheetEdits, setSheetEdits }: { factories: string[]; sheetEdits: SheetEdits; setSheetEdits: Dispatch<SetStateAction<SheetEdits>> }) {
  const { can } = useAuth()
  const { toast } = useApp()
  const qc = useQueryClient()
  const mayIssue = can('issue-forms')
  const { data: machines = [] } = useMaster('machines')
  const [from, setFrom] = useState(factoryToday)
  const [to, setTo] = useState(factoryToday)
  const [factory, setFactory] = usePersistedState('qc-sheets:factory', 'all')
  const [machine, setMachine] = usePersistedState('qc-sheets:machine', 'all')
  const [term, setTerm] = useState('')
  const cus = useDebounced(term.trim(), 300)
  // The form chosen for an item is remembered on this device: the item opens on it the next time.
  const [chosen, setChosen] = usePersistedState<Record<string, string>>('qc-sheets:forms', {})
  const [lengthCheck, setLengthCheck] = usePersistedState('qc-sheets:length-check', false)
  const [papers, setPapers] = usePersistedState<Papers>('qc-sheets:papers', MAIN_ONLY)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [tickedKeys, setTickedKeys] = useState<string[]>([])
  const [blankId, setBlankId] = useState('')
  const printer = useSheetPrint()
  const sheet = useRef<HTMLDivElement>(null)

  const machineChoices = useMemo(() => machines
    .filter((m) => factory === 'all' || (m.factory ?? '').trim() === factory)
    .sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true })), [machines, factory])
  const chosenMachine = machineChoices.find((m) => m.code === machine)
  const problem = rangeProblem(from, to)
  const query = { from, to, factory: factory === 'all' ? undefined : factory, workCenterCode: chosenMachine?.code, orderNumber: cus || undefined }
  const list = useQuery({
    queryKey: ['sessions', 'form-records', query],
    queryFn: () => api<FormRecordsResponse>(`/sessions/form-records${qs(query)}`),
    enabled: problem === null,
  })
  const timeZone = list.data?.timeZone ?? deviceZone()
  const lines = useMemo(() => formLines(list.data?.records ?? [], chosen, timeZone, papers), [list.data, chosen, timeZone, papers])
  const groups = useMemo(() => groupLines(lines), [lines])

  // Only what the list still holds counts as chosen: a changed filter never prints an item that is out of sight.
  const ticked = lines.filter((l) => l.multi && tickedKeys.includes(l.record.key))
  const open = ticked.length ? null : (lines.find((l) => l.record.key === openKey && !l.multi) ?? null)
  const tickedRecords = ticked.map((l) => l.record)
  const tickedForm = ticked[0]?.form ?? GENERAL_FORM
  const more = ticked.length ? lines.filter((l) => l.multi && !ticked.includes(l) && whyNotTogether(ticked, l) === null) : []
  const template = open?.form ? templateById(open.form) : undefined

  const pages: GPage[] | null = useMemo(() => {
    const drawn = pagesOfLines(ticked.length ? ticked : open ? [open] : [], { timeZone, lengthCheck })
    return drawn.length ? drawn : null
    // The records come from the list and the keys: the arrays above are made anew on every draw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, tickedKeys, openKey, template, timeZone, lengthCheck])

  // Changing the sheet before it is printed, and issuing it. A sheet is known by what is on it.
  const onSheet = ticked.length ? ticked : open ? [open] : []
  const scope = onSheet.length ? scopeOf(onSheet[0]) : ''
  const { live, lost, away } = useMemo(() => placeEdits(pages ?? [], (mayIssue && sheetEdits[scope]) || []), [pages, mayIssue, sheetEdits, scope])
  const recorded = useMemo(() => (mayIssue && pages ? formFields(pages) : []), [mayIssue, pages])
  const drawn = useMemo(() => pages && withEdits(pages, live), [pages, live])
  const fields = useMemo(() => (mayIssue && drawn ? formFields(drawn) : []), [mayIssue, drawn])
  const [pickedCell, setPickedCell] = useState<{ scope: string; anchor: string } | null>(null)
  const [offeredChanges, setOfferedChanges] = useState<{ scope: string; changes: Proposal[] }>({ scope: '', changes: [] })
  const [large, setLarge] = useState(false)
  const [issuing, setIssuing] = useState(false)
  // The same sheet pressed again is the same issue: it prints once more, and is not issued twice.
  const issue = useRef<{ content: string; id: string }>({ content: '', id: '' })
  const cellPicked = (pickedCell?.scope === scope && fields.find((f) => f.anchor === pickedCell.anchor)?.cell) || null
  // A value that changed since it was proposed for is not offered the old proposal.
  const proposed = offeredChanges.scope === scope ? offeredChanges.changes.flatMap((p) => { const f = fields.find((x) => x.anchor === p.anchor); return f && f.value === p.from && f.value !== p.to ? [{ ...p, cell: f.cell }] : [] }) : []
  const source: FormSourceQuery = { ...query, keys: onSheet.map((l) => l.record.key) }
  const tones = new Map<string, CellTone>([...live.map((e) => [e.cell, 'edited'] as const), ...proposed.map((p) => [p.cell, 'proposed'] as const), ...(cellPicked ? [[cellPicked, 'picked'] as const] : [])])
  // What is not on the sheet now, or was lost and not yet seen, is kept beside.
  const setEdits = (edits: SheetEdit[], beside = [...lost, ...away]) => setSheetEdits((prev) => ({ ...prev, [scope]: [...edits, ...beside.filter((e) => !edits.some((x) => x.anchor === e.anchor))] }))
  const pickCell = (cell: string | null) => { const f = fields.find((x) => x.cell === cell); setPickedCell(f ? { scope, anchor: f.anchor } : null) }
  const issueAndPrint = async () => {
    if (!drawn || issuing) return
    const body = { codes: codesOfLines(onSheet), source, records: onSheet.map((l) => l.record), pages: drawn, edits: plainEdits(live) }
    const content = JSON.stringify(body)
    if (issue.current.content !== content) issue.current = { content, id: crypto.randomUUID() }
    setIssuing(true)
    try {
      const issued = await issueForm(qc, { submissionId: issue.current.id, ...body })
      toast(`Form #${issued.number} is issued. It is kept under Issued forms.`, 'success')
      printer.print(issued.pages, `${issued.codes[0]} ${issued.orderNumber} #${issued.number}`, issued.day)
    } catch (e) {
      // Its record changed since: the list is read again, and the sheet shows the record as it is.
      if (e instanceof ApiError && e.status === 409) void list.refetch()
      toast(e instanceof Error ? e.message : 'The form could not be issued.', 'error')
    } finally {
      setIssuing(false)
    }
  }

  const own = open ? formsOfMachine(open.record.factory, open.record.workCenterCode) : chosenMachine ? formsOfMachine(chosenMachine.factory ?? '', chosenMachine.code) : null
  const offered = open ? own!.forms : own ? [...own.forms, ...own.reports] : FORM_REGISTRY.filter((f) => !f.pending)
  // A welding item's papers: the main sheet, and the reports of its station.
  const picked = ticked.length ? ticked : open ? [open] : []
  const reports = picked.length ? formsOfMachine(picked[0].record.factory, picked[0].record.workCenterCode).reports : []
  const shownPapers = picked.length ? papersOf(picked[0].record.factory, picked[0].record.workCenterCode, papers) : { main: true, reports: [] }
  const choosePaper = (id: string, on: boolean) => setPapers((prev) => (id === 'main' ? { ...prev, main: on } : { ...prev, reports: [...prev.reports.filter((x) => x !== id), ...(on ? [id] : [])] }))
  const blank = offered.some((f) => f.id === blankId) ? blankId : offered[0].id
  const shownForm = ticked.length ? tickedForm : open ? (open.form ?? '') : blank
  const lengthPage = templateById(shownForm)?.lengthCheck
  // Where the page is part of every sheet there is nothing to choose.
  const hasLengthPage = lengthPage !== undefined && !lengthPage.references

  const pick = (l: FormLine) => {
    if (l.multi) {
      setOpenKey(null)
      setTickedKeys(ticked.some((x) => x === l) ? tickedRecords.filter((r) => r.key !== l.record.key).map((r) => r.key) : [...tickedRecords.map((r) => r.key), l.record.key])
    } else {
      setTickedKeys([])
      setOpenKey(l.record.key)
      // On a phone the form is under the list: the pick brings it into view.
      if (window.matchMedia('(max-width: 1023px)').matches) requestAnimationFrame(() => sheet.current?.scrollIntoView({ block: 'start' }))
    }
  }
  const chooseForm = (id: string) => (open ? setChosen((prev) => ({ ...prev, [itemKey(open.record)]: id })) : setBlankId(id))
  const showDay = from !== to
  const row = (l: FormLine) => (
    <LineRow key={l.record.key} line={l} showDay={showDay} on={l === open || ticked.includes(l)} off={l.multi && ticked.length ? whyNotTogether(ticked, l) : null} onPick={() => pick(l)} />
  )
  const title = ticked.length ? `${formRule(tickedForm)!.code} ${tickedRecords[0].orderNumber}` : open ? `${formRule(shownForm)?.code ?? 'Form'} ${open.record.orderNumber}` : (formRule(shownForm)?.code ?? 'Form')
  // Said by the list, where “Print the ready” is: the tick boxes themselves stand by an open item only.
  const weldingPapers = lines.find((l) => l.reports.length > 0)
  // A changed form is printed by issuing it, never as the records alone give it.
  const changedReady = groups.ready.filter((l) => mayIssue && sheetEdits[scopeOf(l)]?.length)
  const plainReady = groups.ready.filter((l) => !changedReady.includes(l))
  const printReady = () => printer.print(pagesOfLines(plainReady, { timeZone, lengthCheck }), `Forms ${from === to ? from : `${from} to ${to}`}`)

  return (
    <div className="space-y-4">
      <Card className="grid grid-cols-2 items-start gap-3 p-4 md:grid-cols-3 xl:grid-cols-5">
        <Field label="From"><Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value) }} /></Field>
        <Field label="To"><Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="Factory">
          <Select value={factory} onChange={(e) => { setFactory(e.target.value); setMachine('all') }}>
            <option value="all">All factories</option>
            {factories.map((f) => <option key={f} value={f}>{f}</option>)}
          </Select>
        </Field>
        <Field label="Machine">
          <Select value={chosenMachine?.code ?? 'all'} onChange={(e) => setMachine(e.target.value)}>
            <option value="all">All machines</option>
            {machineChoices.map((m) => <option key={m.id} value={m.code}>{m.displayName || m.code}</option>)}
          </Select>
        </Field>
        <div className="col-span-2 md:col-span-1">
          <Field label="CUS number">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input value={term} onChange={(e) => setTerm(e.target.value)} maxLength={120} placeholder="Any" className="pl-9" dir="auto" />
            </div>
          </Field>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <Card className="max-h-[65vh] space-y-3 overflow-y-auto p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-6rem)] lg:self-start">
          {problem ? (
            <p className="text-13 text-danger-700 dark:text-danger-300">{problem}</p>
          ) : list.isLoading ? (
            <p className="flex items-center gap-2 py-4 text-13 text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading the items…</p>
          ) : list.isError ? (
            <p className="text-13 text-danger-700 dark:text-danger-300">The items could not be loaded. <button type="button" className="font-semibold underline" onClick={() => void list.refetch()}>Try again</button></p>
          ) : lines.length === 0 ? (
            <p className="py-4 text-13 text-muted">Nothing was made or inspected with these filters. Widen the days or clear a filter.</p>
          ) : (
            <>
              {list.data?.truncated && <p className="text-13 text-amber-800 dark:text-amber-300">More than {FORM_RECORDS_MAX} items match and the newest are listed. Choose a machine or fewer days.</p>}
              {ticked.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-13">
                  <b className="flex-1">{plural(ticked.length, 'item')} ticked</b>
                  {more.length > 0 && <Button onClick={() => setTickedKeys([...tickedRecords, ...more.map((l) => l.record)].map((r) => r.key))}>Tick the other {more.length} of this CUS number</Button>}
                  <Button variant="ghost" onClick={() => setTickedKeys([])}>Clear</Button>
                </div>
              )}
              {weldingPapers && <p className="text-13 text-muted">Welding items print: {[...(weldingPapers.main ? ['Main sheet'] : []), ...weldingPapers.reports.map(reportName)].join(', ')}.</p>}
              {groups.look.length > 0 && (
                <section className="space-y-1">
                  <h2 className="flex items-center gap-2 text-13 font-bold text-amber-800 dark:text-amber-300"><AlertTriangle className="h-4 w-4" aria-hidden /> Needs a look <span className="text-muted">{groups.look.length}</span></h2>
                  <ul className="space-y-1">{groups.look.map(row)}</ul>
                </section>
              )}
              {groups.ready.length > 0 && (
                <section className="space-y-1">
                  <h2 className="flex items-center gap-2 text-13 font-bold text-ok-700 dark:text-ok-300"><CheckCircle2 className="h-4 w-4" aria-hidden /> Ready to print <span className="text-muted">{groups.ready.length}</span></h2>
                  <ul className="space-y-1">{groups.ready.map(row)}</ul>
                  {plainReady.length > 0 && <Button className="w-full" onClick={printReady}><Printer className="h-4 w-4" /> Print the {plainReady.length} ready</Button>}
                  {changedReady.length > 0 && <p className="text-13 text-muted">{plural(changedReady.length, 'item')} on a form you changed {changedReady.length === 1 ? 'is' : 'are'} left out: issue that form by itself.</p>}
                </section>
              )}
              {groups.uninspected.length > 0 && (
                <details open={groups.look.length + groups.ready.length === 0 || groups.uninspected.some((l) => ticked.includes(l)) || undefined}>
                  <summary className="flex cursor-pointer items-center gap-2 text-13 font-bold touch:min-h-[44px]"><CircleDashed className="h-4 w-4" aria-hidden /> Made, no inspection recorded <span className="text-muted">{groups.uninspected.length}</span></summary>
                  <ul className="mt-1 space-y-1">{groups.uninspected.map(row)}</ul>
                </details>
              )}
            </>
          )}
          {printer.node}
        </Card>

        <div ref={sheet} className="min-w-0 scroll-mt-20 space-y-3">
          <Card className="flex flex-wrap items-end gap-3 p-4">
            <div className="min-w-[14rem] flex-1">
              <Field label="Form" hint={own?.pending.length ? `${own.pending.map((f) => f.code).join(', ')} is not in the application yet. Until it is, this machine uses the general sheet.` : undefined}>
                <Select value={shownForm} disabled={ticked.length > 0 || offered.length === 1} onChange={(e) => chooseForm(e.target.value)}>
                  {shownForm === '' && <option value="" disabled>Choose the form</option>}
                  {(ticked.length ? [formRule(tickedForm)!] : offered).map((f) => <option key={f.id} value={f.id}>{nameOf(f.id)}</option>)}
                </Select>
              </Field>
            </div>
            {reports.length > 0 && (
              <fieldset className="flex min-h-[40px] flex-wrap items-center gap-x-4 gap-y-1 text-13 touch:min-h-[44px]">
                <legend className="sr-only">What to print</legend>
                {[{ id: 'main', text: 'Main sheet', on: shownPapers.main }, ...reports.map((f) => ({ id: f.id, text: reportName(f.id), on: shownPapers.reports.some((x) => x === f.id) }))].map((x) => (
                  <label key={x.id} className="flex items-center gap-2 touch:min-h-[44px]">
                    {/* One paper at least is always printed. */}
                    <input type="checkbox" className="h-4 w-4" checked={x.on} disabled={x.on && shownPapers.reports.length + Number(shownPapers.main) === 1} onChange={(e) => choosePaper(x.id, e.target.checked)} /> {x.text}
                  </label>
                ))}
              </fieldset>
            )}
            {hasLengthPage && (
              <label className="flex min-h-[40px] items-center gap-2 text-13 touch:min-h-[44px]">
                <input type="checkbox" className="h-4 w-4" checked={lengthCheck} onChange={(e) => setLengthCheck(e.target.checked)} /> Length check page
              </label>
            )}
            <SheetActions
              pages={pages}
              blankOnly={live.length > 0 || proposed.length > 0}
              first={mayIssue && pages && (
                <Button variant="primary" disabled={issuing || proposed.length > 0} title={proposed.length > 0 ? 'Answer the proposed changes first' : undefined} onClick={() => void issueAndPrint()}>
                  {issuing ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileCheck2 className="h-4 w-4" />} Issue and print
                </Button>
              )}
              title={title}
              day={ticked.length ? tickedRecords[0].day : open?.record.day}
              blank={shownForm === '' ? undefined : () => (isReport(shownForm) ? buildReport(shownForm, null, timeZone) : formRule(shownForm)?.multi ? buildItemsSheet(shownForm, null) : buildFormSheet(templateById(shownForm)!, null, { timeZone, lengthCheck }))}
            />
          </Card>
          {pages ? (
            <>
              <Notes lines={ticked.length ? ticked.map((l) => ({ title: l.record.item || l.record.orderNumber, notes: l.notes })) : [{ title: null, notes: open!.notes }]} />
              {mayIssue && drawn ? (
                <>
                  <FormEditor key={scope} recorded={recorded} fields={fields} edits={live} lost={lost} away={away} source={source} proposals={proposed}
                    onEdits={(edits) => setEdits(edits)} onForget={() => setEdits(live, away)} onDiscardAway={() => setEdits(live, lost)}
                    onPropose={(changes) => setOfferedChanges({ scope, changes })} />
                  <ValueEditor recorded={recorded} fields={fields} edits={live} picked={cellPicked} onPick={pickCell} onEdits={(edits) => setEdits(edits)} />
                  <Button variant="ghost" className={large ? undefined : 'lg:hidden'} aria-pressed={large} onClick={() => setLarge((v) => !v)}><ZoomIn className="h-4 w-4" /> {large ? 'Fit the form to the screen' : 'Larger form'}</Button>
                  <SheetPreview pages={withEdits(drawn, proposed)} marks large={large} tones={tones} onPick={pickCell} />
                </>
              ) : <SheetPreview pages={pages} marks />}
            </>
          ) : open ? (
            <EmptyState icon={<FileText className="h-6 w-6" />} title="Choose the form" hint="This machine has several forms, and the item’s name does not say which. The choice is remembered for the item." />
          ) : (
            <EmptyState icon={<FileText className="h-6 w-6" />} title="Pick an item" hint="Its form is filled from the inspection and the production records, ready to print. Items on the Inspection Sheet and the Final Inspection are ticked together when they share the CUS number and the day." />
          )}
        </div>
      </div>
    </div>
  )
}
