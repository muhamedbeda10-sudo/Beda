// ============================================================================
// The Energy section's charts, drawn by hand in SVG as the dashboard's are
// (dashboard/charts.tsx, whose axis helpers they share): a smooth time series
// read with a crosshair, columns (stacked, still filling, estimated), a
// heat-map, sparklines, a gauge, a segmented bar and a bullet. One palette
// (TONES) checked for colour-blind separation and contrast in both themes;
// thin marks, hairline gridlines, and a dash only ever for an estimate. Each
// chart has a text summary for a screen reader, is read with the keyboard
// (focus it, then the arrow keys), and shows its figures as a table at its
// card's Chart/Table switch.
// ============================================================================

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { LABEL_HALO, niceBounds, tickAt } from '@/components/dashboard/charts'
import { labelEvery } from '@/components/dashboard/labels'
import { Figure, type FigureTableSpec } from '@/components/dashboard/figureView'
import { cn } from '@/lib/utils'
import type { MonthValue, YearMonth } from '@/lib/tedEnergy'
import { Empty, Note } from './common'
import { findMonth, monthsSpanned, sameMonth } from './derive'
import { fmtCompact, fmtNum, fmtShare, monthLabel, monthYear } from './format'

// ---- Colour ------------------------------------------------------------------------------------------

export interface Tone {
  fill: string
  stroke: string
  bg: string
}

/**
 * The categorical slots, in a fixed order: a line keeps slot 1 or 2 wherever it is drawn, a line's categories take
 * 1–4. Checked with the dataviz validator: light (brand-500, teal-600, orange-600, fuchsia-600 on white) and dark
 * (brand-400 and the same three on slate-900) pass the lightness band, chroma, colour-blind separation (adjacent
 * pairs; slots 1–2 all pairs) and 3:1 contrast. No slot is amber or rose: those mean warning and danger here.
 */
export const TONES: readonly Tone[] = [
  { fill: 'fill-brand-500 dark:fill-brand-400', stroke: 'stroke-brand-500 dark:stroke-brand-400', bg: 'bg-brand-500 dark:bg-brand-400' },
  { fill: 'fill-teal-600', stroke: 'stroke-teal-600', bg: 'bg-teal-600' },
  { fill: 'fill-orange-600', stroke: 'stroke-orange-600', bg: 'bg-orange-600' },
  { fill: 'fill-fuchsia-600', stroke: 'stroke-fuchsia-600', bg: 'bg-fuchsia-600' },
]
/** Slot i; past the last, the last ("Other") — never a slot reused for a second name. */
export const toneAt = (i: number): Tone => TONES[Math.max(0, Math.min(TONES.length - 1, i))]
/** A figure drawn behind the one in question — last year, the usual, the hours off peak: recessive, not a series. */
export const MUTED: Tone = { fill: 'fill-slate-300 dark:fill-slate-600', stroke: 'stroke-slate-400 dark:stroke-slate-500', bg: 'bg-slate-300 dark:bg-slate-600' }

/** The heat-map's steps, light to dark (dark to light in the dark theme): one hue, the brand's. */
const HEAT = [
  'fill-brand-100 dark:fill-brand-900',
  'fill-brand-200 dark:fill-brand-800',
  'fill-brand-300 dark:fill-brand-700',
  'fill-brand-400 dark:fill-brand-500',
  'fill-brand-600 dark:fill-brand-300',
  'fill-brand-800 dark:fill-brand-100',
]
const HEAT_BG = ['bg-brand-100 dark:bg-brand-900', 'bg-brand-200 dark:bg-brand-800', 'bg-brand-300 dark:bg-brand-700', 'bg-brand-400 dark:bg-brand-500', 'bg-brand-600 dark:bg-brand-300', 'bg-brand-800 dark:bg-brand-100']
/** A reading of nothing (a fact: an empty cell, outlined) and no reading at all (not one: hatched) look different. */
const HEAT_ZERO = 'fill-transparent stroke-slate-200 dark:stroke-slate-700'

const GRID = 'stroke-slate-200 dark:stroke-slate-800'
const AXIS_TEXT = 'fill-slate-500 dark:fill-slate-400'
const HALO = LABEL_HALO
const TEXT_PX = 11

// ---- Measuring ---------------------------------------------------------------------------------------

const useMeasureEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** An element's width, measured before the first paint and again as it changes; `fallback` until then (and in a server render). */
function useWidth<T extends HTMLElement>(fallback = 640): [(el: T | null) => void, number, T | null] {
  const [el, setEl] = useState<T | null>(null)
  const [width, setWidth] = useState(0)
  useMeasureEffect(() => {
    if (!el) return
    const read = () => setWidth((w) => (Math.floor(el.clientWidth) === w ? w : Math.floor(el.clientWidth)))
    read()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(read)
    watch.observe(el)
    return () => watch.disconnect()
  }, [el])
  return [setEl, width > 0 ? width : fallback, el]
}

// ---- Shapes ------------------------------------------------------------------------------------------

type Pt = [number, number]

/** A smooth line through points that never overshoots them (monotone cubic): a peak drawn is a peak read. */
export function smoothPath(pts: readonly Pt[]): string {
  const n = pts.length
  if (n === 0) return ''
  if (n < 3) return pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join('')
  const dx: number[] = []
  const m: number[] = []
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1][0] - pts[i][0])
    m.push(dx[i] === 0 ? 0 : (pts[i + 1][1] - pts[i][1]) / dx[i])
  }
  const t: number[] = [m[0]]
  for (let i = 1; i < n - 1; i++) {
    t.push(m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]))
  }
  t.push(m[n - 2])
  let d = `M${pts[0][0]},${pts[0][1]}`
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3
    d += `C${pts[i][0] + h},${pts[i][1] + t[i] * h},${pts[i + 1][0] - h},${pts[i + 1][1] - t[i + 1] * h},${pts[i + 1][0]},${pts[i + 1][1]}`
  }
  return d
}

/** The runs of indices that hold a value, a gap breaking the line. */
function runsOf(values: readonly (number | null)[]): number[][] {
  const out: number[][] = []
  let run: number[] = []
  values.forEach((v, i) => {
    if (v === null) {
      if (run.length) out.push(run)
      run = []
    } else run.push(i)
  })
  if (run.length) out.push(run)
  return out
}

