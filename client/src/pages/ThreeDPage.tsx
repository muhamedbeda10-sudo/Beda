// ============================================================================
// §30 — 3D (a trial). Three parts, and two screens that fill the room:
//
//   Measure   the parts as cards — press one to start a piece — and the
//             pieces still in progress, to go on with
//   Records   every piece measured, with its verdict
//   Sites     the sites' racking in 3D, for the quality team on the site
//   Parts     the setup: the parts' models and dimensions (for whoever may)
//
//   /3d/piece/<id>   measuring a piece: the dimensions list and the 3D model
//   /3d/sites/<id>   a site: its model to walk, with the inspection notes pinned on it
//   /3d/parts/<id>   defining a part (/3d/parts/new for a new one)
//
// The module writes only its own tables; nothing in the inspections changes.
// ============================================================================

import { useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Box, ClipboardList, Loader2, Play, Plus, Ruler, Settings2, Warehouse } from 'lucide-react'
import type { ThreeDMeasurementSummary, ThreeDPart, ThreeDResult } from '@qc/shared/threeD'
import { threeDSite } from '@qc/shared/threeDSites'
import { Badge, Button, Card, EmptyState, Field, Input, Modal } from '@/components/ui'
import { FilterBar, FilterSelect, Segmented } from '@/components/ui/PageShell'
import { ScrollX } from '@/components/ui/ScrollX'
import { LoadFailed } from '@/components/ui/ErrorBoundary'
import { MeasureScreen } from '@/components/threeD/MeasureScreen'
import { PartEditor } from '@/components/threeD/PartEditor'
import { SectionThumb } from '@/components/threeD/SectionThumb'
import { SiteScreen } from '@/components/threeD/site/SiteScreen'
import { fmt, resultBadge } from '@/components/threeD/format'
import { newSubmissionId } from '@/lib/utils'
import { useDebounced } from '@/services/queries'
import { useStartThreeDMeasurement, useThreeDMeasurement, useThreeDMeasurements, useThreeDPart, useThreeDParts, useThreeDSites } from '@/services/threeD'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'

type Tab = 'measure' | 'records' | 'sites' | 'parts'

const loading = (what: string) => (
  <p className="flex items-center justify-center gap-2 py-14 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading {what}…</p>
)

export function ThreeDPage() {
  const { section, id } = useParams()
  const { can } = useAuth()
  const navigate = useNavigate()
  const setup = can('manage-3d-setup')

  if (section === 'piece' && id) return <Piece id={id} />
  if (section === 'parts' && id) return setup ? <PartPage id={id} /> : <Navigate to="/3d" replace />
  if (section === 'sites' && id) {
    const site = threeDSite(id)
    return site ? <SiteScreen key={site.id} site={site} /> : <Navigate to="/3d/sites" replace />
  }
  const tab: Tab | undefined = section === undefined ? 'measure' : section === 'records' ? 'records' : section === 'sites' ? 'sites' : section === 'parts' && setup ? 'parts' : undefined
  if (!tab || id) return <Navigate to="/3d" replace />

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented<Tab>
          label="3D"
          value={tab}
          onChange={(t) => navigate(t === 'measure' ? '/3d' : `/3d/${t}`)}
          options={[
            { value: 'measure', label: 'Measure', icon: <Ruler className="h-4 w-4" /> },
            { value: 'records', label: 'Records', icon: <ClipboardList className="h-4 w-4" /> },
            { value: 'sites', label: 'Sites', icon: <Warehouse className="h-4 w-4" /> },
            ...(setup ? [{ value: 'parts' as const, label: 'Parts', icon: <Settings2 className="h-4 w-4" /> }] : []),
          ]}
        />
        <Badge tone="violet" tip="A trial: it keeps its own records and changes nothing in the inspections">Trial</Badge>
      </div>
      {tab === 'measure' ? <MeasureTab /> : tab === 'records' ? <RecordsTab /> : tab === 'sites' ? <SitesTab /> : <PartsTab />}
    </div>
  )
}

function Piece({ id }: { id: string }) {
  const piece = useThreeDMeasurement(id)
  if (piece.isPending) return loading('the piece')
  if (piece.isError) return <LoadFailed what="This piece" error={piece.error} />
  return <MeasureScreen key={piece.data.id} measurement={piece.data} />
}

