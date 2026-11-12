// ============================================================================
// §30 — a site. Its racking in 3D beside its inspection notes: the quality team
// on the site walks the model (or looks at it from above), reads the drawing's
// dimensions on it, goes to an assembly detail, and pins a note or a defect on
// the place it concerns. A note's pin is its number; picking a note in the
// list goes and looks at it, with its photos shown over the model. On a phone
// the model fills the screen and the notes open over it.
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowLeft, Camera, Check, ChevronDown, ChevronUp, ClipboardList, Crosshair, Footprints, Info, Loader2, MapPin, Package, Pencil, Plus, Rotate3d, RotateCcw, Ruler, Trash2, X,
} from 'lucide-react'
import {
  SITE_NOTE_KINDS, SITE_NOTE_MAX_PHOTOS, SITE_NOTE_MAX_TEXT, sitePlace, type SitePoint, type ThreeDSite, type ThreeDSiteNote, type ThreeDSiteNoteKind,
} from '@qc/shared/threeDSites'
import { Badge, Button, EmptyState, Field, Modal } from '@/components/ui'
import { Segmented } from '@/components/ui/PageShell'
import { LoadFailed } from '@/components/ui/ErrorBoundary'
import { ImagePicker } from '@/components/inspection/ImagePicker'
import { cn, newSubmissionId } from '@/lib/utils'
import { useThreeDSiteNoteActions, useThreeDSiteNotes } from '@/services/threeD'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'
import { WarehouseScene, type SceneState, type ScenePin, type SiteMode } from './warehouseScene'

type Filter = 'Open' | 'Closed' | 'All'

const TOOL = 'flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-40 touch:min-h-[44px]'
const TOOL_OFF = 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
const TOOL_ON = 'bg-brand-600 text-white'
const TRAY = 'pointer-events-auto flex flex-wrap items-center gap-1 rounded-xl bg-white/90 p-1 shadow-card ring-1 ring-slate-200 backdrop-blur dark:bg-slate-900/90 dark:ring-slate-700'

const kindTone = (kind: ThreeDSiteNoteKind) => (kind === 'Defect' ? 'red' : 'amber')
const pinTone = (n: ThreeDSiteNote): ScenePin['tone'] => (n.status === 'Closed' ? 'closed' : n.kind === 'Defect' ? 'defect' : 'note')
const said = (e: unknown, otherwise: string) => (e instanceof Error ? e.message : otherwise)