/** A column with its top corners rounded (4 px, less on a thin or short one) and its foot square on the baseline. */
function columnPath(x: number, y: number, w: number, h: number, round = true): string {
  const r = round ? Math.max(0, Math.min(4, w / 2, h)) : 0
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}

/** A value axis from 0 to a little over `top`, in round steps: its bounds, its figures, and the left margin they need. */
function valueAxis(top: number, axisFormat: (n: number) => string) {
  const axis = niceBounds(0, top, true)
  const ticks = Array.from({ length: axis.steps + 1 }, (_, i) => ({ v: tickAt(axis.min, axis.max, axis.steps, i), text: axisFormat(tickAt(axis.min, axis.max, axis.steps, i)) }))
  return { axis, ticks, x0: Math.max(28, Math.ceil(Math.max(...ticks.map((t) => t.text.length)) * 6.4 + 8)) }
}

/** The hairline gridlines and the value axis' figures beside them. */
function ValueGrid({ ticks, x0, x1, yAt }: { ticks: readonly { v: number; text: string }[]; x0: number; x1: number; yAt: (v: number) => number }) {
  return (
    <>
      {ticks.map((t) => (
        <g key={t.v}>
          <line x1={x0} x2={x1} y1={yAt(t.v)} y2={yAt(t.v)} className={GRID} strokeWidth={1} shapeRendering="crispEdges" />
          <text x={x0 - 6} y={yAt(t.v) + 3.5} textAnchor="end" fontSize={TEXT_PX} className={cn(AXIS_TEXT, 'tabular-nums')}>
            {t.text}
          </text>
        </g>
      ))}
    </>
  )
}

/**
 * A chart's drawing: its summary for a screen reader, focusable for the keyboard, and the pointer read through
 * `onPick` (a mouse as it moves, a finger as it taps) and let go by `onClear` (a mouse leaving, the focus going).
 */
function ChartSvg({ W, H, summary, onKeys, onPick, onClear, children }: { W: number; H: number; summary: string; onKeys: (e: KeyboardEvent) => void; onPick: (e: ReactPointerEvent<SVGSVGElement>, touch: boolean) => void; onClear: () => void; children: ReactNode }) {
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width={W}
      height={H}
      className="block w-full touch-pan-y rounded-md outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      role="img"
      aria-label={summary}
      tabIndex={0}
      onKeyDown={onKeys}
      onBlur={onClear}
      onPointerMove={(e) => e.pointerType === 'mouse' && onPick(e, false)}
      onPointerDown={(e) => onPick(e, e.pointerType !== 'mouse')}
      onPointerLeave={(e) => e.pointerType === 'mouse' && onClear()}
    >
      {children}
    </svg>
  )
}

// ---- Pointer and keyboard ----------------------------------------------------------------------------

/**
 * Which point of a chart is read out. A mouse reads by resting over it and lets go by leaving; a finger taps (and a
 * tap anywhere else puts the read-out away); the keyboard focuses the chart and moves with the arrows, Home and End.
 */
function useReadPoint(box: HTMLElement | null, last: number) {
  const [at, setAt] = useState<number | null>(null)
  const touch = useRef(false)
  useEffect(() => {
    if (at === null || !touch.current) return
    const away = (e: PointerEvent) => {
      if (!(box && box.contains(e.target as Node))) setAt(null)
    }
    document.addEventListener('pointerdown', away, true)
    return () => document.removeEventListener('pointerdown', away, true)
  }, [at, box])
  const clamp = (i: number) => Math.max(0, Math.min(last, i))
  return {
    at: at === null ? null : clamp(at),
    set: (i: number | null, viaTouch = false) => {
      touch.current = viaTouch
      setAt(i === null ? null : clamp(i))
    },
    keys: (e: KeyboardEvent) => {
      const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
      if (step) {
        e.preventDefault()
        touch.current = false
        setAt((p) => clamp(p === null ? last : p + step))
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault()
        setAt(e.key === 'Home' ? 0 : last)
      } else if (e.key === 'Escape') setAt(null)
    },
  }
}

/** The index under the pointer: the nearest of `count` evenly spaced positions from x0 to x1 in a drawing `W` wide. */
function indexAt(e: ReactPointerEvent<SVGSVGElement>, W: number, x0: number, x1: number, count: number, centred: boolean): number {
  const r = e.currentTarget.getBoundingClientRect()
  const x = ((e.clientX - r.left) * W) / Math.max(1, r.width)
  if (count <= 1) return 0
  const i = centred ? Math.floor(((x - x0) / (x1 - x0)) * count) : Math.round(((x - x0) / (x1 - x0)) * (count - 1))
  return Math.max(0, Math.min(count - 1, i))
}

export interface TipRow {
  key: string
  label: string
  value: string
  /** A short line in the series' colour (a stroke-* class), or a swatch (a bg-* class) for a bar's part. */
  stroke?: string
  swatch?: string
  dashed?: boolean
  muted?: boolean
}

/** The read-out by the crosshair: the moment first, then each figure, the value leading and the name after it. */
function Tooltip({ x, W, title, rows, footer }: { x: number; W: number; title: string; rows: TipRow[]; footer?: string }) {
  const right = x > W / 2
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute top-1 z-10 min-w-[9rem] max-w-[15rem] rounded-lg bg-white/95 px-3 py-2 text-xs shadow-lift ring-1 ring-slate-200 backdrop-blur-sm dark:bg-slate-800/95 dark:ring-slate-700"
      style={right ? { right: Math.max(4, W - x + 10) } : { left: Math.max(4, x + 10) }}
    >
      <p className="mb-1 font-semibold text-slate-500 dark:text-slate-400">{title}</p>
      <ul className="space-y-0.5">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-2">
            {r.stroke && (
              <svg width="12" height="6" aria-hidden className="shrink-0">
                <line x1="0" y1="3" x2="12" y2="3" strokeWidth={2.5} strokeDasharray={r.dashed ? '3 2' : undefined} className={r.stroke} />
              </svg>
            )}
            {r.swatch && <i aria-hidden className={cn('inline-block h-2.5 w-2.5 shrink-0 rounded-sm', r.swatch)} />}
            <span className={cn('font-semibold tabular-nums', r.muted ? 'text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-white')}>{r.value}</span>
            <span className="truncate text-slate-500 dark:text-slate-400">{r.label}</span>
          </li>
        ))}
      </ul>
      {footer && <p className="mt-1 border-t border-slate-100 pt-1 text-slate-500 dark:border-slate-700 dark:text-slate-400">{footer}</p>}
    </div>
  )
}

