// ============================================================================
// Forms: the factory's own forms filled from the records. Two kinds:
//   • Standard forms: each machine's controlled forms (components/sheets/
//     StandardForms), a sheet for one day.
//   • Customized forms: a person's own sheets, designed with the assistant,
//     filled from one session. They say on every page that they are not issued.
//   • Issued forms (administrators): each as it was printed, to print again.
// ============================================================================

import { useMemo, useState } from 'react'
import { FileText, Loader2, Printer, Search } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import type { HistoryFilters } from '@qc/shared/api'
import { NON_STANDARD, type SavedCustomSheet, type InspectionSheetsResponse } from '@qc/shared/inspectionSheets'
import { Card, EmptyState, Field, Input, Select } from '@/components/ui'
import { buildCustomSheet, sheetDate } from '@/components/sheets/build'
import { SheetPreview } from '@/components/sheets/GridSheet'
import { SheetActions } from '@/components/sheets/SheetActions'
import { IssuedForms } from '@/components/sheets/IssuedForms'
import { StandardForms, type SheetEdits } from '@/components/sheets/StandardForms'
import { api, qs } from '@/lib/api'
import { useHoldUpdates } from '@/lib/appUpdate'
import { usePersistedState } from '@/lib/usePersistedState'
import { cn, formatDateTime } from '@/lib/utils'
import { useDebounced, useHistory, useMaster } from '@/services/queries'
import { useAuth } from '@/store/AuthContext'

const pad = (n: number) => String(n).padStart(2, '0')
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const DAY = /^\d{4}-\d{2}-\d{2}$/

type Kind = 'standard' | 'custom' | 'issued'

function useSheets(query: { sessionId?: string }, enabled: boolean) {
  return useQuery({
    queryKey: ['sessions', 'sheets', query],
    queryFn: () => api<InspectionSheetsResponse>(`/sessions/sheets${qs({ ...query })}`),
    enabled,
  })
}

/** One of the person's own sheets, filled from a session they pick. */
function CustomSheetFill({ factories, custom }: { factories: string[]; custom: SavedCustomSheet }) {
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

  const timeZone = sheet.data?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const pages = useMemo(() => (session ? buildCustomSheet(custom, session, timeZone, day, coil) : null), [session, timeZone, custom, day, coil])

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
            <Field label="Coil"><Select value={coil} onChange={e => setCoil(e.target.value)}>
              <option value="">All coils</option>
              {Array.from(new Set(session?.samples.flatMap(s => s.coils.map(c => c.coilNumber)))).map(c => <option key={c}>{c}</option>)}
            </Select></Field>
            <Field label="Day"><Select value={day} onChange={e => setDay(e.target.value)}>
              <option value="">All days</option>
              {Array.from(new Set(session?.samples.map(s => sheetDate(s.recordedAt, timeZone)))).map(d => <option key={d}>{d}</option>)}
            </Select></Field>
            <SheetActions pages={pages} title={custom.name} />
        </Card>
        {sessionId === null ? (
          <EmptyState icon={<FileText className="h-6 w-6" />} title="Pick a session" hint="Its samples, readings, quantities and coils are laid on the sheet, ready to print or export." />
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
    {chosen && <CustomSheetFill key={chosen.id} factories={factories} custom={chosen} />}
  </>
}

const KINDS: { id: Kind; label: string }[] = [
  { id: 'standard', label: 'Standard forms' },
  { id: 'custom', label: 'Customized forms' },
  { id: 'issued', label: 'Issued forms' },
]

export function SheetsPage() {
  const { can } = useAuth()
  const [chosen, setKind] = useState<Kind>('standard')
  const kinds = KINDS.filter((k) => k.id !== 'issued' || can('issue-forms'))
  const kind = kinds.some((k) => k.id === chosen) ? chosen : 'standard'
  const [sheetEdits, setSheetEdits] = useState<SheetEdits>({})
  // An update of the app reloads the page: it waits while a form has changes.
  useHoldUpdates(Object.values(sheetEdits).some((edits) => edits.length > 0))
  const { data: machines = [] } = useMaster('machines')
  const factories = useMemo(() => Array.from(new Set(machines.map((m) => m.factory?.trim() ?? '').filter(Boolean))).sort((a, b) => a.localeCompare(b)), [machines])
  return (
    <div className="mx-auto w-full max-w-7xl space-y-4">
      <header className="flex flex-wrap items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
          <Printer className="h-5 w-5" />
        </span>
        <div className="min-w-[12rem] flex-1">
          <h1 className="text-2xl font-bold tracking-tight">Forms</h1>
          <p className="text-13 text-muted">The factory&rsquo;s own forms, filled from what was recorded: print them, save them as PDF or export them to Excel.</p>
        </div>
        <div role="tablist" aria-label="Kind of form" className="inline-flex max-w-full rounded-full border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-900">
          {kinds.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={kind === t.id}
              onClick={() => setKind(t.id)}
              className={cn('min-h-[36px] rounded-full px-4 text-13 font-semibold transition-colors touch:min-h-[44px]', kind === t.id ? 'bg-action text-white' : 'text-muted hover:text-slate-900 dark:hover:text-slate-100')}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>
      {kind === 'custom' ? <PersonalSheets factories={factories} /> : kind === 'issued' ? <IssuedForms /> : <StandardForms factories={factories} sheetEdits={sheetEdits} setSheetEdits={setSheetEdits} />}
    </div>
  )
}
