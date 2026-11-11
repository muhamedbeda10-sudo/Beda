// ============================================================================
// §30 — defining a part. Its sizes draw the model beside the form as they are
// typed; its dimensions are a list — the drawing's own to begin with, or the
// names the factory already uses for an item (Configuration → item
// dimensions) — each with its nominal and tolerance and the place on the
// model where it is measured. A nominal that still equals the model's size
// follows the size when the size is changed.
// ============================================================================

import { useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowLeft, ArrowUp, ListPlus, Loader2, Plus, RotateCcw, Trash2 } from 'lucide-react'
import {
  THREE_D_MAX_DIMENSIONS, UPRIGHT_FEATURE_INFO, UPRIGHT_MODELS, featureInfo, guessFeature, isUprightFeature, lengthTolerance, standardDimensions,
  uprightModel, uprightParams, uprightProblem, type SaveThreeDPartRequest, type ThreeDDimensionInput, type ThreeDFeature, type ThreeDPart, type UprightParams,
} from '@qc/shared/threeD'
import { Button, Card, Field, Input, Modal, Select } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { normaliseDecimal, parseDecimal } from '@/lib/decimal'
import { cn, uid } from '@/lib/utils'
import { fetchItemDimensions, useDeleteThreeDPart, useSaveThreeDPart, useThreeDItems } from '@/services/threeD'
import { useDebounced } from '@/services/queries'
import { useApp } from '@/store/AppContext'
import { PartViewer } from './PartViewer'
import type { SceneMark } from './partScene'
import { fmt, toleranceText } from './format'

type SizeKey = Exclude<keyof UprightParams, 'flange'>

const MAIN_SIZES: { key: SizeKey; label: string; hint?: string }[] = [
  { key: 'a', label: 'A · width' },
  { key: 'b', label: 'B · side' },
  { key: 'c', label: 'C · opening' },
  { key: 'd', label: 'D · height' },
  { key: 'th', label: 'Thickness' },
  { key: 'length', label: 'Length' },
]
const MORE_SIZES: { key: SizeKey; label: string }[] = [
  { key: 'r', label: 'R · groove flat' },
  { key: 'grooveDepth', label: 'Groove depth' },
  { key: 'insideRadius', label: 'Inside radius' },
  { key: 'k', label: 'K · slot row' },
  { key: 'slotPitch', label: 'Slot pitch' },
  { key: 'j', label: 'J · side holes' },
  { key: 'h', label: 'H · leg holes' },
  { key: 'holePitch', label: 'Hole pitch' },
  { key: 'sideHoleDia', label: 'Side hole Ø' },
  { key: 'legHoleDia', label: 'Leg hole Ø' },
]

/** A row's own small buttons: three fit beside its fields on a laptop; a finger still gets a full target. */
const ROW_BUTTON = 'grid h-10 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-800 touch:h-11 touch:w-11'

interface Row {
  key: string
  id?: string
  name: string
  feature: ThreeDFeature | ''
  nominal: string
  tolPlus: string
  tolMinus: string
  unit: string
}

const toRow = (d: ThreeDDimensionInput): Row => ({
  key: d.id ?? uid('dim'), id: d.id, name: d.name, feature: d.feature ?? '', nominal: d.nominal === null ? '' : fmt(d.nominal),
  tolPlus: fmt(d.tolPlus), tolMinus: fmt(d.tolMinus), unit: d.unit,
})
const sizesOf = (p: UprightParams): Record<SizeKey, string> =>
  Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'flange').map(([k, v]) => [k, fmt(v as number)])) as Record<SizeKey, string>

const START = uprightParams({ ...uprightModel('UP1005025R')!, length: 3000 })