/** A key above a chart of two or more series: a short line (or a swatch) and the name, in the text's colour. */
export function Legend({ items, className }: { items: { key: string; label: string; tone: Tone; kind?: 'line' | 'box' | 'dashed' | 'faded' }[]; className?: string }) {
  if (items.length === 0) return null
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300', className)}>
      {items.map((it) => (
        <li key={it.key} className="inline-flex items-center gap-1.5">
          {it.kind === 'line' || it.kind === 'dashed' ? (
            <svg width="16" height="6" aria-hidden className="shrink-0">
              <line x1="1" y1="3" x2="15" y2="3" strokeWidth={2.5} strokeLinecap="round" strokeDasharray={it.kind === 'dashed' ? '3 3' : undefined} className={it.tone.stroke} />
            </svg>
          ) : (
            <svg width="10" height="10" aria-hidden className="shrink-0">
              <rect x="0.5" y="0.5" width="9" height="9" rx="2" className={cn(it.tone.fill, it.kind === 'faded' && 'opacity-40')} />
            </svg>
          )}
          <span dir="auto">{it.label}</span>
        </li>
      ))}
    </ul>
  )
}

/** A level drawn across a chart (the usual day), named in a key above it rather than over the marks. */
function ReferenceKey({ reference, unit, format }: { reference?: { value: number; label: string }; unit: string; format: (n: number) => string }) {
  if (!reference) return null
  return (
    <p className="mb-1 flex items-center justify-end gap-1.5 text-xs text-slate-600 dark:text-slate-300">
      <svg width="16" height="6" aria-hidden className="shrink-0">
        <line x1="0" y1="3" x2="16" y2="3" strokeWidth={1.5} className="stroke-slate-500 dark:stroke-slate-400" />
      </svg>
      {reference.label} <b className="font-semibold tabular-nums text-slate-800 dark:text-slate-100">{format(reference.value)}{unit ? ` ${unit}` : ''}</b>
    </p>
  )
}

// ---- Time series -------------------------------------------------------------------------------------

export interface TimeSeries {
  key: string
  label: string
  /** One value per position on the axis; null for none (a gap, never a zero). */
  values: readonly (number | null)[]
  tone: Tone
  /** An area (a line over a faint wash), a line alone, or a dashed line for an estimate or a reference. */
  kind?: 'area' | 'line' | 'dashed'
  /** Straight segments rather than a curve: months, whose figures have nothing between them. */
  linear?: boolean
  /** A dot on every point: a few points far apart. */
  dots?: boolean
}

export interface TimeMarker {
  index: number
  /** The series it sits on (its value), or none for a mark on the axis. */
  series: string
  label: string
  tone?: 'peak' | 'alert' | 'now'
}

/**
 * Values over evenly spaced moments — 15-minute readings, days — as smooth lines, each over a faint wash (`area`),
 * or stacked (`stacked`: each series sits on the ones before, the top line the total). A null is a gap. The
 * crosshair reads every series at the moment pointed at; markers name the moments that matter (the peak, now).
 */