function PartPage({ id }: { id: string }) {
  const part = useThreeDPart(id === 'new' ? undefined : id)
  if (id === 'new') return <PartEditor />
  if (part.isPending) return loading('the part')
  if (part.isError) return <LoadFailed what="This part" error={part.error} />
  return <PartEditor key={`${part.data.id}:${part.data.version}`} part={part.data} />
}

const sizesLine = (p: ThreeDPart) => `A ${fmt(p.params.a)} · B ${fmt(p.params.b)} · C ${fmt(p.params.c)} · D ${fmt(p.params.d)} · ${fmt(p.params.th)} mm`

function PartCard({ part, action, onOpen }: { part: ThreeDPart; action: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="card card-hover group flex items-center gap-4 p-4 text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
      <SectionThumb params={part.params} className="h-20 w-24 shrink-0" />
      <span className="min-w-0 flex-1">
        <span dir="auto" className="block truncate text-base font-bold text-slate-900 dark:text-white">{part.name}</span>
        <span className="block truncate text-xs tabular-nums text-muted">{sizesLine(part)}</span>
        <span className="mt-1 block truncate text-xs text-muted">
          {part.dimensions.length} dimension{part.dimensions.length === 1 ? '' : 's'} · {part.measurementCount} piece{part.measurementCount === 1 ? '' : 's'} measured{part.modelCode ? ` · ${part.modelCode}` : ''}
        </span>
      </span>
      <span className="hidden shrink-0 items-center gap-1.5 rounded-xl bg-action px-3 py-2 text-sm font-semibold text-white transition-colors group-hover:brightness-[.92] dark:hover:brightness-110 sm:flex">{action}</span>
    </button>
  )
}