export function PartEditor({ part }: { part?: ThreeDPart }) {
  const navigate = useNavigate()
  const { toast } = useApp()
  const save = useSaveThreeDPart(part?.id)
  const remove = useDeleteThreeDPart()
  const [name, setName] = useState(part?.name ?? '')
  const [modelCode, setModelCode] = useState(part ? part.modelCode : 'UP1005025R')
  const [drawing, setDrawing] = useState(part?.drawing ?? 'H/B-1223 Rev. G')
  const [item, setItem] = useState({ itemCode: part?.itemCode ?? '', item: part?.item ?? '' })
  const [flange, setFlange] = useState(part?.params.flange ?? START.flange)
  const [sizes, setSizes] = useState(() => sizesOf(part?.params ?? START))
  const [rows, setRows] = useState<Row[]>(() => (part ? part.dimensions : standardDimensions(START)).map(toRow))
  const [focused, setFocused] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [picking, setPicking] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [version, setVersion] = useState(part?.version)

  // The sizes as numbers; what cannot be read keeps the last model on screen and is named under the form.
  const typed = useMemo(() => {
    const out: Partial<Record<SizeKey, number>> = {}
    for (const [k, v] of Object.entries(sizes) as [SizeKey, string][]) {
      const n = parseDecimal(v)
      if (n === null || Number.isNaN(n)) return null
      out[k] = n
    }
    return { ...(out as Record<SizeKey, number>), flange } as UprightParams
  }, [sizes, flange])
  const problem = typed ? uprightProblem(typed) : 'Every size is a number.'
  const [drawn, setDrawn] = useState<UprightParams>(part?.params ?? START)
  if (typed && !problem && JSON.stringify(typed) !== JSON.stringify(drawn)) setDrawn(typed)

  /** A size changed: the nominals that still equalled the model's follow it. */
  function applyParams(next: UprightParams, nextModel = '') {
    const before = drawn
    setSizes(sizesOf(next))
    setFlange(next.flange)
    setModelCode(nextModel)
    setRows((old) =>
      old.map((r) => {
        if (!r.feature) return r
        const info = featureInfo(r.feature)
        const was = info.nominal(before)
        const now = info.nominal(next)
        if (was === null || now === null || parseDecimal(r.nominal) !== was) return r
        const followsLength = r.feature === 'L' && parseDecimal(r.tolPlus) === lengthTolerance(before.length) && parseDecimal(r.tolMinus) === lengthTolerance(before.length)
        return { ...r, nominal: fmt(now), ...(followsLength ? { tolPlus: fmt(lengthTolerance(next.length)), tolMinus: fmt(lengthTolerance(next.length)) } : {}) }
      }),
    )
  }
  function setSize(key: SizeKey, value: string) {
    const text = normaliseDecimal(value)
    const n = parseDecimal(text)
    const next = { ...sizes, [key]: text }
    // A whole, drawable set of sizes moves the nominals with it; half-typed, only the field changes.
    const all = Object.fromEntries(Object.entries(next).map(([k, v]) => [k, parseDecimal(v)])) as Record<SizeKey, number | null>
    if (n !== null && !Number.isNaN(n) && Object.values(all).every((v) => v !== null && !Number.isNaN(v))) {
      const params = { ...(all as Record<SizeKey, number>), flange } as UprightParams
      if (!uprightProblem(params)) return applyParams(params, ['a', 'b', 'c', 'd', 'th'].includes(key) ? '' : modelCode)
    }
    setSizes(next)
    if (['a', 'b', 'c', 'd', 'th'].includes(key)) setModelCode('')
  }
  function chooseModel(code: string) {
    const model = uprightModel(code)
    if (!model) return setModelCode('')
    const length = parseDecimal(sizes.length)
    const next = uprightParams({ ...model, length: length && !Number.isNaN(length) ? length : 3000 })
    applyParams(next, model.code)
    // The return flange comes and goes with the model: its dimension with it.
    setRows((old) => {
      const without = old.filter((r) => r.feature !== 'E' || model.flange)
      if (!model.flange || without.some((r) => r.feature === 'E')) return without
      const e = standardDimensions(next).find((d) => d.feature === 'E')!
      const at = without.findIndex((r) => r.feature === 'TH')
      return [...without.slice(0, at + 1), toRow(e), ...without.slice(at + 1)]
    })
    if (!name.trim() || uprightModel(name.trim())) setName(model.code)
  }
  function toggleFlange(on: boolean) {
    setFlange(on)
    setModelCode('')
    if (!on) setRows((old) => old.filter((r) => r.feature !== 'E'))
  }

  const patch = (key: string, change: Partial<Row>) => setRows((old) => old.map((r) => (r.key === key ? { ...r, ...change } : r)))
  function place(key: string, feature: ThreeDFeature | '') {
    const row = rows.find((r) => r.key === key)!
    if (!feature) return patch(key, { feature })
    const info = featureInfo(feature)
    const nominal = info.nominal(drawn)
    // A row with nothing typed yet takes the drawing's nominal and tolerance for the place.
    const empty = row.nominal.trim() === '' && [row.tolPlus, row.tolMinus].every((t) => (parseDecimal(t) ?? 0) === 0)
    patch(key, empty ? { feature, nominal: nominal === null ? '' : fmt(nominal), tolPlus: fmt(info.tolPlus), tolMinus: fmt(info.tolMinus), unit: info.unit, name: row.name || info.name } : { feature })
  }
  function move(key: string, by: number) {
    setRows((old) => {
      const i = old.findIndex((r) => r.key === key)
      const j = i + by
      if (j < 0 || j >= old.length) return old
      const next = [...old]
      ;[next[i], next[j]] = [next[j], next[i]]
      return next
    })
  }
  const addRow = () => {
    const row: Row = { key: uid('dim'), name: '', feature: '', nominal: '', tolPlus: '0', tolMinus: '0', unit: 'mm' }
    setRows((old) => [...old, row])
    setFocused(row.key)
  }

  const marks = useMemo<SceneMark[]>(
    () => rows.map((r, i) => {
      const nominal = parseDecimal(r.nominal)
      const plus = parseDecimal(r.tolPlus)
      const minus = parseDecimal(r.tolMinus)
      const ok = nominal !== null && !Number.isNaN(nominal) && plus !== null && !Number.isNaN(plus) && minus !== null && !Number.isNaN(minus)
      return { id: r.key, n: i + 1, name: r.name || '…', feature: r.feature || null, status: 'Pending' as const, text: ok ? `${fmt(nominal)} ${toleranceText(plus, minus)}` : '' }
    }),
    [rows],
  )

  /** What the form says, or why it cannot be saved. */
  function request(): SaveThreeDPartRequest | string {
    if (!name.trim()) return 'Give the part a name.'
    if (!typed || problem) return problem ?? 'Check the sizes.'
    if (rows.length === 0) return 'A part needs at least one dimension.'
    const dimensions: ThreeDDimensionInput[] = []
    const seen = new Set<string>()
    for (const [i, r] of rows.entries()) {
      const label = r.name.trim() || `Dimension ${i + 1}`
      if (!r.name.trim()) return `Dimension ${i + 1} has no name.`
      if (seen.has(r.name.trim().toLowerCase())) return `Two dimensions are named "${r.name.trim()}".`
      seen.add(r.name.trim().toLowerCase())
      const nominal = parseDecimal(r.nominal)
      const plus = parseDecimal(r.tolPlus) ?? 0
      const minus = parseDecimal(r.tolMinus) ?? 0
      if (Number.isNaN(nominal) || Number.isNaN(plus) || Number.isNaN(minus)) return `${label}: the nominal and tolerances are numbers.`
      if (r.feature === 'E' && !flange) return `${label} is placed on the return flange, which this profile does not have.`
      dimensions.push({ id: r.id, name: r.name.trim(), feature: r.feature || null, nominal, tolPlus: Math.abs(plus), tolMinus: Math.abs(minus), unit: r.unit.trim() || 'mm' })
    }
    return { name: name.trim(), template: 'upright', modelCode, itemCode: item.itemCode, item: item.item, drawing: drawing.trim(), params: typed, dimensions, version }
  }
  async function submit() {
    const body = request()
    if (typeof body === 'string') return toast(body, 'error')
    try {
      await save.mutateAsync(body)
      toast(part ? 'Part saved.' : 'Part added.', 'success')
      navigate('/3d/parts')
    } catch (e) {
      // Someone else saved it first: their version is taken, this form's values are kept to be saved over it knowingly.
      if (e instanceof ApiError && e.code === 'conflict' && typeof (e.details as ThreeDPart | undefined)?.version === 'number') {
        setVersion((e.details as ThreeDPart).version)
        return toast('Someone else changed this part while you were editing. Save again to keep your values over theirs.', 'error')
      }
      toast(e instanceof Error ? e.message : 'The part was not saved.', 'error')
    }
  }
  async function confirmDelete() {
    if (!part) return
    try {
      await remove.mutateAsync({ id: part.id, version: version ?? part.version })
      toast('Part deleted.', 'success')
      navigate('/3d/parts')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The part was not deleted.', 'error')
    }
  }

  const families = useMemo(() => {
    const groups = new Map<number, typeof UPRIGHT_MODELS[number][]>()
    for (const m of UPRIGHT_MODELS) groups.set(m.a, [...(groups.get(m.a) ?? []), m])
    return [...groups.entries()]
  }, [])
  const size = (s: { key: SizeKey; label: string }) => (
    <Field key={s.key} label={s.label}>
      <Input inputMode="decimal" className="tabular-nums" value={sizes[s.key]} onChange={(e) => setSize(s.key, e.target.value)} aria-invalid={Number.isNaN(parseDecimal(sizes[s.key]) ?? Number.NaN)} />
    </Field>
  )

  return (
    <div className="flex min-h-0 flex-col gap-3 lg:h-full lg:[contain:size]">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="icon-btn" aria-label="Back to the parts" onClick={() => navigate('/3d/parts')}><ArrowLeft className="h-5 w-5" /></button>
        <h1 className="text-base font-bold text-slate-900 dark:text-white">{part ? 'Edit part' : 'New part'}</h1>
        <div className="ms-auto flex items-center gap-2">
          {part && <Button variant="danger" onClick={() => setDeleting(true)}><Trash2 className="h-4 w-4" />Delete</Button>}
          <Button onClick={() => navigate('/3d/parts')}>Cancel</Button>
          <Button variant="primary" disabled={save.isPending} onClick={() => void submit()}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Save part</Button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="flex min-h-0 flex-col gap-3 lg:overflow-y-auto lg:overscroll-contain lg:pe-1">
          <Card className="space-y-3 p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Part name"><Input dir="auto" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} placeholder="Upright 100 × 2.5" /></Field>
              <Field label="Standard profile" hint="From the drawing’s tables: fills A, B, C, D and the thickness.">
                <Select value={modelCode} onChange={(e) => chooseModel(e.target.value)}>
                  <option value="">Custom sizes</option>
                  {families.map(([a, models]) => (
                    <optgroup key={a} label={`A = ${a}`}>
                      {models.map((m) => <option key={m.code} value={m.code}>{m.code} · {fmt(m.b)} × {fmt(m.th)} · {m.flange ? 'with flange' : 'no flange'}</option>)}
                    </optgroup>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">{MAIN_SIZES.map(size)}</div>
            <div className="flex flex-wrap items-end gap-4">
              <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold">
                <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500" checked={flange} onChange={(e) => toggleFlange(e.target.checked)} />
                Return flange
              </label>
              {flange && <div className="w-28">{size({ key: 'e', label: 'E · flange' })}</div>}
              <div className="min-w-40 flex-1"><Field label="Drawing"><Input dir="auto" maxLength={200} value={drawing} onChange={(e) => setDrawing(e.target.value)} /></Field></div>
              <Button onClick={() => setMore((v) => !v)} aria-expanded={more}>{more ? 'Fewer sizes' : 'Groove and holes'}</Button>
            </div>
            {more && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">{MORE_SIZES.map(size)}</div>}
            {problem && <p role="alert" className="text-sm text-danger-600">{problem}</p>}
          </Card>

          <Card className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Dimensions</h2>
              <span className="text-xs text-muted">{rows.length} · in the order the technician measures them</span>
              <div className="ms-auto flex flex-wrap gap-2">
                <Button onClick={() => setPicking(true)}><ListPlus className="h-4 w-4" />Names from an item</Button>
                <Button onClick={() => setRows(standardDimensions(drawn).map(toRow))} data-tip="Replace the list with the drawing’s dimensions"><RotateCcw className="h-4 w-4" />Drawing’s list</Button>
              </div>
            </div>
            {item.itemCode && <p dir="auto" className="mt-1 text-xs text-muted">Names taken from {item.itemCode}{item.item ? ` · ${item.item}` : ''}</p>}
            <div className="mt-3 space-y-2">
              {rows.map((r, i) => {
                const what = r.name || `dimension ${i + 1}`
                return (
                  <div
                    key={r.key}
                    onFocusCapture={() => setFocused(r.key)}
                    className={cn('flex flex-wrap items-end gap-2 rounded-xl p-2 ring-1', focused === r.key ? 'bg-brand-50/70 ring-brand-200 dark:bg-brand-500/10 dark:ring-brand-500/40' : 'ring-slate-200 dark:ring-slate-700')}
                  >
                    <span className="mb-2.5 grid h-6 min-w-6 place-items-center rounded-full bg-slate-200 text-[11px] font-bold tabular-nums text-slate-700 dark:bg-slate-700 dark:text-slate-100">{i + 1}</span>
                    <Cell label="Name" className="min-w-[110px] flex-[1.2]">
                      <Input dir="auto" aria-label={`Name of ${what}`} maxLength={200} value={r.name} onChange={(e) => patch(r.key, { name: e.target.value })} autoFocus={focused === r.key && !r.name && !r.id} />
                    </Cell>
                    <Cell label="On the model" className="min-w-[130px] flex-1">
                      <Select aria-label={`Where ${what} is on the model`} value={r.feature} onChange={(e) => place(r.key, isUprightFeature(e.target.value) ? e.target.value : '')}>
                        <option value="">Not on the model</option>
                        {UPRIGHT_FEATURE_INFO.filter((f) => !f.flangeOnly || flange).map((f) => <option key={f.id} value={f.id}>{f.id} · {f.help}</option>)}
                      </Select>
                    </Cell>
                    <Cell label="Nominal" className="w-[76px]">
                      <Input inputMode="decimal" className="tabular-nums" aria-label={`Nominal of ${what}`} value={r.nominal} onChange={(e) => patch(r.key, { nominal: normaliseDecimal(e.target.value) })} />
                    </Cell>
                    <Cell label="Tol +" className="w-[56px]">
                      <Input inputMode="decimal" className="tabular-nums" aria-label={`Plus tolerance of ${what}`} value={r.tolPlus} onChange={(e) => patch(r.key, { tolPlus: normaliseDecimal(e.target.value) })} />
                    </Cell>
                    <Cell label="Tol −" className="w-[56px]">
                      <Input inputMode="decimal" className="tabular-nums" aria-label={`Minus tolerance of ${what}`} value={r.tolMinus} onChange={(e) => patch(r.key, { tolMinus: normaliseDecimal(e.target.value) })} />
                    </Cell>
                    <Cell label="Unit" className="w-[54px]">
                      <Input aria-label={`Unit of ${what}`} maxLength={20} value={r.unit} onChange={(e) => patch(r.key, { unit: e.target.value })} />
                    </Cell>
                    <div className="ms-auto flex">
                      <button type="button" className={ROW_BUTTON} aria-label={`Move ${what} up`} disabled={i === 0} onClick={() => move(r.key, -1)}><ArrowUp className="h-4 w-4" /></button>
                      <button type="button" className={ROW_BUTTON} aria-label={`Move ${what} down`} disabled={i === rows.length - 1} onClick={() => move(r.key, 1)}><ArrowDown className="h-4 w-4" /></button>
                      <button type="button" className={cn(ROW_BUTTON, 'hover:text-rose-600')} aria-label={`Remove ${what}`} onClick={() => setRows((old) => old.filter((x) => x.key !== r.key))}><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </div>
                )
              })}
            </div>
            <Button className="mt-3" disabled={rows.length >= THREE_D_MAX_DIMENSIONS} onClick={addRow}><Plus className="h-4 w-4" />Add dimension</Button>
          </Card>
        </div>

        <PartViewer params={drawn} marks={marks} selected={focused} onSelect={setFocused} className="order-first h-[300px] sm:h-[380px] lg:order-none lg:h-auto" />
      </div>

      {picking && (
        <ItemPicker
          onClose={() => setPicking(false)}
          onTake={(picked, dims) => {
            setItem(picked)
            // The item's names in its order, each placed where its name says; a saved dimension of the same name keeps its id.
            setRows((old) => dims.map((d) => {
              const kept = old.find((r) => r.name.trim().toLowerCase() === d.name.toLowerCase())
              const feature = guessFeature(d.name)
              return { ...toRow({ ...d, feature: feature === 'E' && !flange ? null : feature }), id: kept?.id, key: kept?.key ?? uid('dim') }
            }))
            setPicking(false)
          }}
        />
      )}
      {deleting && part && (
        <Modal open size="sm" title="Delete this part?" onClose={() => !remove.isPending && setDeleting(false)} footer={<>
          <Button disabled={remove.isPending} onClick={() => setDeleting(false)}>Keep it</Button>
          <Button variant="danger" disabled={remove.isPending} onClick={() => void confirmDelete()}>{remove.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Delete</Button>
        </>}>
          <p dir="auto" className="text-sm font-semibold">{part.name}</p>
          <p className="mt-2 text-sm">It leaves the list and nothing new is measured on it. {part.measurementCount > 0 ? `Its ${part.measurementCount} measured piece${part.measurementCount === 1 ? '' : 's'} stay in the records.` : ''}</p>
        </Modal>
      )}
    </div>
  )
}

/** A field of a dimension's row, under a small caption. */
function Cell({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={className}>
      <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-muted" aria-hidden>{label}</span>
      {children}
    </div>
  )
}

/** The items with dimensions set in Configuration: picking one takes its dimension names, nominals and tolerances. */
function ItemPicker({ onClose, onTake }: { onClose: () => void; onTake: (item: { itemCode: string; item: string }, dims: ThreeDDimensionInput[]) => void }) {
  const { toast } = useApp()
  const [q, setQ] = useState('')
  const [taking, setTaking] = useState('')
  const items = useThreeDItems(useDebounced(q, 250), true)
  async function take(itemCode: string, item: string) {
    setTaking(itemCode)
    try {
      const dims = await fetchItemDimensions(itemCode)
      if (dims.length === 0) return toast('That item has no dimensions set.', 'error')
      onTake({ itemCode, item }, dims.map((d) => ({ name: d.name, feature: null, nominal: d.nominal, tolPlus: d.tolPlus, tolMinus: d.tolMinus, unit: d.unit || 'mm' })))
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The item’s dimensions could not be read.', 'error')
    } finally {
      setTaking('')
    }
  }
  return (
    <Modal open size="md" title="Take the dimension names from an item" onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
      <p className="mb-3 text-sm text-muted">The items with dimensions set under Configuration → Item dimensions. Its names, nominals and tolerances replace this part’s list; each is placed on the model where its name says, for you to check.</p>
      <Input autoFocus dir="auto" placeholder="Item code or name…" aria-label="Search items" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="mt-3 max-h-[46vh] space-y-1 overflow-y-auto overscroll-contain">
        {items.isPending ? <p className="flex items-center gap-2 py-6 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>
          : items.isError ? <p role="alert" className="py-6 text-sm text-danger-600">{items.error.message}</p>
            : items.data.length === 0 ? <p className="py-6 text-sm text-muted">No item with dimensions matches.</p>
              : items.data.map((it) => (
                <button key={it.itemCode} type="button" disabled={!!taking} onClick={() => void take(it.itemCode, it.item)}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3 py-2 text-start hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:hover:bg-slate-800/60">
                  <span className="min-w-0 flex-1">
                    <span dir="auto" className="block truncate text-sm font-semibold">{it.itemCode}</span>
                    <span dir="auto" className="block truncate text-xs text-muted">{it.item}</span>
                  </span>
                  {taking === it.itemCode ? <Loader2 className="h-4 w-4 animate-spin" /> : <span className="text-xs tabular-nums text-muted">{it.dimensions} dimension{it.dimensions === 1 ? '' : 's'}</span>}
                </button>
              ))}
      </div>
    </Modal>
  )
}