export function TimeChart({
  labels,
  titles,
  series,
  unit,
  height = 240,
  stacked = false,
  format = fmtNum,
  axisFormat = fmtCompact,
  markers = [],
  reference,
  ticks,
  summary,
  table,
}: {
  /** The axis' name for each position ("06:15"); the axis writes as many as stand apart, or those in `ticks`. */
  labels: readonly string[]
  /** The read-out's title for each position ("Mon, Nov 30 · 06:15"); `labels` without it. */
  titles?: readonly string[]
  series: readonly TimeSeries[]
  unit: string
  height?: number
  stacked?: boolean
  format?: (n: number) => string
  axisFormat?: (n: number) => string
  markers?: readonly TimeMarker[]
  /** A level across the plot (the usual load), named at its end: a solid hairline. */
  reference?: { value: number; label: string }
  /** The positions named along the axis. */
  ticks?: readonly number[]
  /** What the chart shows, in a sentence, for a screen reader. */
  summary: string
  table?: () => FigureTableSpec
}) {
  const [ref, W, box] = useWidth<HTMLDivElement>()
  const n = labels.length
  const lastWithData = Math.max(0, ...series.map((s) => s.values.reduce<number>((k, v, i) => (v === null ? k : i), -1)))
  const read = useReadPoint(box, lastWithData)
  const tops = series.map((s, k) =>
    s.values.map((v, i) => {
      if (!stacked) return v
      if (v === null) return null
      let sum = 0
      for (let j = 0; j <= k; j++) sum += series[j].values[i] ?? 0
      return sum
    }),
  )
  const known = tops.flat().filter((v): v is number => v !== null)
  const spec = table ?? (() => ({ columns: [{ label: '' }, ...series.map((s) => ({ label: s.label, numeric: true, unit: ` ${unit}` }))], rows: labels.flatMap((l, i) => (series.some((s) => s.values[i] !== null) ? [[titles?.[i] ?? l, ...series.map((s) => s.values[i])]] : [])), format }))
  if (known.length === 0) return <Empty height={height} />
  const { axis, ticks: valueTicks, x0 } = valueAxis(Math.max(...known, reference?.value ?? 0) * 1.04, axisFormat)
  const x1 = W - 12
  const y0 = 18
  const y1 = height - 24
  const xAt = (i: number) => (n <= 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * i) / (n - 1))
  const yAt = (v: number) => y1 - ((y1 - y0) * (v - axis.min)) / (axis.max - axis.min || 1)
  // Times of day are named on the hour; then as many as stand apart.
  const hours = labels.flatMap((l, i) => (/^\d\d:00$/.test(l) ? [i] : []))
  const candidates = hours.length >= 2 ? hours : labels.map((_, i) => i)
  const every = labelEvery(candidates.length, x1 - x0, Math.max(...labels.map((l) => l.length)), 6.4, 44)
  const named = ticks ?? candidates.filter((_, k) => k % every === 0)
  const at = read.at
  const dotTone = (m: TimeMarker) => (m.tone === 'alert' ? 'fill-rose-600 dark:fill-rose-400' : m.tone === 'now' ? 'fill-emerald-600 dark:fill-emerald-400' : 'fill-slate-900 dark:fill-white')
  return (
    <Figure table={spec}>
      <div ref={ref} className="relative min-w-0 select-none">
        <ReferenceKey reference={reference} unit={unit} format={format} />
        <ChartSvg W={W} H={height} summary={summary} onKeys={read.keys} onPick={(e, touch) => read.set(indexAt(e, W, x0, x1, n, false), touch)} onClear={() => read.set(null)}>
          <ValueGrid ticks={valueTicks} x0={x0} x1={x1} yAt={yAt} />
          {named.map((i) => (
            <text key={i} x={xAt(i)} y={height - 7} textAnchor={i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'} fontSize={TEXT_PX} className={cn(AXIS_TEXT, 'tabular-nums')}>
              {labels[i]}
            </text>
          ))}
          {series.map((s, k) =>
            runsOf(tops[k]).map((run, r) => {
              const pts = run.map((i): Pt => [xAt(i), yAt(tops[k][i]!)])
              const line = s.linear ? pts.map(([x, y], j) => `${j ? 'L' : 'M'}${x},${y}`).join('') : smoothPath(pts)
              const kind = s.kind ?? 'area'
              const floor = stacked && k > 0 ? [...run].reverse().map((i): Pt => [xAt(i), yAt(tops[k - 1][i] ?? 0)]) : null
              const area = kind === 'area' ? (floor ? `${line}L${floor.map((p) => p.join(',')).join('L')}Z` : `${line}L${pts[pts.length - 1][0]},${y1}L${pts[0][0]},${y1}Z`) : null
              return (
                <g key={`${s.key}-${r}`} className="pointer-events-none">
                  {area && <path d={area} className={s.tone.fill} fillOpacity={stacked ? 0.22 : 0.12} />}
                  <path d={line} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={kind === 'dashed' ? '5 4' : undefined} className={s.tone.stroke} />
                  {(run.length === 1 || s.dots) && pts.map(([x, y]) => <circle key={x} cx={x} cy={y} r={3.5} strokeWidth={2} className={cn(s.tone.fill, HALO)} />)}
                </g>
              )
            }),
          )}
          {reference && <line x1={x0} x2={x1} y1={yAt(reference.value)} y2={yAt(reference.value)} strokeWidth={1.5} className="pointer-events-none stroke-slate-500 dark:stroke-slate-400" />}
          {markers.map((m) => {
            const k = series.findIndex((s) => s.key === m.series)
            const v = k >= 0 ? tops[k][m.index] : null
            if (v === null || v === undefined) return null
            const x = xAt(m.index)
            const y = yAt(v)
            const beside = m.tone === 'now' && x < W - 90
            const anchor = beside ? 'start' : x > W - 90 ? 'end' : x < x0 + 60 ? 'start' : 'middle'
            return (
              <g key={`${m.series}-${m.index}-${m.label}`} className="pointer-events-none">
                {m.tone === 'now' && <circle cx={x} cy={y} r={8} className="fill-emerald-500/25 motion-safe:animate-pulse" />}
                <circle cx={x} cy={y} r={4.5} strokeWidth={2} className={cn(dotTone(m), HALO)} />
                {m.label && (
                  <text x={beside ? x + 10 : x} y={beside ? y + 4 : Math.max(12, y - 10)} textAnchor={anchor} fontSize={TEXT_PX} fontWeight={700} className={cn('fill-slate-800 dark:fill-slate-100', HALO)} strokeWidth={3.5} style={{ paintOrder: 'stroke' }}>
                    {m.label}
                  </text>
                )}
              </g>
            )
          })}
          {at !== null && (
            <g className="pointer-events-none">
              <line x1={xAt(at)} x2={xAt(at)} y1={y0 - 6} y2={y1} strokeWidth={1} className="stroke-slate-400 dark:stroke-slate-500" />
              {series.map((s, k) => {
                const v = tops[k][at]
                return v === null ? null : <circle key={s.key} cx={xAt(at)} cy={yAt(v)} r={4} strokeWidth={2} className={cn(s.tone.fill, HALO)} />
              })}
            </g>
          )}
        </ChartSvg>
        {at !== null && (
          <Tooltip
            x={xAt(at)}
            W={W}
            title={titles?.[at] ?? labels[at]}
            rows={[...series]
              .map((s) => ({ key: s.key, label: s.label, value: s.values[at] === null ? 'No reading' : `${format(s.values[at]!)} ${unit}`, stroke: s.tone.stroke, dashed: s.kind === 'dashed', muted: s.values[at] === null }))
              .reverse()}
            footer={stacked && series.length > 1 && tops[series.length - 1][at] !== null ? `Total ${format(tops[series.length - 1][at]!)} ${unit}` : undefined}
          />
        )}
      </div>
    </Figure>
  )
}

// ---- Columns -----------------------------------------------------------------------------------------

export interface ColumnPart {
  key: string
  label: string
  value: number
  tone: Tone
}

export interface ColumnDatum {
  key: string
  /** The name along the axis ("Nov 24"); the axis writes as many as stand apart. */
  label: string
  /** The read-out's title ("Tue, Nov 24"). */
  title: string
  /** Its parts, bottom up; null when TedEn has nothing for it (drawn as a gap, never a zero). */
  parts: readonly ColumnPart[] | null
  /** Still filling (today, this month): drawn faded, and said so in the read-out. */
  partial?: boolean
  /** An estimate of what is still to come, drawn dashed above the column. */
  estimate?: number | null
  /** Drawn in full where the others are faded (the peak hours). */
  emphasis?: boolean
  /** A line under the figures in the read-out. */
  note?: string
}

/**
 * Columns from one baseline — a day, a month, an hour each — stacked when they have several parts, the 2 px gap of
 * the surface between parts. A column still filling is faded; an estimate is a dashed outline above it; a column
 * TedEn has nothing for is a gap with a small mark on the baseline. Figures are written on the columns in `labelled`.
 */
