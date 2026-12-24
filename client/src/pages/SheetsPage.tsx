// ============================================================================
// Reports: the inspection record printed on the factory's own controlled
// forms. Two kinds:
//   • Check sheet — one session on its form (the STAM and Gasparini check
//     sheets F-Q-02-05…19, the welding station's F-PD-03-07…10): pick the
//     session, the form is suggested from its item and machine and can be
//     changed; its samples fill the time columns, its readings the rows.
//   • Daily inspection sheet (F-Q-02-04) — every session sampled on a day,
//     in one factory or all.
// What is on the screen is what prints (Print / PDF) and what the workbook
// holds (Excel, for whoever may export records): one layout draws all three.
// A form can also be printed blank, as the paper is.
// ============================================================================

import { useMemo, useState } from 'react'
import { FileSpreadsheet, FileText, Loader2, Printer, Search } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import type { HistoryFilters } from '@qc/shared/api'
import { NON_STANDARD, type SavedCustomSheet, type InspectionSheetsResponse } from '@qc/shared/inspectionSheets'
import { BUILTIN_RESOLVED_STYLE, type ResolvedReportStyle } from '@qc/shared/reportStyles'
import { Button, Card, EmptyState, Field, Input, Select } from '@/components/ui'
import { usePrint } from '@/components/print/usePrint'
import { buildCustomSheet, sheetDate, buildDailySheet, buildFormSheet } from '@/components/sheets/build'
import { PaperSheets, SheetPreview } from '@/components/sheets/GridSheet'
import type { GPage } from '@/components/sheets/grid'
import { DAILY_FORM, FORM_TEMPLATES, suggestTemplate, templateById } from '@/components/sheets/templates'
import { api, qs } from '@/lib/api'
import { usePersistedState } from '@/lib/usePersistedState'
import { cn, formatDateTime, saveBlob } from '@/lib/utils'
import { loadFormMedia, writeFormWorkbook } from '@/lib/xlsxForm'
import { useDebounced, useHistory, useMaster } from '@/services/queries'
import { useApp } from '@/store/AppContext'
import { useAuth } from '@/store/AuthContext'

/** The forms lie on the page. */
const LANDSCAPE: ResolvedReportStyle = { ...BUILTIN_RESOLVED_STYLE, spec: { ...BUILTIN_RESOLVED_STYLE.spec, orientation: 'landscape' } }

const pad = (n: number) => String(n).padStart(2, '0')
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const DAY = /^\d{4}-\d{2}-\d{2}$/

type Mode = 'check' | 'daily'

function useSheets(query: { sessionId?: string; day?: string; factory?: string }, enabled: boolean) {
  return useQuery({
    queryKey: ['sessions', 'sheets', query],
    queryFn: () => api<InspectionSheetsResponse>(`/sessions/sheets${qs({ ...query })}`),
    enabled,
  })
}