function MeasureTab() {
  const { can } = useAuth()
  const navigate = useNavigate()
  const parts = useThreeDParts()
  const open = useThreeDMeasurements({ status: 'open', limit: 12 })
  const [starting, setStarting] = useState<ThreeDPart | null>(null)
  const record = can('record-3d')
  if (parts.isPending) return loading('the parts')
  if (parts.isError) return <LoadFailed what="The parts" error={parts.error} />
  if (parts.data.length === 0) {
    return (
      <EmptyState
        icon={<Box className="h-10 w-10" />}
        title="No 3D part yet"
        hint={can('manage-3d-setup') ? 'Define the first part: its sizes draw the model, its dimensions are placed on it.' : 'Ask whoever sets up 3D to define the first part.'}
        action={can('manage-3d-setup') ? <Button variant="primary" onClick={() => navigate('/3d/parts/new')}><Plus className="h-4 w-4" />New part</Button> : undefined}
      />
    )
  }
  return (
    <div className="space-y-5">
      {(open.data?.measurements.length ?? 0) > 0 && (
        <section aria-label="Pieces in progress">
          <h2 className="mb-2 text-xs font-bold text-muted">In progress</h2>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {open.data!.measurements.map((m) => (
              <button key={m.id} type="button" onClick={() => navigate(`/3d/piece/${m.id}`)} className="card card-hover flex items-center gap-3 p-3 text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                <span className="min-w-0 flex-1">
                  <span dir="auto" className="block truncate text-sm font-semibold text-slate-900 dark:text-white">{m.partName}</span>
                  <span dir="auto" className="block truncate text-xs text-muted">{[m.orderNumber && `Order ${m.orderNumber}`, m.pieceLabel && `Piece ${m.pieceLabel}`, m.createdByName].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="shrink-0 text-end">
                  <span className="block text-sm font-bold tabular-nums">{m.measured} / {m.total}</span>
                  {m.failed > 0 && <span className="block text-[11px] font-semibold text-rose-700 dark:text-rose-300">{m.failed} out</span>}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
      <section aria-label="Parts">
        <h2 className="mb-2 text-xs font-bold text-muted">{record ? 'Choose the part to measure' : 'Parts'}</h2>
        <div className="grid gap-3 lg:grid-cols-2">
          {parts.data.map((p) => <PartCard key={p.id} part={p} action={record ? 'Measure' : 'Records'} onOpen={() => (record ? setStarting(p) : navigate(`/3d/records?part=${p.id}`))} />)}
        </div>
      </section>
      {starting && <StartDialog part={starting} onClose={() => setStarting(null)} />}
    </div>
  )
}

function StartDialog({ part, onClose }: { part: ThreeDPart; onClose: () => void }) {
  const navigate = useNavigate()
  const { toast } = useApp()
  const start = useStartThreeDMeasurement()
  const [submissionId] = useState(newSubmissionId)
  const [orderNumber, setOrderNumber] = useState('')
  const [pieceLabel, setPieceLabel] = useState('')
  const [notes, setNotes] = useState('')
  async function go() {
    try {
      const piece = await start.mutateAsync({ submissionId, partId: part.id, orderNumber, pieceLabel, notes })
      navigate(`/3d/piece/${piece.id}`)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The piece was not started.', 'error')
    }
  }
  return (
    <Modal open size="sm" title="Measure a piece" icon={<Ruler className="h-5 w-5" />} onClose={() => !start.isPending && onClose()} footer={<>
      <Button disabled={start.isPending} onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={start.isPending} onClick={() => void go()}>{start.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}Start</Button>
    </>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void go() }}>
        <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
          <SectionThumb params={part.params} className="h-14 w-16 shrink-0" />
          <div className="min-w-0">
            <p dir="auto" className="truncate text-sm font-bold">{part.name}</p>
            <p className="truncate text-xs tabular-nums text-muted">{part.dimensions.length} dimensions · {sizesLine(part)}</p>
          </div>
        </div>
        <Field label="Order no." hint="Optional"><Input autoFocus dir="auto" maxLength={500} value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} /></Field>
        <Field label="Piece" hint="Optional: its number, the coil, first-off…"><Input dir="auto" maxLength={200} value={pieceLabel} onChange={(e) => setPieceLabel(e.target.value)} /></Field>
        <Field label="Notes" hint="Optional"><Input dir="auto" maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  )
}

const RESULTS: ThreeDResult[] = ['Pass', 'Fail', 'Incomplete']
const resultWord = (m: ThreeDMeasurementSummary) => (m.result === 'Incomplete' && m.status === 'open' ? 'In progress' : m.result)

function RecordsTab() {
  const navigate = useNavigate()
  const parts = useThreeDParts()
  const [search, setSearch] = useState('')
  const [partId, setPartId] = useState(() => new URLSearchParams(window.location.search).get('part') ?? '')
  const [result, setResult] = useState<ThreeDResult | ''>('')
  const [offset, setOffset] = useState(0)
  const q = useDebounced(search, 250)
  const list = useThreeDMeasurements({ q: q || undefined, partId: partId || undefined, result: result || undefined, offset, limit: 50 })
  const change = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); setOffset(0) }
  const chips = [
    ...(partId ? [{ key: 'part', label: `Part: ${parts.data?.find((p) => p.id === partId)?.name ?? '…'}`, onRemove: () => change(setPartId)('') }] : []),
    ...(result ? [{ key: 'result', label: `Result: ${result}`, onRemove: () => change(setResult)('') }] : []),
  ]
  return (
    <div className="space-y-3">
      <FilterBar
        search={{ value: search, onChange: change(setSearch), placeholder: 'Part, order, piece, who…', label: 'Search measured pieces' }}
        filters={<>
          <FilterSelect label="Part" value={partId} onChange={change(setPartId)}><option value="">All parts</option>{(parts.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</FilterSelect>
          <FilterSelect label="Result" value={result} onChange={(v) => change(setResult)(v as ThreeDResult | '')}><option value="">All results</option>{RESULTS.map((r) => <option key={r}>{r}</option>)}</FilterSelect>
        </>}
        chips={chips}
        onReset={() => { setSearch(''); setPartId(''); setResult(''); setOffset(0) }}
        canReset={!!(search || chips.length)}
      />
      {list.isPending ? loading('the records') : list.isError ? <LoadFailed what="The records" error={list.error} /> : list.data.measurements.length === 0 ? (
        <EmptyState icon={<ClipboardList className="h-10 w-10" />} title="No measured piece found" hint={search || chips.length ? 'Try changing the filters.' : 'Pieces appear here as they are measured.'} />
      ) : (
        <Card className="overflow-hidden">
          <ScrollX label="Measured pieces">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-muted dark:bg-slate-800">
                <tr>{['Date', 'Part', 'Order no.', 'Piece', 'Measured', 'Out', 'Result', 'By'].map((h) => <th key={h} scope="col" className="px-3 py-3 font-semibold">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {list.data.measurements.map((m) => (
                  <tr key={m.id} tabIndex={0} className="cursor-pointer hover:bg-slate-50 focus:outline-none focus-visible:bg-brand-50 dark:hover:bg-slate-800/50 dark:focus-visible:bg-brand-500/15" onClick={() => navigate(`/3d/piece/${m.id}`)} onKeyDown={(e) => e.key === 'Enter' && navigate(`/3d/piece/${m.id}`)}>
                    <td className="whitespace-nowrap px-3 py-3 tabular-nums">{new Date(m.createdAt).toLocaleString()}</td>
                    <td dir="auto" className="px-3 py-3 font-semibold">{m.partName}</td>
                    <td dir="auto" className="px-3 py-3">{m.orderNumber || '—'}</td>
                    <td dir="auto" className="px-3 py-3">{m.pieceLabel || '—'}</td>
                    <td className="px-3 py-3 tabular-nums">{m.measured} / {m.total}</td>
                    <td className="px-3 py-3 tabular-nums">{m.failed || '—'}</td>
                    <td className="px-3 py-3"><Badge tone={resultBadge(m.result)}>{resultWord(m)}</Badge></td>
                    <td dir="auto" className="px-3 py-3">{m.createdByName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollX>
        </Card>
      )}
      {list.data && list.data.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
          <span>{list.data.total.toLocaleString()} piece{list.data.total === 1 ? '' : 's'} · {offset + 1}–{offset + list.data.measurements.length}</span>
          <div className="flex gap-2">
            <Button disabled={!offset || list.isFetching} onClick={() => setOffset((v) => Math.max(0, v - 50))}>Previous</Button>
            <Button disabled={!list.data.hasMore || list.isFetching} onClick={() => setOffset((v) => v + 50)}>Next</Button>
          </div>
        </div>
      )}
    </div>
  )
}

/** The sites: each one's racking in 3D, with what is still open on it. */
function SitesTab() {
  const navigate = useNavigate()
  const sites = useThreeDSites()
  if (sites.isPending) return loading('the sites')
  if (sites.isError) return <LoadFailed what="The sites" error={sites.error} />
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">A site’s racking drawn in 3D from its layout drawing. Walk it, read the drawing’s dimensions on it, and pin inspection notes on the place they concern.</p>
      <div className="grid gap-3 lg:grid-cols-2">
        {sites.data.map((s) => (
          <button key={s.id} type="button" onClick={() => navigate(`/3d/sites/${s.id}`)} className="card card-hover group flex items-center gap-4 p-4 text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
            <span className="grid h-20 w-24 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500"><Warehouse className="h-10 w-10" /></span>
            <span className="min-w-0 flex-1">
              <span dir="auto" className="block truncate text-base font-bold text-slate-900 dark:text-white">{s.name}</span>
              <span dir="auto" className="block truncate text-xs text-muted">{s.customer} · {s.drawing}</span>
              <span className="mt-1 block text-xs text-muted">{s.summary}</span>
              <span className="mt-2 flex flex-wrap gap-1.5">
                {s.openDefects > 0 && <Badge tone="red">{s.openDefects} open defect{s.openDefects === 1 ? '' : 's'}</Badge>}
                {s.openNotes - s.openDefects > 0 && <Badge tone="amber">{s.openNotes - s.openDefects} open note{s.openNotes - s.openDefects === 1 ? '' : 's'}</Badge>}
                {s.openNotes === 0 && <Badge tone={s.notes > 0 ? 'green' : 'neutral'}>{s.notes > 0 ? 'Nothing open' : 'No notes yet'}</Badge>}
              </span>
            </span>
            <span className="hidden shrink-0 items-center gap-1.5 rounded-xl bg-action px-3 py-2 text-sm font-semibold text-white transition-colors group-hover:brightness-[.92] dark:hover:brightness-110 sm:flex">Open</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function PartsTab() {
  const navigate = useNavigate()
  const parts = useThreeDParts()
  if (parts.isPending) return loading('the parts')
  if (parts.isError) return <LoadFailed what="The parts" error={parts.error} />
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">A part’s sizes draw its model; its dimensions are what the technician measures, in order.</p>
        <Button variant="primary" onClick={() => navigate('/3d/parts/new')}><Plus className="h-4 w-4" />New part</Button>
      </div>
      {parts.data.length === 0 ? <EmptyState icon={<Box className="h-10 w-10" />} title="No part yet" hint="Add the first one with New part." /> : (
        <div className="grid gap-3 lg:grid-cols-2">{parts.data.map((p) => <PartCard key={p.id} part={p} action="Edit" onOpen={() => navigate(`/3d/parts/${p.id}`)} />)}</div>
      )}
    </div>
  )
}