export function ColumnChart({
  columns,
  unit,
  height = 220,
  format = fmtNum,
  axisFormat = fmtCompact,
  reference,
  labelled = [],
  fadeUnemphasised = false,
  summary,
  table,
}: {
  columns: readonly ColumnDatum[]
  unit: string
  height?: number
  format?: (n: number) => string
  axisFormat?: (n: number) => string
  reference?: { value: number; label: string }
  /** The columns whose total is written on top. */
  labelled?: readonly number[]
  /** With some columns emphasised, the rest drawn faded. */
  fadeUnemphasised?: boolean
  summary: string
  table?: () => FigureTableSpec
}) {
  const [ref, W, box] = useWidth<HTMLDivElement>()
  const n = columns.length
  const read = useReadPoint(box, n - 1)
  const totals = columns.map((c) => (c.parts ? c.parts.reduce((s, p) => s + p.value, 0) : null))
  const partNames = [...new Map(columns.flatMap((c) => c.parts ?? []).map((p) => [p.key, p.label])).entries()]
  const spec =
    table ??
    (() => ({
      columns: [{ label: '' }, ...(partNames.length > 1 ? partNames.map(([, label]) => ({ label, numeric: true, unit: ` ${unit}` })) : []), { label: 'Total', numeric: true, unit: ` ${unit}` }, ...(columns.some((c) => c.estimate) ? [{ label: 'Estimate', numeric: true, unit: ` ${unit}` }] : [])],
      rows: columns.map((c, i) => [
        `${c.title}${c.partial ? ' (so far)' : ''}`,
        ...(partNames.length > 1 ? partNames.map(([key]) => c.parts?.find((p) => p.key === key)?.value ?? null) : []),
        totals[i],
        ...(columns.some((x) => x.estimate) ? [c.estimate != null && totals[i] !== null ? totals[i]! + c.estimate : null] : []),
      ]),
      format,
    }))
  const reach = Math.max(0, ...columns.map((c, i) => (totals[i] ?? 0) + (c.estimate ?? 0)), reference?.value ?? 0)
  if (n === 0 || reach <= 0) return <Empty height={height} />
  const { axis, ticks: valueTicks, x0 } = valueAxis(reach * 1.08, axisFormat)
  const x1 = W - 8
  const y0 = 18
  const y1 = height - 24
  const slot = (x1 - x0) / n
  const barW = slot < 8 ? Math.max(2, slot - 2) : Math.min(24, slot * 0.66)
  const xAt = (i: number) => x0 + slot * i + slot / 2
  const yAt = (v: number) => y1 - ((y1 - y0) * v) / (axis.max || 1)
  const every = labelEvery(n, x1 - x0, Math.max(...columns.map((c) => c.label.length)), 6.4, 30)
  const emphasised = fadeUnemphasised && columns.some((c) => c.emphasis)
  const at = read.at
  return (
    <Figure table={spec}>
      <div ref={ref} className="relative min-w-0 select-none">
        <ReferenceKey reference={reference} unit={unit} format={format} />
        <ChartSvg W={W} H={height} summary={summary} onKeys={read.keys} onPick={(e, touch) => read.set(indexAt(e, W, x0, x1, n, true), touch)} onClear={() => read.set(null)}>
          {at !== null && <rect x={x0 + slot * at} y={y0 - 8} width={slot} height={y1 - y0 + 8} rx={4} className="pointer-events-none fill-slate-100 dark:fill-slate-800/70" />}
          <ValueGrid ticks={valueTicks} x0={x0} x1={x1} yAt={yAt} />
          {columns.map((c, i) => {
            const x = xAt(i) - barW / 2
            const faded = c.partial || (emphasised && !c.emphasis)
            if (!c.parts) return <line key={c.key} x1={xAt(i) - 3} x2={xAt(i) + 3} y1={y1 - 1} y2={y1 - 1} strokeWidth={2} strokeLinecap="round" className="stroke-slate-300 dark:stroke-slate-600" />
            let base = y1
            const drawn = c.parts.filter((p) => p.value > 0)
            const total = totals[i] ?? 0
            return (
              <g key={c.key} className="pointer-events-none">
                {drawn.map((p, k) => {
                  const h = y1 - yAt(p.value)
                  const top = k === drawn.length - 1
                  const gap = k > 0 && h > 3 ? 2 : 0
                  const y = base - h
                  base = y
                  return <path key={p.key} d={columnPath(x, y, barW, Math.max(0, h - gap), top && !c.estimate)} className={p.tone.fill} fillOpacity={faded ? 0.38 : 1} />
                })}
                {c.estimate != null && c.estimate > 0 && (
                  <path d={columnPath(x + 0.75, yAt(total + c.estimate), barW - 1.5, y1 - yAt(c.estimate) - 2)} transform="translate(0,-2)" className={cn(drawn[drawn.length - 1]?.tone.stroke ?? TONES[0].stroke, drawn[drawn.length - 1]?.tone.fill ?? TONES[0].fill)} fillOpacity={0.08} strokeWidth={1.5} strokeDasharray="4 3" />
                )}
              </g>
            )
          })}
          {reference && <line x1={x0} x2={x1} y1={yAt(reference.value)} y2={yAt(reference.value)} strokeWidth={1.5} className="pointer-events-none stroke-slate-500 dark:stroke-slate-400" />}
          {labelled.map((i) => {
            const c = columns[i]
            const t = totals[i]
            if (!c || t === null) return null
            const top = yAt(t + (c.estimate ?? 0))
            return (
              <text key={`l${i}`} x={xAt(i)} y={top - 6} textAnchor={i === 0 ? 'start' : i === n - 1 && slot < 40 ? 'end' : 'middle'} fontSize={TEXT_PX} fontWeight={700} className={cn('pointer-events-none fill-slate-700 dark:fill-slate-200 tabular-nums', HALO)} strokeWidth={3} style={{ paintOrder: 'stroke' }}>
                {c.estimate ? `≈ ${axisFormat(t + c.estimate)}` : axisFormat(t)}
              </text>
            )
          })}
          {columns.map((c, i) =>
            i % every === 0 || (i === n - 1 && n - 1 - Math.floor((n - 1) / every) * every >= every / 2) ? (
              <text key={`x${c.key}`} x={xAt(i)} y={height - 7} textAnchor="middle" fontSize={TEXT_PX} className={cn(AXIS_TEXT, 'tabular-nums', (c.partial || c.emphasis) && 'font-semibold')}>
                {c.label}
              </text>
            ) : null,
          )}
        </ChartSvg>
        {at !== null && columns[at] && (
          <Tooltip
            x={xAt(at)}
            W={W}
            title={`${columns[at].title}${columns[at].partial ? ' · so far' : ''}`}
            rows={
              columns[at].parts === null
                ? [{ key: 'none', label: 'TedEn has no figures for this', value: 'No data', muted: true }]
                : [
                    ...[...columns[at].parts!].reverse().map((p) => ({ key: p.key, label: columns[at].parts!.length > 1 ? p.label : '', value: `${format(p.value)} ${unit}`, swatch: p.tone.bg })),
                    ...(columns[at].estimate ? [{ key: 'est', label: 'estimated by month end', value: `≈ ${format(totals[at]! + columns[at].estimate!)} ${unit}`, stroke: TONES[0].stroke, dashed: true }] : []),
                  ]
            }
            footer={columns[at].note ?? (columns[at].parts && columns[at].parts!.length > 1 ? `Total ${format(totals[at]!)} ${unit}` : undefined)}
          />
        )}
      </div>
    </Figure>
  )
}