/** Print / PDF and Excel for the pages on the screen. */
function SheetActions({ pages, title, day, blank }: { pages: GPage[] | null; title: string; day?: string; blank?: () => GPage[] }) {
  const { can } = useAuth()
  const { toast } = useApp()
  const printer = usePrint()
  const [busy, setBusy] = useState(false)
  const print = (what: GPage[], name: string) => printer.print(<PaperSheets pages={what} />, { title: name, day, style: LANDSCAPE, bare: true })
  const excel = async () => {
    if (!pages || busy) return
    setBusy(true)
    try {
      const bytes = writeFormWorkbook(pages, await loadFormMedia(pages))
      saveBlob(`${title}${day ? ` ${day}` : ''}.xlsx`.replace(/[\\/:*?"<>|]/g, ' '), new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The workbook could not be made.', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="primary" disabled={!pages} onClick={() => pages && print(pages, title)}>
        <Printer className="h-4 w-4" /> Print / PDF
      </Button>
      {can('export-records') && (
        <Button disabled={!pages || busy} onClick={() => void excel()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />} Excel
        </Button>
      )}
      {blank && (
        <Button variant="ghost" onClick={() => print(blank(), `${title} (blank)`)}>
          <FileText className="h-4 w-4" /> Blank form
        </Button>
      )}
      {printer.node}
    </div>
  )
}

function CheckSheets({ factories, custom }: { factories: string[]; custom?: SavedCustomSheet }) {
  const [coil, setCoil] = useState('')
  const [day, setDay] = useState('')
  const today = useMemo(() => localDay(new Date()), [])
  const weekAgo = useMemo(() => localDay(new Date(Date.now() - 6 * 86_400_000)), [])
  const [from, setFrom] = useState(weekAgo)
  const [to, setTo] = useState(today)
  const [factory, setFactory] = usePersistedState('qc-sheets:factory', 'all')
  const [term, setTerm] = useState('')
  const search = useDebounced(term.trim(), 300)
  const [sessionId, setSessionId] = useState<string | null>(null)
  // The form chosen for an item is remembered on this device: the next session of the item opens on it.
  const [chosen, setChosen] = usePersistedState<Record<string, string>>('qc-sheets:forms', {})
  const [lengthCheck, setLengthCheck] = usePersistedState('qc-sheets:length-check', false)

  const filters = useMemo(() => {
    const f: HistoryFilters = {}
    if (DAY.test(from)) f.from = from
    if (DAY.test(to)) f.to = to
    if (factory !== 'all') f.factory = factory
    if (search) f.q = search
    return f
  }, [from, to, factory, search])
  const rangeOk = !(filters.from && filters.to && filters.from > filters.to)
  const list = useHistory(filters, 60, rangeOk)
  const sessions = list.data?.sessions ?? []
  const sheet = useSheets({ sessionId: sessionId ?? undefined }, sessionId !== null)
  const session = sheet.data?.sessions[0] ?? null

  const formKey = session ? session.itemCode || session.item : ''
  const formId = session ? (chosen[formKey] && templateById(chosen[formKey]) ? chosen[formKey] : suggestTemplate(session)) : FORM_TEMPLATES[0].id
  const template = templateById(formId) ?? FORM_TEMPLATES[0]
  const timeZone = sheet.data?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const pages = useMemo(() => session
    ? custom ? buildCustomSheet(custom, session, timeZone, day, coil) : buildFormSheet(template, session, { timeZone, lengthCheck })
    : null, [session, template, timeZone, lengthCheck, custom, day, coil])
  const [blankId, setBlankId] = useState(FORM_TEMPLATES[0].id)
  const blankTemplate = session ? template : (templateById(blankId) ?? FORM_TEMPLATES[0])

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <Card className="space-y-3 p-4 lg:sticky lg:top-4 lg:self-start">
        <div className="grid grid-cols-2 gap-2">
          <Field label="From"><Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        <Field label="Factory">
          <Select value={factory} onChange={(e) => setFactory(e.target.value)}>
            <option value="all">All factories</option>
            {factories.map((f) => <option key={f} value={f}>{f}</option>)}
          </Select>
        </Field>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <Input value={term} onChange={(e) => setTerm(e.target.value)} maxLength={120} placeholder="Order, item, machine, inspector" aria-label="Search the sessions" className="pl-9" dir="auto" />
        </div>
        {!rangeOk ? (
          <p className="text-13 text-danger-700 dark:text-danger-300">The range ends before it starts.</p>
        ) : list.isLoading ? (
          <p className="flex items-center gap-2 py-4 text-13 text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading the sessions…</p>
        ) : list.isError ? (
          <p className="text-13 text-danger-700 dark:text-danger-300">The sessions could not be loaded. <button type="button" className="font-semibold underline" onClick={() => void list.refetch()}>Try again</button></p>
        ) : sessions.length === 0 ? (
          <p className="py-4 text-13 text-muted">No sessions in these days. Widen the days or clear the search.</p>
        ) : (
          <ul className="max-h-[55vh] space-y-1 overflow-y-auto pr-1" aria-label="Sessions">
            {sessions.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  aria-pressed={s.id === sessionId}
                  onClick={() => { setCoil(''); setDay(''); setSessionId(s.id) }}
                  className={cn(
                    'w-full rounded-lg border px-3 py-2 text-left text-13 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 touch:min-h-[44px]',
                    s.id === sessionId ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/15' : 'border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800',
                  )}
                >
                  <span className="block truncate font-semibold" dir="auto">{s.order?.item || `Session #${s.seq}`}</span>
                  <span className="block truncate text-muted">
                    {s.order?.orderNumber ? `${s.order.orderNumber} · ` : ''}Machine {s.workCenterCode} · {formatDateTime(s.startedAt)} · {s.sampleCount ?? 0} samples
                  </span>
                </button>
              </li>
            ))}
            {list.data?.hasMore && <li className="px-1 py-2 text-xs text-muted">The newest {sessions.length} are listed. Narrow the days or search to find an older one.</li>}
          </ul>
        )}
      </Card>

      <div className="min-w-0 space-y-3">
        <Card className="flex flex-wrap items-end gap-3 p-4">
          {custom ? <>
            <Field label="Coil"><Select value={coil} onChange={e => setCoil(e.target.value)}>
              <option value="">All coils</option>
              {Array.from(new Set(session?.samples.flatMap(s => s.coils.map(c => c.coilNumber)))).map(c => <option key={c}>{c}</option>)}
            </Select></Field>
            <Field label="Day"><Select value={day} onChange={e => setDay(e.target.value)}>
              <option value="">All days</option>
              {Array.from(new Set(session?.samples.map(s => sheetDate(s.recordedAt, timeZone)))).map(d => <option key={d}>{d}</option>)}
            </Select></Field>
            <SheetActions pages={pages} title={custom.name} />
          </> : <>
          <div className="min-w-[16rem] flex-1">
            <Field label="Form" hint={session ? 'Suggested from the item and its machine. Change it if the item belongs on another form.' : 'Pick a session to fill a form, or print one blank.'}>
              <Select
                value={session ? formId : blankId}
                onChange={(e) => (session ? setChosen((prev) => ({ ...prev, [formKey]: e.target.value })) : setBlankId(e.target.value))}
              >
                {FORM_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </Select>
            </Field>
          </div>
          {blankTemplate.lengthCheck && (
            <label className="flex min-h-[40px] items-center gap-2 text-13 touch:min-h-[44px]">
              <input type="checkbox" className="h-4 w-4" checked={lengthCheck} onChange={(e) => setLengthCheck(e.target.checked)} /> Length check page
            </label>
          )}
          <SheetActions
            pages={pages}
            title={`${template.code.replace(/\s+/g, '')}${session ? ` ${session.orderNumber || `session ${session.seq}`}` : ''}`}
            blank={() => buildFormSheet(blankTemplate, null, { timeZone, lengthCheck })}
          />
          </>}
        </Card>
        {sessionId === null ? (
          <EmptyState icon={<FileText className="h-6 w-6" />} title="Pick a session" hint="Its samples, readings, quantities and coils are laid on the form you choose, ready to print or export." />
        ) : sheet.isLoading ? (
          <p className="flex items-center gap-2 py-8 text-13 text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading the session…</p>
        ) : sheet.isError || !session || !pages ? (
          <p className="py-8 text-13 text-danger-700 dark:text-danger-300">This session could not be loaded. <button type="button" className="font-semibold underline" onClick={() => void sheet.refetch()}>Try again</button></p>
        ) : (
          <>
            {session.samples.length === 0 && <p className="text-13 text-muted">This session has no samples: the form shows its order only.</p>}
            <SheetPreview pages={pages} />
          </>
        )}
      </div>
    </div>
  )
}

function DailySheet({ factories }: { factories: string[] }) {
  const [day, setDay] = useState(() => localDay(new Date()))
  const [factory, setFactory] = usePersistedState('qc-sheets:factory', 'all')
  const valid = DAY.test(day)
  const sheet = useSheets({ day: valid ? day : undefined, factory: factory === 'all' ? undefined : factory }, valid)
  const timeZone = sheet.data?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const factoryName = factory === 'all' ? 'All' : factory
  const pages = useMemo(() => (sheet.data ? buildDailySheet(sheet.data.sessions, { timeZone, day, factory: factoryName }) : null), [sheet.data, timeZone, day, factoryName])
  return (
    <div className="space-y-3">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <Field label="Day"><Input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
        <Field label="Factory">
          <Select value={factory} onChange={(e) => setFactory(e.target.value)}>
            <option value="all">All factories</option>
            {factories.map((f) => <option key={f} value={f}>{f}</option>)}
          </Select>
        </Field>
        <SheetActions pages={pages} title={`Inspection Sheet ${DAILY_FORM.code.replace(/\s+/g, '')}`} day={valid ? day : undefined} blank={() => buildDailySheet(null, { timeZone, day, factory: factoryName })} />
      </Card>
      {!valid ? (
        <p className="py-8 text-13 text-muted">Choose a day.</p>
      ) : sheet.isLoading ? (
        <p className="flex items-center gap-2 py-8 text-13 text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading the day…</p>
      ) : sheet.isError || !pages ? (
        <p className="py-8 text-13 text-danger-700 dark:text-danger-300">The day could not be loaded. <button type="button" className="font-semibold underline" onClick={() => void sheet.refetch()}>Try again</button></p>
      ) : (
        <>
          <p className="text-13 text-muted">
            {sheet.data!.sessions.length === 0 ? 'No session was sampled on this day: the sheet is blank.' : `${sheet.data!.sessions.length} ${sheet.data!.sessions.length === 1 ? 'session' : 'sessions'} sampled on this day (the factory's day, 08:00 to 08:00).`}
            {sheet.data!.truncated && ' More matched than one sheet holds: choose a factory.'}
          </p>
          <SheetPreview pages={pages} />
        </>
      )}
    </div>
  )
}

function PersonalSheets({ factories }: { factories: string[] }) {
  const sheets = useQuery({ queryKey: ['custom-sheets'], queryFn: () => api<SavedCustomSheet[]>('/sessions/custom-sheets') })
  const [id, setId] = useState('')
  const chosen = sheets.data?.find(s => s.id === id) ?? sheets.data?.[0]
  return <>
    <Card className="space-y-2 p-4">
      <strong>{NON_STANDARD}</strong>
      {sheets.isLoading ? <p>Loading…</p> : sheets.isError ? <p>Could not load sheets.</p> : chosen ?
        <Field label="Sheet and version"><Select value={chosen.id} onChange={e => setId(e.target.value)}>
          {sheets.data?.map(s => <option key={s.id} value={s.id}>{s.name} · v{s.version} · {s.label}</option>)}
        </Select></Field> : <p>Ask the assistant to design an inspection sheet and save its preview here.</p>}
    </Card>
    {chosen && <CheckSheets key={chosen.id} factories={factories} custom={chosen} />}
  </>
}

export function SheetsPage() {
  const [personal, setPersonal] = useState(false)
  const [mode, setMode] = usePersistedState<Mode>('qc-sheets:mode', 'check')
  const { data: machines = [] } = useMaster('machines')
  const factories = useMemo(() => Array.from(new Set(machines.map((m) => m.factory?.trim() ?? '').filter(Boolean))).sort((a, b) => a.localeCompare(b)), [machines])
  const tabs: { id: Mode; label: string }[] = [
    { id: 'check', label: 'Check sheet' },
    { id: 'daily', label: 'Daily inspection sheet' },
  ]
  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <header className="flex flex-wrap items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
          <Printer className="h-5 w-5" />
        </span>
        <div className="min-w-[12rem] flex-1">
          <h1 className="text-2xl font-bold tracking-tight">Reports</h1>
          <p className="text-13 text-muted">The inspection record on the factory&rsquo;s forms: print it, save it as PDF or export it to Excel.</p>
        </div>
        <div className="flex gap-1">
          <Button aria-pressed={!personal} variant={!personal ? 'primary' : undefined} onClick={() => setPersonal(false)}>Standard</Button>
          <Button aria-pressed={personal} variant={personal ? 'primary' : undefined} onClick={() => setPersonal(true)}>Non-standard</Button>
        </div>
        {!personal && <div role="tablist" aria-label="Kind of report"  className="inline-flex max-w-full rounded-full border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-900">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={mode === t.id}
              onClick={() => setMode(t.id)}
              className={cn('min-h-[36px] rounded-full px-4 text-13 font-semibold transition-colors touch:min-h-[44px]', mode === t.id ? 'bg-action text-white' : 'text-muted hover:text-slate-900 dark:hover:text-slate-100')}
            >
              {t.label}
            </button>
          ))}
        </div>}
      </header>
      {personal ? <PersonalSheets factories={factories} /> : mode === 'daily' ? <DailySheet factories={factories} /> : <CheckSheets factories={factories} />}
    </div>
  )
}