export function SiteScreen({ site }: { site: ThreeDSite }) {
  const navigate = useNavigate()
  const { can, profile } = useAuth()
  const { theme, toast } = useApp()
  const notes = useThreeDSiteNotes(site.id)
  const actions = useThreeDSiteNoteActions(site.id)
  const record = can('record-3d-site-notes')
  const setup = can('manage-3d-setup')

  const host = useRef<HTMLDivElement>(null)
  const overlay = useRef<HTMLDivElement>(null)
  const map = useRef<HTMLCanvasElement>(null)
  const scene = useRef<WarehouseScene | null>(null)
  const [failed, setFailed] = useState(false)
  const [state, setState] = useState<SceneState>({ mode: 'walk', where: null, eye: null, note: '' })
  const [spots, setSpots] = useState<WarehouseScene['spots']>([])
  const [dimensions, setDimensions] = useState(true)
  const [pallets, setPallets] = useState(false)
  const [placing, setPlacing] = useState(false)
  const [draft, setDraft] = useState<SitePoint | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('Open')
  const [panel, setPanel] = useState(false)
  const [about, setAbout] = useState(false)
  const [editing, setEditing] = useState<ThreeDSiteNote | null>(null)
  const [closing, setClosing] = useState<ThreeDSiteNote | null>(null)
  const [deleting, setDeleting] = useState<ThreeDSiteNote | null>(null)
  const coarse = useMemo(() => window.matchMedia('(pointer: coarse)').matches, [])

  const all = useMemo(() => notes.data?.notes ?? [], [notes.data])
  const open = all.filter((n) => n.status === 'Open')
  const shown = filter === 'All' ? all : all.filter((n) => n.status === filter)
  const picked = all.find((n) => n.id === selected)

  // The latest of each, for the scene's callbacks: the scene is built once.
  const live = useRef({ all, setPanel })
  live.current = { all, setPanel }

  const pick = useCallback((id: string, look: boolean) => {
    setSelected(id)
    const note = live.current.all.find((n) => n.id === id)
    if (!note) return
    if (note.status === 'Closed') setFilter((f) => (f === 'Open' ? 'All' : f))
    if (look) {
      scene.current?.focus(note)
      live.current.setPanel(false)
    }
  }, [])

  useEffect(() => {
    if (!host.current || !overlay.current || !map.current) return
    try {
      const made = new WarehouseScene(host.current, overlay.current, map.current, site.layout)
      made.onState = setState
      made.onPin = (id) => {
        pick(id, false)
        // Where the list is not beside the model, a pin opens it.
        if (!window.matchMedia('(min-width: 1024px)').matches) live.current.setPanel(true)
      }
      made.onPick = (point) => {
        setDraft(point)
        setPlacing(false)
      }
      scene.current = made
      setSpots(made.spots)
      return () => {
        made.dispose()
        scene.current = null
      }
    } catch {
      // No WebGL on this device (or it is switched off): the notes still work, without the picture.
      setFailed(true)
    }
  }, [site.layout, pick])

  useEffect(() => {
    scene.current?.setTheme(theme === 'dark')
  }, [theme, failed])
  useEffect(() => {
    scene.current?.setDimensions(dimensions)
  }, [dimensions])
  useEffect(() => {
    scene.current?.setPallets(pallets)
  }, [pallets])
  useEffect(() => {
    scene.current?.setPlacing(placing)
  }, [placing])
  useEffect(() => {
    const pins: ScenePin[] = shown.map((n) => ({ id: n.id, label: String(n.number), tone: pinTone(n), title: `${n.kind} ${n.number}: ${n.text}`, x: n.x, y: n.y, z: n.z }))
    if (draft) pins.push({ id: 'draft', label: '+', tone: 'draft', title: 'The new note goes here', ...draft })
    scene.current?.setPins(pins, selected)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(shown.map((n) => [n.id, n.version])), draft, selected])
  useEffect(() => {
    document.querySelector(`[data-note="${selected}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selected, panel])

  async function reopen(note: ThreeDSiteNote) {
    try {
      await actions.reopen.mutateAsync({ id: note.id, version: note.version })
    } catch (e) {
      toast(said(e, 'The note was not reopened.'), 'error')
    }
  }
  async function remove(note: ThreeDSiteNote) {
    try {
      await actions.remove.mutateAsync({ id: note.id, version: note.version })
      setDeleting(null)
      setSelected(null)
      toast('Note deleted.', 'success')
    } catch (e) {
      toast(said(e, 'The note was not deleted.'), 'error')
    }
  }

  const hint = failed ? '' : state.mode === 'overview'
    ? 'Drag to turn the building · pinch or scroll to zoom · tap the plan to stand inside'
    : placing ? 'Tap the place on the model the note is about'
    : coarse ? 'Left side walks · right side looks around · the arrows go up and down'
    : 'Drag to look around · arrow keys walk and turn · Shift runs · Q and E go down and up'

  const list = (
    <NotesList
      loading={notes.isPending}
      error={notes.isError ? notes.error : null}
      notes={shown}
      total={notes.data?.total ?? 0}
      openCount={open.length}
      filter={filter}
      onFilter={setFilter}
      selected={selected}
      onPick={(id) => pick(id, true)}
      mayChange={(n) => record && (n.createdById === profile?.id || setup)}
      mayClose={record}
      onEdit={setEditing}
      onClose={setClosing}
      onReopen={(n) => void reopen(n)}
      onDelete={setDeleting}
      busy={actions.reopen.isPending}
    />
  )

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 [contain:size]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" className="icon-btn" aria-label="Back to the sites" onClick={() => navigate('/3d/sites')}>
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1">
          <h1 dir="auto" className="truncate text-base font-bold text-slate-900 dark:text-white">{site.name}</h1>
          <p dir="auto" className="truncate text-xs text-muted">{site.customer} · {site.drawing}</p>
        </div>
        <button type="button" onClick={() => setAbout(true)} className="focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-md" aria-label="About this model: what is the drawing’s and what is typical">
          <Badge tone="amber" icon={<Info className="h-3 w-3" />}><span className="max-sm:sr-only">For illustration · install by the supplier’s drawings</span></Badge>
        </button>
        <Button className="lg:hidden" onClick={() => setPanel(true)}>
          <ClipboardList className="h-4 w-4" />Notes{open.length > 0 && <span className="tabular-nums">· {open.length}</span>}
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 gap-3">
        <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-2xl bg-slate-200 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
          <div ref={host} className="absolute inset-0" />
          <div ref={overlay} className="pointer-events-none absolute inset-0 overflow-hidden" />
          {failed ? (
            <p className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-muted">This device cannot draw the 3D model. The notes still work.</p>
          ) : (
            <div className="pointer-events-none absolute inset-0 flex flex-col justify-between gap-2 p-2">
              <div className="flex items-start justify-between gap-2">
                <div className={TRAY} role="group" aria-label="View">
                  {([['walk', 'Walk', Footprints], ['overview', 'From above', Rotate3d]] as const).map(([id, label, Icon]) => (
                    <button key={id} type="button" aria-pressed={state.mode === id} onClick={() => scene.current?.setMode(id as SiteMode)} className={cn(TOOL, state.mode === id ? TOOL_ON : TOOL_OFF)}>
                      <Icon className="h-3.5 w-3.5" /><span className="max-sm:sr-only">{label}</span>
                    </button>
                  ))}
                  <select
                    aria-label="Go to a place or an assembly detail"
                    className="h-9 max-w-[6.5rem] rounded-lg border-0 bg-transparent px-2 text-xs font-semibold sm:max-w-[11rem] text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-slate-200 touch:h-11"
                    value=""
                    onChange={(e) => e.target.value && scene.current?.goTo(e.target.value)}
                  >
                    <option value="">Go to…</option>
                    {(['Places', 'Assembly details'] as const).map((group) => (
                      <optgroup key={group} label={group}>
                        {spots.filter((s) => s.group === group).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </div>
                <div className="pointer-events-auto w-28 shrink-0 overflow-hidden rounded-xl bg-white/90 shadow-card ring-1 ring-slate-200 backdrop-blur dark:bg-slate-900/90 dark:ring-slate-700 sm:w-52">
                  <canvas ref={map} className="block w-full cursor-crosshair" style={{ aspectRatio: `${site.layout.length} / ${site.layout.width}` }} role="img" aria-label="Plan of the site: tap a place to stand there" />
                </div>
              </div>

              <div className="flex flex-col items-start gap-2">
                {picked && (
                  <div className="pointer-events-auto flex w-full max-w-md items-start gap-2 rounded-xl bg-white/95 p-2.5 shadow-card ring-1 ring-slate-200 backdrop-blur dark:bg-slate-900/95 dark:ring-slate-700">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">{picked.number}</span>
                        <Badge tone={kindTone(picked.kind)}>{picked.kind}</Badge>
                        <Badge tone={picked.status === 'Open' ? 'green' : 'neutral'}>{picked.status}</Badge>
                      </p>
                      <p dir="auto" className="mt-1 line-clamp-2 break-words text-sm text-slate-800 dark:text-slate-100">{picked.text}</p>
                      {picked.imageIds.length > 0 && <div className="mt-2"><ImagePicker imageIds={picked.imageIds} onChange={() => undefined} readOnly /></div>}
                    </div>
                    <button type="button" className="icon-btn shrink-0" aria-label="Put the note away" onClick={() => setSelected(null)}><X className="h-4 w-4" /></button>
                  </div>
                )}
                {state.note && <p className="pointer-events-auto max-w-xl rounded-lg bg-warning-50 px-2.5 py-1.5 text-xs font-medium text-warning-800 ring-1 ring-warning-200 dark:bg-slate-900/90 dark:text-warning-400 dark:ring-warning-500/25">{state.note}</p>}
                <div className="flex w-full flex-wrap items-end justify-between gap-2">
                  <div className="min-w-0 max-w-full space-y-1">
                    {state.where && (
                      <p className="w-fit max-w-full truncate rounded-lg bg-white/90 px-2 py-1 text-xs font-semibold text-slate-800 ring-1 ring-slate-200 backdrop-blur dark:bg-slate-900/90 dark:text-slate-100 dark:ring-slate-700">
                        <MapPin className="me-1 inline h-3 w-3" />{state.where}<span className="font-normal text-muted"> · eye {state.eye?.toFixed(1)} m</span>
                      </p>
                    )}
                    <p className={cn('w-fit max-w-full rounded-lg px-2 py-1 text-[11px] ring-1 backdrop-blur', placing ? 'bg-brand-600 font-semibold text-white ring-brand-700' : 'bg-white/85 text-slate-600 ring-slate-200 dark:bg-slate-900/85 dark:text-slate-300 dark:ring-slate-700')}>{hint}</p>
                  </div>
                  <div className={TRAY} role="group" aria-label="Model">
                    <button type="button" aria-pressed={dimensions} onClick={() => setDimensions((v) => !v)} disabled={state.mode !== 'walk'} className={cn(TOOL, dimensions ? TOOL_ON : TOOL_OFF)}>
                      <Ruler className="h-3.5 w-3.5" /><span className="max-sm:sr-only">Dimensions</span>
                    </button>
                    <button type="button" aria-pressed={pallets} onClick={() => setPallets((v) => !v)} className={cn(TOOL, pallets ? TOOL_ON : TOOL_OFF)}>
                      <Package className="h-3.5 w-3.5" /><span className="max-sm:sr-only">Pallets</span>
                    </button>
                    {([[1, 'Go up', ChevronUp], [-1, 'Go down', ChevronDown]] as const).map(([dir, label, Icon]) => (
                      <button
                        key={dir}
                        type="button"
                        aria-label={label}
                        disabled={state.mode !== 'walk'}
                        className={cn(TOOL, TOOL_OFF, 'touch-none select-none')}
                        onPointerDown={() => scene.current?.setLift(dir)}
                        onPointerUp={() => scene.current?.setLift(0)}
                        onPointerCancel={() => scene.current?.setLift(0)}
                        onPointerLeave={() => scene.current?.setLift(0)}
                        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && scene.current?.setLift(dir)}
                        onKeyUp={() => scene.current?.setLift(0)}
                        onBlur={() => scene.current?.setLift(0)}
                      >
                        <Icon className="h-4 w-4" />
                      </button>
                    ))}
                    {record && (
                      <button type="button" aria-pressed={placing} onClick={() => { setPlacing((v) => !v); setDraft(null) }} className={cn(TOOL, placing ? 'bg-slate-700 text-white' : TOOL_ON)}>
                        {placing ? <><X className="h-3.5 w-3.5" />Cancel</> : <><Plus className="h-3.5 w-3.5" />Add note</>}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
        <aside className="hidden w-[340px] shrink-0 flex-col lg:flex" aria-label="Inspection notes">{list}</aside>
      </div>

      <Modal open={panel} size="md" title="Inspection notes" icon={<ClipboardList className="h-5 w-5" />} onClose={() => setPanel(false)}>
        <div className="flex max-h-[70dvh] min-h-[40dvh] flex-col">{list}</div>
      </Modal>

      {draft && <NoteDialog key="new" site={site} point={draft} onClose={() => setDraft(null)} onSaved={(n) => { setDraft(null); setFilter((f) => (f === 'Closed' ? 'Open' : f)); setSelected(n.id) }} />}
      {editing && <NoteDialog key={editing.id} site={site} note={editing} onClose={() => setEditing(null)} onSaved={() => setEditing(null)} />}
      {closing && <CloseDialog site={site} note={closing} onClose={() => setClosing(null)} />}
      <Modal open={!!deleting} size="sm" title="Delete this note?" icon={<Trash2 className="h-5 w-5" />} onClose={() => !actions.remove.isPending && setDeleting(null)} footer={<>
        <Button disabled={actions.remove.isPending} onClick={() => setDeleting(null)}>Keep it</Button>
        <Button variant="danger" disabled={actions.remove.isPending} onClick={() => deleting && void remove(deleting)}>{actions.remove.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}Delete</Button>
      </>}>
        <p className="text-sm">{deleting?.kind} {deleting?.number} leaves the model and the list. It stays in the audit log, and its number is not used again.</p>
      </Modal>
      <Modal open={about} size="md" title="About this model" icon={<Info className="h-5 w-5" />} onClose={() => setAbout(false)} footer={<Button variant="primary" onClick={() => setAbout(false)}>Close</Button>}>
        <div className="space-y-3 text-sm">
          <p>The model is drawn from the layout drawing <span dir="auto" className="font-semibold">{site.drawing}</span>. It shows where things stand and how they go together; it does not replace the supplier’s installation drawings and instructions.</p>
          <p><span className="font-semibold">From the drawing:</span> where the rows and lanes stand, the aisles, the beam and rail levels, the uprights’ heights and splices, the aisle ties, the shuttle’s frames and its rails’ joints.</p>
          <p><span className="font-semibold">Typical, to be taken from the supplier:</span> the upright’s and the beam’s sections, the bracing’s pattern, the base plates and their anchors, the rail’s section and brackets, the row spacers.</p>
          {site.layout.conflicts.length > 0 && (
            <div>
              <p className="font-semibold">The drawing disagrees with itself (the model follows the plan):</p>
              <ul className="mt-1 list-disc space-y-1 ps-5">{site.layout.conflicts.map((c) => <li key={c.where}>{c.text}</li>)}</ul>
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}

function NotesList({ loading, error, notes, total, openCount, filter, onFilter, selected, onPick, mayChange, mayClose, onEdit, onClose, onReopen, onDelete, busy }: {
  loading: boolean
  error: Error | null
  notes: ThreeDSiteNote[]
  total: number
  openCount: number
  filter: Filter
  onFilter: (f: Filter) => void
  selected: string | null
  onPick: (id: string) => void
  mayChange: (n: ThreeDSiteNote) => boolean
  mayClose: boolean
  onEdit: (n: ThreeDSiteNote) => void
  onClose: (n: ThreeDSiteNote) => void
  onReopen: (n: ThreeDSiteNote) => void
  onDelete: (n: ThreeDSiteNote) => void
  busy: boolean
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold uppercase tracking-wide text-muted">{openCount} open · {total} in all</p>
        <Segmented<Filter> label="Notes shown" value={filter} onChange={onFilter} options={[{ value: 'Open', label: 'Open' }, { value: 'Closed', label: 'Closed' }, { value: 'All', label: 'All' }]} />
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pe-0.5">
        {loading ? (
          <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading the notes…</p>
        ) : error ? (
          <LoadFailed what="The notes" error={error} />
        ) : notes.length === 0 ? (
          <EmptyState icon={<MapPin className="h-10 w-10" />} title={filter === 'Closed' ? 'No closed note' : total === 0 ? 'No note on this site yet' : 'Nothing open'} hint={total === 0 ? 'Add note, then tap the place on the model it is about.' : undefined} />
        ) : notes.map((n) => {
          const picked = n.id === selected
          return (
            <div key={n.id} data-note={n.id} className={cn('card p-3', picked && 'ring-2 ring-brand-500 dark:ring-brand-400')}>
              <button type="button" aria-current={picked} onClick={() => onPick(n.id)} className="block w-full text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded-lg">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">{n.number}</span>
                  <Badge tone={kindTone(n.kind)}>{n.kind}</Badge>
                  <Badge tone={n.status === 'Open' ? 'green' : 'neutral'}>{n.status}</Badge>
                </span>
                <span dir="auto" className={cn('mt-1.5 block whitespace-pre-wrap break-words text-sm text-slate-800 dark:text-slate-100', !picked && 'line-clamp-3')}>{n.text}</span>
                <span className="mt-1.5 flex items-start gap-1 text-xs text-muted"><MapPin className="mt-0.5 h-3 w-3 shrink-0" />{n.place}</span>
                {n.imageIds.length > 0 && !picked && <span className="mt-0.5 flex items-center gap-1 text-xs text-muted"><Camera className="h-3 w-3" />{n.imageIds.length} photo{n.imageIds.length === 1 ? '' : 's'}</span>}
                <span dir="auto" className="mt-0.5 block text-xs text-muted">{n.createdByName} · {new Date(n.createdAt).toLocaleString()}{n.updatedByName ? ' · edited' : ''}</span>
                {n.status === 'Closed' && (
                  <span dir="auto" className="mt-1.5 block rounded-lg bg-slate-50 px-2 py-1.5 text-xs text-slate-700 dark:bg-slate-800/60 dark:text-slate-200">
                    Closed by {n.closedByName}{n.closedAt ? ` · ${new Date(n.closedAt).toLocaleString()}` : ''}{n.closingRemark ? `: ${n.closingRemark}` : ''}
                  </span>
                )}
              </button>
              {picked && n.imageIds.length > 0 && <div className="mt-2"><ImagePicker imageIds={n.imageIds} onChange={() => undefined} readOnly /></div>}
              {picked && (mayClose || mayChange(n)) && (
                <div className="mt-2 flex flex-wrap gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
                  {mayClose && (n.status === 'Open'
                    ? <Button onClick={() => onClose(n)}><Check className="h-4 w-4" />Close</Button>
                    : <Button disabled={busy} onClick={() => onReopen(n)}><RotateCcw className="h-4 w-4" />Reopen</Button>)}
                  {mayChange(n) && <Button onClick={() => onEdit(n)}><Pencil className="h-4 w-4" />Edit</Button>}
                  {mayChange(n) && <Button variant="ghost" onClick={() => onDelete(n)}><Trash2 className="h-4 w-4" />Delete</Button>}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** A new note at a point just picked, or an existing one's kind and words corrected. */
function NoteDialog({ site, point, note, onClose, onSaved }: { site: ThreeDSite; point?: SitePoint; note?: ThreeDSiteNote; onClose: () => void; onSaved: (n: ThreeDSiteNote) => void }) {
  const { toast } = useApp()
  const actions = useThreeDSiteNoteActions(site.id)
  const [submissionId] = useState(newSubmissionId)
  const [kind, setKind] = useState<ThreeDSiteNoteKind>(note?.kind ?? 'Defect')
  const [text, setText] = useState(note?.text ?? '')
  const [imageIds, setImageIds] = useState<string[]>(note?.imageIds ?? [])
  const [uploading, setUploading] = useState(false)
  const busy = actions.add.isPending || actions.edit.isPending
  const place = note?.place ?? (point ? sitePlace(site.layout, point) : '')
  async function save() {
    if (!text.trim() || uploading) return
    try {
      const saved = note
        ? await actions.edit.mutateAsync({ id: note.id, kind, text, imageIds, version: note.version })
        : await actions.add.mutateAsync({ submissionId, kind, text, x: point!.x, y: point!.y, z: point!.z, imageIds })
      toast(note ? 'Note corrected.' : `${saved.kind} ${saved.number} pinned.`, 'success')
      onSaved(saved)
    } catch (e) {
      toast(said(e, 'The note was not saved.'), 'error')
    }
  }
  return (
    <Modal open size="sm" title={note ? `Correct ${note.kind.toLowerCase()} ${note.number}` : 'New inspection note'} icon={note ? <Pencil className="h-5 w-5" /> : <Crosshair className="h-5 w-5" />} onClose={() => !busy && onClose()} footer={<>
      <Button disabled={busy} onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={busy || uploading || !text.trim()} onClick={() => void save()}>{busy || uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{uploading ? 'Uploading…' : note ? 'Save' : 'Pin it'}</Button>
    </>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <p className="flex items-start gap-1.5 rounded-xl bg-slate-50 p-3 text-sm font-semibold dark:bg-slate-800/60"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brand-600 dark:text-brand-300" />{place}</p>
        <div>
          <span className="label">Kind</span>
          <Segmented<ThreeDSiteNoteKind> label="Kind" value={kind} onChange={setKind} options={SITE_NOTE_KINDS.map((k) => ({ value: k, label: k }))} />
        </div>
        <Field label={kind === 'Defect' ? 'What is wrong' : 'Note'}>
          <textarea dir="auto" autoFocus className="input min-h-[110px]" maxLength={SITE_NOTE_MAX_TEXT} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <div>
          <span className="label">Photos</span>
          <ImagePicker imageIds={imageIds} onChange={setImageIds} onUploading={setUploading} lockedReason={busy ? 'The note is being saved' : undefined} max={SITE_NOTE_MAX_PHOTOS} addLabel="photo of the place" />
        </div>
      </form>
    </Modal>
  )
}

function CloseDialog({ site, note, onClose }: { site: ThreeDSite; note: ThreeDSiteNote; onClose: () => void }) {
  const { toast } = useApp()
  const actions = useThreeDSiteNoteActions(site.id)
  const [remark, setRemark] = useState('')
  const busy = actions.close.isPending
  async function close() {
    try {
      await actions.close.mutateAsync({ id: note.id, remark, version: note.version })
      toast(`${note.kind} ${note.number} closed.`, 'success')
      onClose()
    } catch (e) {
      toast(said(e, 'The note was not closed.'), 'error')
    }
  }
  return (
    <Modal open size="sm" title={`Close ${note.kind.toLowerCase()} ${note.number}`} icon={<Check className="h-5 w-5" />} onClose={() => !busy && onClose()} footer={<>
      <Button disabled={busy} onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={busy} onClick={() => void close()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Close it</Button>
    </>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void close() }}>
        <p dir="auto" className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800/60">{note.text}</p>
        <Field label="What was done" hint="Optional">
          <textarea dir="auto" autoFocus className="input min-h-[88px]" maxLength={SITE_NOTE_MAX_TEXT} value={remark} onChange={(e) => setRemark(e.target.value)} />
        </Field>
      </form>
    </Modal>
  )
}