/**
 * A figure a month as columns from the first month to the last: this month faded, still filling, with the rest of
 * its estimate dashed on top; a month TedEn has no row for left as a gap, and named under the chart.
 */
export function MonthColumns({ rows, month, estimate, unit, what }: { rows: readonly MonthValue[]; month: YearMonth; estimate: number | null; unit: string; what: string }) {
  const span = monthsSpanned(rows)
  const missing = span.filter((m) => !findMonth(rows, m))
  const columns = span.map((m) => {
    const v = findMonth(rows, m)?.value
    const current = sameMonth(m, month)
    return {
      key: `${m.year}-${m.month}`,
      label: monthLabel(m.year, m.month, month.year),
      title: monthYear(m.year, m.month),
      parts: v === undefined ? null : [{ key: 'v', label: what, value: v, tone: TONES[0] }],
      partial: current,
      estimate: current && v !== undefined && estimate !== null && estimate > v ? estimate - v : null,
    }
  })
  const peak = columns.reduce((best, c, i) => ((c.parts?.[0].value ?? 0) > (columns[best].parts?.[0].value ?? 0) ? i : best), 0)
  return (
    <>
      <ColumnChart unit={unit} height={250} columns={columns} labelled={[peak, columns.length - 1]} summary={`${what} by month from ${columns[0].title} to ${columns[columns.length - 1].title}; the most in ${columns[peak].title}.`} />
      {missing.length > 0 && <Note>No figures from TedEn for {missing.map((m) => monthYear(m.year, m.month)).join(', ')}: the gap is missing data, not zero.</Note>}
    </>
  )
}

// ---- Heat-map ----------------------------------------------------------------------------------------

/**
 * A grid of rows by columns — machines by hour, weeks by weekday — each cell's shade its value on one scale. A cell
 * with no reading is hatched, one of nothing is the palest step: the two are not the same thing.
 */
export function Heatmap({
  rows,
  columns,
  values,
  unit,
  format = fmtNum,
  summary,
  cellTitle,
  rowLabelWidth,
  cellHeight = 24,
  marks,
  ringed,
  scale = 'all',
}: {
  rows: readonly { key: string; label: string; sub?: string }[]
  /** The columns' names; '' leaves one unnamed (every few hours are named). */
  columns: readonly string[]
  /** Each row's values: null for no reading (hatched), undefined for no cell at all (outside the period). */
  values: readonly (readonly (number | null | undefined)[])[]
  unit: string
  format?: (n: number) => string
  summary: string
  /** The read-out's title for a cell. */
  cellTitle: (row: number, col: number) => string
  rowLabelWidth?: number
  cellHeight?: number
  /** A word inside some cells (a day's date). */
  marks?: (row: number, col: number) => string | null
  /** A cell ringed: one still filling in (today). */
  ringed?: (row: number, col: number) => boolean
  /** One scale for every cell, or each row on its own (when it draws power, whatever its size). */
  scale?: 'all' | 'row'
}) {
  const [ref, W] = useWidth<HTMLDivElement>()
  const [at, setAt] = useState<{ r: number; c: number } | null>(null)
  const all = values.flat().filter((v): v is number => typeof v === 'number')
  const max = Math.max(0, ...all)
  const labelW = rowLabelWidth ?? Math.min(150, Math.max(64, Math.round(W * 0.28)))
  const top = 18
  const cols = columns.length
  const cellW = cols ? (W - labelW) / cols : 0
  const H = top + rows.length * cellHeight + 4
  const rowMax = values.map((row) => Math.max(0, ...row.filter((v): v is number => typeof v === 'number')))
  const step = (v: number, r: number) => {
    const top = scale === 'row' ? rowMax[r] : max
    return v <= 0 || top <= 0 ? -1 : Math.min(HEAT.length - 1, Math.floor((v / top) * HEAT.length - 1e-9))
  }
  const spec = () => ({ columns: [{ label: '' }, ...columns.map((c, i) => ({ label: c || String(i + 1), numeric: true }))], rows: rows.map((r, i) => [r.label, ...values[i].map((v) => v ?? null)]), format })
  if (rows.length === 0 || cols === 0 || all.length === 0) return <Empty height={160} />
  const keys = (e: KeyboardEvent) => {
    const move: Record<string, [number, number]> = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] }
    const d = move[e.key]
    if (d) {
      e.preventDefault()
      setAt((p) => ({ r: Math.max(0, Math.min(rows.length - 1, (p?.r ?? 0) + (p ? d[0] : 0))), c: Math.max(0, Math.min(cols - 1, (p?.c ?? 0) + (p ? d[1] : 0))) }))
    } else if (e.key === 'Escape') setAt(null)
  }
  const pick = (e: ReactPointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - r.left) * W) / Math.max(1, r.width)
    const y = ((e.clientY - r.top) * H) / Math.max(1, r.height)
    const c = Math.floor((x - labelW) / cellW)
    const row = Math.floor((y - top) / cellHeight)
    setAt(c >= 0 && c < cols && row >= 0 && row < rows.length ? { r: row, c } : null)
  }
  const v = at ? (values[at.r]?.[at.c] ?? null) : null
  return (
    <Figure table={spec}>
      <div ref={ref} className="relative min-w-0 select-none">
        <ChartSvg W={W} H={H} summary={summary} onKeys={keys} onPick={pick} onClear={() => setAt(null)}>
          <defs>
            <pattern id="energy-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="5" strokeWidth={1.5} className="stroke-slate-300 dark:stroke-slate-600" />
            </pattern>
          </defs>
          {columns.map((c, i) =>
            c ? (
              <text key={`c${i}`} x={labelW + cellW * i + cellW / 2} y={11} textAnchor="middle" fontSize={10} className={cn(AXIS_TEXT, 'tabular-nums')}>
                {c}
              </text>
            ) : null,
          )}
          {rows.map((row, r) => (
            <g key={row.key}>
              <text x={labelW - 8} y={top + r * cellHeight + cellHeight / 2 + 4} textAnchor="end" fontSize={TEXT_PX} className={cn('fill-slate-700 dark:fill-slate-200', at?.r === r && 'font-semibold')}>
                {row.label.length > Math.floor((labelW - 10) / 7) ? `${row.label.slice(0, Math.floor((labelW - 10) / 7) - 1)}…` : row.label}
              </text>
              {values[r].map((val, c) => {
                if (val === undefined) return null
                const s = val === null ? null : step(val, r)
                const x = labelW + cellW * c + 1
                const y = top + r * cellHeight + 1
                const word = marks?.(r, c)
                return (
                  <g key={c}>
                    <rect x={x + 0.5} y={y + 0.5} width={Math.max(1, cellW - 3)} height={cellHeight - 3} rx={3} strokeWidth={s === -1 ? 1 : 0} className={val === null ? undefined : s === -1 ? HEAT_ZERO : HEAT[s!]} fill={val === null ? 'url(#energy-hatch)' : undefined} />
                    {ringed?.(r, c) && <rect x={x + 1} y={y + 1} width={Math.max(1, cellW - 4)} height={cellHeight - 4} rx={2.5} fill="none" strokeWidth={2} strokeDasharray="3 2" className="stroke-slate-600 dark:stroke-slate-300" />}
                    {word && cellW > 24 && (
                      <text x={x + (cellW - 2) / 2} y={y + cellHeight / 2 + 2.5} textAnchor="middle" fontSize={10} className={cn('pointer-events-none tabular-nums', s !== null && s >= 3 ? 'fill-white dark:fill-slate-900' : 'fill-slate-600 dark:fill-slate-300')}>
                        {word}
                      </text>
                    )}
                  </g>
                )
              })}
            </g>
          ))}
          {at && <rect x={labelW + cellW * at.c} y={top + at.r * cellHeight} width={cellW} height={cellHeight} rx={4} fill="none" strokeWidth={2} className="pointer-events-none stroke-slate-900 dark:stroke-white" />}
        </ChartSvg>
        {at && <Tooltip x={labelW + cellW * at.c + cellW / 2} W={W} title={cellTitle(at.r, at.c)} rows={[{ key: 'v', label: '', value: v === null ? 'No reading' : `${format(v)} ${unit}`, muted: v === null }]} />}
        <div className="mt-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <svg width="12" height="12" aria-hidden>
              <rect x="0.5" y="0.5" width="11" height="11" rx="2" fill="none" className="stroke-slate-300 dark:stroke-slate-600" />
            </svg>
            Nothing used
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="12" height="12" aria-hidden>
              <rect width="12" height="12" rx="2" fill="url(#energy-hatch)" />
            </svg>
            No reading
          </span>
          <span className="inline-flex items-center gap-1">
            <span>{scale === 'row' ? 'Its quietest' : '0'}</span>
            <span className="inline-flex overflow-hidden rounded-sm" aria-hidden>
              {HEAT_BG.map((c) => (
                <i key={c} className={cn('inline-block h-2.5 w-4', c)} />
              ))}
            </span>
            <span className="tabular-nums">{scale === 'row' ? 'its busiest' : `${fmtCompact(max)} ${unit}`}</span>
          </span>
        </div>
      </div>
    </Figure>
  )
}

// ---- Small figures -----------------------------------------------------------------------------------

/**
 * A tiny line of a few values under a figure: no axes, a faint wash, the last point marked. It shows the shape, so it
 * spans the values' own range (a flat run is drawn level through the middle); a missing value is stepped over. Drawn
 * on a 100-wide box stretched to its place, so nothing is measured: the line keeps its width, the dot is laid over it.
 */
export function Sparkline({ values, tone = TONES[0], height = 32, className, label }: { values: readonly (number | null)[]; tone?: Tone; height?: number; className?: string; label?: string }) {
  const known = values.flatMap((v, i) => (v === null ? [] : [[i, v] as const]))
  const n = values.length
  const lo = Math.min(...known.map(([, v]) => v))
  const hi = Math.max(...known.map(([, v]) => v))
  const flat = hi - lo <= Math.abs(hi) * 0.005
  const pad = 3
  const xAt = (i: number) => (100 * i) / Math.max(1, n - 1)
  const yAt = (v: number) => (flat ? height / 2 : height - pad - ((height - pad * 2) * (v - lo)) / (hi - lo))
  const pts = known.map(([i, v]): Pt => [xAt(i), yAt(v)])
  const d = smoothPath(pts)
  const last = pts[pts.length - 1]
  return (
    <div className={cn('relative min-w-0', className)} style={{ height }} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {pts.length >= 2 && (
        <>
          <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
            <path d={`${d}L${last[0]},${height}L${pts[0][0]},${height}Z`} className={tone.fill} fillOpacity={0.1} />
            <path d={d} fill="none" strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className={tone.stroke} />
          </svg>
          <i aria-hidden className={cn('absolute h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full ring-[1.5px] ring-white dark:ring-slate-900', tone.bg)} style={{ left: `${last[0]}%`, top: last[1] }} />
        </>
      )}
    </div>
  )
}

/** A half-circle gauge: the value against a scale of 0 to `max`, the figure in the middle. */
export function Gauge({ value, max, children, label }: { value: number | null; max: number; children?: ReactNode; label: string }) {
  const r = 80
  const cx = 100
  const cy = 96
  const share = value === null || max <= 0 ? 0 : Math.max(0, Math.min(1, value / max))
  const arc = (from: number, to: number) => {
    const a0 = Math.PI * (1 - from)
    const a1 = Math.PI * (1 - to)
    return `M${cx + r * Math.cos(a0)},${cy - r * Math.sin(a0)}A${r},${r} 0 0 1 ${cx + r * Math.cos(a1)},${cy - r * Math.sin(a1)}`
  }
  return (
    <div className="relative mx-auto w-full max-w-[17rem]">
      <svg viewBox="0 0 200 108" className="block w-full" role="img" aria-label={label}>
        <path d={arc(0, 1)} fill="none" strokeWidth={14} strokeLinecap="round" className="stroke-slate-100 dark:stroke-slate-800" />
        {share > 0 && <path d={arc(0, Math.max(0.012, share))} fill="none" strokeWidth={14} strokeLinecap="round" className={cn(TONES[0].stroke)} />}
      </svg>
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center">{children}</div>
    </div>
  )
}

export interface SegmentPart {
  key: string
  label: string
  value: number
  share: number
  tone: Tone
  text: string
}

/** One whole in parts: a 28 px bar, each part as wide as its share, the share written inside where it fits; the names under it. */
export function SegmentBar({ parts, label }: { parts: readonly SegmentPart[]; label: string }) {
  const shown = parts.filter((p) => p.share > 0)
  return (
    <div>
      <div role="img" aria-label={`${label}: ${shown.map((p) => `${p.label} ${fmtShare(p.share)}`).join(', ')}`} className="flex h-7 w-full gap-0.5 overflow-hidden rounded-md">
        {shown.map((p) => (
          <div key={p.key} className={cn('flex min-w-[3px] items-center rounded px-2 text-xs font-semibold text-white', p.tone.bg)} style={{ width: `${p.share}%` }}>
            {p.share >= 14 && <span className="tabular-nums">{fmtShare(p.share)}</span>}
          </div>
        ))}
      </div>
      <ul className="mt-3 space-y-2">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center justify-between gap-3 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <i aria-hidden className={cn('inline-block h-2.5 w-2.5 shrink-0 rounded-sm', p.tone.bg)} />
              <span dir="auto" className="truncate font-medium text-slate-700 dark:text-slate-200">
                {p.label}
              </span>
            </span>
            <span className="shrink-0 tabular-nums text-slate-500 dark:text-slate-400">
              {p.text} · <span className="font-semibold text-slate-900 dark:text-white">{fmtShare(p.share)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * A month so far against the last one: a solid bar for what is done, a dashed outline on to the estimate for the
 * month's end, and a tick at last month's whole figure; the three named in a key under it.
 */
export function Bullet({ done, estimate, mark, format = fmtNum, label }: { done: number; estimate: number | null; mark: { value: number; label: string } | null; format?: (n: number) => string; label: string }) {
  const max = Math.max(done, estimate ?? 0, mark?.value ?? 0) * 1.05 || 1
  const pct = (v: number) => `${Math.min(100, (v / max) * 100)}%`
  const ahead = estimate !== null && estimate > done
  return (
    <div>
      <div role="img" aria-label={label} className="relative h-4 rounded-full bg-slate-100 dark:bg-slate-800">
        {ahead && <div className="absolute inset-y-0 left-0 rounded-full border-[1.5px] border-dashed border-brand-500 bg-brand-500/10 dark:border-brand-400 dark:bg-brand-400/10" style={{ width: pct(estimate!) }} />}
        <div className="absolute inset-y-0 left-0 rounded-full bg-brand-500 dark:bg-brand-400" style={{ width: pct(done) }} />
        {mark && <div className="absolute -inset-y-1.5 w-[3px] -translate-x-1/2 rounded-full bg-slate-800 ring-2 ring-white dark:bg-slate-100 dark:ring-slate-900" style={{ left: pct(mark.value) }} />}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-slate-600 dark:text-slate-300">
        <li className="inline-flex items-center gap-1.5">
          <i aria-hidden className="inline-block h-2.5 w-4 rounded-full bg-brand-500 dark:bg-brand-400" />
          So far <b className="font-semibold tabular-nums text-slate-900 dark:text-white">{format(done)}</b>
        </li>
        {ahead && (
          <li className="inline-flex items-center gap-1.5">
            <i aria-hidden className="inline-block h-2.5 w-4 rounded-full border-[1.5px] border-dashed border-brand-500 bg-brand-500/10 dark:border-brand-400" />
            Month-end estimate <b className="font-semibold tabular-nums text-slate-900 dark:text-white">≈ {format(estimate!)}</b>
          </li>
        )}
        {mark && (
          <li className="inline-flex items-center gap-1.5">
            <i aria-hidden className="inline-block h-3 w-[3px] rounded-full bg-slate-800 dark:bg-slate-100" />
            {mark.label} <b className="font-semibold tabular-nums text-slate-900 dark:text-white">{format(mark.value)}</b>
          </li>
        )}
      </ul>
    </div>
  )
}

/** The largest few, ranked: each one's name, its figure and share, and a bar as long as its figure against the first. */
export function RankBars({ rows, label }: { rows: readonly { key: string; name: string; sub?: string; value: number; share: number; tone: Tone; text: string }[]; label: string }) {
  const max = Math.max(0, ...rows.map((r) => r.value))
  return (
    <ol aria-label={label} className="space-y-3">
      {rows.map((r, i) => (
        <li key={r.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="w-3 shrink-0 text-xs font-semibold tabular-nums text-slate-400 dark:text-slate-500">{i + 1}</span>
              <span className="truncate font-medium text-slate-800 dark:text-slate-100">{r.name}</span>
              {r.sub && <span className="min-w-0 truncate text-xs text-slate-500 dark:text-slate-400">{r.sub}</span>}
            </span>
            <span className="shrink-0 text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {r.text} · <b className="font-semibold text-slate-900 dark:text-white">{fmtShare(r.share)}</b>
            </span>
          </div>
          <div className="ms-5 mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div className={cn('h-full rounded-full', r.tone.bg)} style={{ width: `${max > 0 ? (r.value / max) * 100 : 0}%` }} />
          </div>
        </li>
      ))}
    </ol>
  )
}
