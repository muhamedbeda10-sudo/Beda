// ============================================================================
// Forms: the inspection record laid on the factory's forms. A record's samples
// go under the form's hours, 08:00 to 15:00, each in the column of the hour it
// was recorded in on the factory's clock; a sample with no column of its own
// follows on a page headed by the real times. Its readings fill the rows by
// the dimension's name, and its quantities, coils and defects the boxes around
// them. The fields the registry calls always OK are filled unless the item was
// rejected, held or failed. With no record the form is blank, as the paper is.
// ============================================================================

import { formRule, okBlockers } from '@qc/shared/forms'
import type { FormRecord, InspectionSheetDefect, InspectionSheetSample, InspectionSheetSession } from '@qc/shared/inspectionSheets'
import { GridBuilder, PAGE_H_MM, PAGE_W_MM, type CellStyle, type GPage } from './grid'
import { DAILY_FORM, FORM_LOGO, WELD_DEFECTS, type FormRow, type FormTemplate } from './templates'

/** Time columns on one page, as the paper has. */
export const SAMPLES_PER_PAGE = 8
/** Rows on one page of the daily Inspection Sheet, as the paper has. */
export const DAILY_ROWS_PER_PAGE = 16

const PAPER_TIMES = ['8:00 AM', '9:00 AM', '10:00 AM', '11:00 AM', '12:00 PM', '1:00 PM', '2:00 PM', '3:00 PM']
const PAPER_TIMES_24 = ['8:00', '9:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00']

const RED = '#C00000'
const FAIL_FILL = '#FDE2E2'
const HEAD_FILL = '#DBE5F1'

const B: CellStyle = { bold: true }
const LABEL: CellStyle = { bold: true, size: 8 }
const VALUE: CellStyle = { size: 8 }

/** A number as a sheet writes it: no trailing zeros, three decimals at most. */
export function sheetNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return ''
  return String(Number(n.toFixed(3)))
}

/** A recorded tolerance as the forms write one: ± 0.5, or (+1)(-0.5). */
export function toleranceText(plus: number | null, minus: number | null): string {
  if (plus === null && minus === null) return ''
  const p = Math.abs(plus ?? 0)
  const m = Math.abs(minus ?? 0)
  if (p === m) return `± ${sheetNumber(p)}`
  return `(+${sheetNumber(p)})(-${sheetNumber(m)})`
}

/** A dimension's name reduced to what identifies it: case, spaces and marks aside; the forms' "Angel" is an angle. */
export function dimensionKey(name: string): string {
  const k = name.toUpperCase().replace(/[^A-Z0-9؀-ۿØΦ<>]/g, '')
  return k.replace(/ANGEL/g, 'ANGLE').replace(/^STEPP$/, 'STEP')
}

const zoneParts = (iso: string, timeZone: string, options: Intl.DateTimeFormatOptions) => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, ...options }).formatToParts(new Date(iso))
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return get
}

/** A calendar day on the factory's clock: 05/11/2026. */
export function sheetDate(iso: string, timeZone: string): string {
  const get = zoneParts(iso, timeZone, { day: '2-digit', month: '2-digit', year: 'numeric' })
  return `${get('day')}/${get('month')}/${get('year')}`
}

/** A time on the factory's clock: 8:05 AM, or 8:05 for the welding form. */
export function sheetTime(iso: string, timeZone: string, twelve = true): string {
  const get = zoneParts(iso, timeZone, { hour: 'numeric', minute: '2-digit', hour12: twelve })
  const hm = `${Number(get('hour'))}:${get('minute')}`
  return twelve ? `${hm} ${get('dayPeriod').toUpperCase()}` : hm
}

const distinct = (values: string[]) => Array.from(new Set(values.map((v) => v.trim()).filter(Boolean)))

const REJECTED = new Set(['Rejected', 'Scrap'])

export interface SheetQuantities {
  total: string
  sample: string
  accepted: string
  rejected: string
  hold: string
  repair: string
}

/** The quantity boxes of a form, from the samples it covers. */
export function sheetQuantities(total: number | null, samples: InspectionSheetSample[]): SheetQuantities {
  if (samples.length === 0) return { total: sheetNumber(total), sample: '', accepted: '', rejected: '', hold: '', repair: '' }
  const sum = (pick: (d: InspectionSheetDefect) => boolean) => samples.reduce((n, x) => n + x.defects.filter(pick).reduce((m, d) => m + d.qty, 0), 0)
  const sample = samples.reduce((n, x) => n + x.sampleQty, 0)
  const rejected = sum((d) => REJECTED.has(d.disposition))
  const hold = sum((d) => d.disposition === 'Hold')
  const repair = sum((d) => d.disposition === 'Repair')
  return {
    total: sheetNumber(total),
    sample: sheetNumber(sample),
    accepted: sheetNumber(Math.max(0, sample - rejected - hold - repair)),
    rejected: sheetNumber(rejected),
    hold: sheetNumber(hold),
    repair: sheetNumber(repair),
  }
}

/** What a sample came to: its defects' dispositions first, then its readings. */
export function sampleDecision(x: InspectionSheetSample): string {
  if (x.defects.some((d) => REJECTED.has(d.disposition))) return 'Rejected'
  if (x.defects.some((d) => d.disposition === 'Hold')) return 'Hold'
  if (x.defects.some((d) => d.disposition === 'Repair')) return 'Repair'
  if (x.dimensions.some((d) => d.status === 'Fail')) return 'Out of tol.'
  if (x.defects.length > 0) return 'Accepted *'
  return 'Accepted'
}

/** The defects of the samples as one remark: "Scratch ×3 (Hold); Burr ×1 (Repair)". */
export function defectRemarks(samples: InspectionSheetSample[], skip: (d: InspectionSheetDefect) => boolean = () => false): string {
  const by = new Map<string, number>()
  for (const x of samples) for (const d of x.defects) if (!skip(d)) by.set(`${d.defectName} (${d.disposition})`, (by.get(`${d.defectName} (${d.disposition})`) ?? 0) + d.qty)
  return Array.from(by, ([name, qty]) => name.replace(/ \(([^)]*)\)$/, ` ×${sheetNumber(qty)} ($1)`)).join('; ')
}

const coilsText = (samples: InspectionSheetSample[]) => distinct(samples.flatMap((x) => x.coils.map((c) => c.coilNumber))).join(', ')

interface Reading {
  text: string
  fail: boolean
  /** A field that is always OK, left blank for what the record says. */
  hole?: boolean
}

interface FilledRow {
  label: string
  tol: string
  /** The first measured value of the day, never the drawing's nominal. */
  read: Reading | null
  /** Nothing measured for it in any sample, and nothing that stands for it. */
  missing: boolean
  /** Always OK by the registry. */
  ok: boolean
  /** What was measured on an always-OK row, which prints OK over it. */
  measured: string | null
  ar?: string
  en?: string
  /** One per sample of the session, in order. */
  readings: (Reading | null)[]
}

/**
 * The codes a recorded name carries besides its whole: "Width A" → A, "D1(Left)" → D1, "Radius R 2" → R2,
 * "C-flange" → C. A code is a capital letter or three, with a number or none; or a letter with a number.
 */
export function dimensionCodes(name: string): string[] {
  const tokens = name.split(/[\s()[\]{}\-–—_/\\:;,.=+*#'"`|]+/).filter(Boolean)
  const codes: string[] = []
  tokens.forEach((token, i) => {
    const next = tokens[i + 1]
    if (/^[A-ZØΦ]{1,3}$/.test(token) && next && /^\d{1,2}$/.test(next)) codes.push(dimensionKey(token + next))
    if (/^[A-ZØΦ]{1,3}\d{0,2}$/.test(token) || /^[A-Za-z]{1,2}\d{1,2}$/.test(token)) codes.push(dimensionKey(token))
  })
  return Array.from(new Set(codes.filter(Boolean)))
}

/** The words of a recorded name that are words, not codes (three letters or more), each as a key: "Slot J" → SLOT. */
const dimensionWords = (name: string) => Array.from(new Set(name.split(/[^\p{L}\p{N}<>]+/u).map(dimensionKey).filter((w) => w.length >= 3)))

/** A key met again gets its number: H, then H#2. */
const nth = (key: string, met: Map<string, number>): string => {
  const n = (met.get(key) ?? 0) + 1
  met.set(key, n)
  return n === 1 ? key : `${key}#${n}`
}

/**
 * The form's rows filled from the samples. Each of the form's rows takes the
 * dimension recorded under its name (or one of its other names); then a
 * dimension recorded under a longer name ("Width A", "D1(Left)") takes the
 * row its code names, and lastly one whose word names a row ("Slot J" →
 * SLOT). A recorded dimension that names no row of the form follows as a row
 * of its own. A row named in `ok.rows` is OK for every sample; when something
 * stands against that, only what was measured is shown. A name read twice in
 * one sample is two rows: neither reading takes the other's place.
 */
export function fillRows(rows: FormRow[], samples: InspectionSheetSample[], ok: { rows: string[]; blocked: boolean } = { rows: [], blocked: false }): FilledRow[] {
  interface Recorded { name: string; tol: string; readings: (Reading | null)[] }
  const recorded = new Map<string, Recorded>()
  samples.forEach((x, i) => {
    const seen = new Map<string, number>()
    for (const d of x.dimensions) {
      const key = nth(dimensionKey(d.name), seen)
      let rec = recorded.get(key)
      if (!rec) {
        rec = { name: d.name, tol: toleranceText(d.tolPlus, d.tolMinus), readings: samples.map(() => null) }
        recorded.set(key, rec)
      }
      if (d.actual !== null) rec.readings[i] = { text: sheetNumber(d.actual), fail: d.status === 'Fail' }
    }
  })
  // Which recorded dimension each of the form's rows holds.
  const held: (string | undefined)[] = rows.map(() => undefined)
  const claimed = new Set<string>()
  const printed = new Map<string, number>()
  // First, a name the form prints: the row's own (a label printed twice takes a sample's first and second reading of it), or its others.
  rows.forEach((row, n) => {
    const own = dimensionKey(row.label)
    const keys = [...(own ? [nth(own, printed)] : []), ...(row.aka ?? []).map(dimensionKey), ...(row.en ? [dimensionKey(row.en)] : []), ...(row.ar ? [dimensionKey(row.ar)] : [])]
    const key = keys.find((k) => k && recorded.has(k) && !claimed.has(k))
    if (key) {
      held[n] = key
      claimed.add(key)
    }
  })
  // Then a longer name, by the code it carries, and lastly by a word of it: the first row still empty that the code or word names.
  const rowKeys = rows.map((row) => [dimensionKey(row.label), ...(row.aka ?? []).map(dimensionKey)].filter(Boolean))
  for (const pick of [dimensionCodes, dimensionWords]) {
    for (const [key, rec] of recorded) {
      if (claimed.has(key)) continue
      for (const code of pick(rec.name)) {
        const n = rows.findIndex((_, i) => held[i] === undefined && rowKeys[i].includes(code))
        if (n < 0) continue
        held[n] = key
        claimed.add(key)
        break
      }
    }
  }
  const first = (readings: (Reading | null)[]) => readings.find((x) => x !== null) ?? null
  const okKeys = new Set(ok.rows.map(dimensionKey))
  const read = rows.map((_, n) => held[n] !== undefined && first(recorded.get(held[n]!)!.readings) !== null)
  const out: FilledRow[] = rows.map((row, n) => {
    const rec = held[n] !== undefined ? recorded.get(held[n]!) : undefined
    const readings = rec?.readings ?? samples.map(() => null)
    const line = { label: row.label, ar: row.ar, en: row.en, tol: rec?.tol || row.tol }
    if (okKeys.has(dimensionKey(row.label)) || (row.en !== undefined && okKeys.has(dimensionKey(row.en)))) {
      const blank: Reading = { text: '', fail: false, hole: true }
      const measured = first(readings)?.text ?? null
      const fine: Reading = { text: 'OK', fail: false }
      return ok.blocked
        ? { ...line, ok: true, measured, missing: false, read: first(readings) ?? blank, readings: readings.map((x) => x ?? blank) }
        : { ...line, ok: true, measured, missing: false, read: fine, readings: readings.map(() => fine) }
    }
    const missing = samples.length > 0 && !read[n] && !(row.oneOf && rows.some((other, i) => other.oneOf === row.oneOf && read[i]))
    return { ...line, ok: false, measured: null, missing, read: first(readings), readings }
  })
  for (const [key, rec] of recorded) if (!claimed.has(key)) out.push({ label: rec.name, en: rec.name, tol: rec.tol, ok: false, measured: null, missing: false, read: first(rec.readings), readings: rec.readings })
  return out
}

/** The rows of a form for a record, the registry's always-OK fields with them. */
export const formRows = (t: FormTemplate, record: FormRecord | null): FilledRow[] =>
  fillRows(t.rows, record?.samples ?? [], { rows: record ? (formRule(t.id)?.okRows ?? []) : [], blocked: record !== null && okBlockers(record).length > 0 })

/** The hours the forms print. */
const FIRST_HOUR = 8

/** The time columns of one page: which sample stands in each, and what heads them. */
export interface TimePage {
  columns: (number | null)[]
  /** The page has the paper's hours; otherwise each column is headed by its sample's own time. */
  hours: boolean
}

/**
 * The samples in the form's columns. Each goes under the hour it was recorded
 * in, 08:00 to 15:59; the second of an hour, and one recorded outside those
 * hours, follow on pages headed by the real times.
 */
export function timePages(samples: Pick<InspectionSheetSample, 'recordedAt'>[], timeZone: string): TimePage[] {
  const main: (number | null)[] = Array.from({ length: SAMPLES_PER_PAGE }, () => null)
  const rest: number[] = []
  samples.forEach((x, i) => {
    const at = sampleHour(x.recordedAt, timeZone) - FIRST_HOUR
    if (at >= 0 && at < SAMPLES_PER_PAGE && main[at] === null) main[at] = i
    else rest.push(i)
  })
  const pages: TimePage[] = samples.length === 0 || main.some((i) => i !== null) ? [{ columns: main, hours: true }] : []
  for (let n = 0; n < rest.length; n += SAMPLES_PER_PAGE) pages.push({ columns: Array.from({ length: SAMPLES_PER_PAGE }, (_, i) => rest[n + i] ?? null), hours: false })
  return pages
}

/** The hour of a moment on the factory's clock, 0 to 23. */
export const sampleHour = (iso: string, timeZone: string): number => Number(zoneParts(iso, timeZone, { hour: '2-digit', hourCycle: 'h23' })('hour'))
/** Whether the forms have a column for the hour. */
export const hasColumn = (iso: string, timeZone: string): boolean => {
  const at = sampleHour(iso, timeZone) - FIRST_HOUR
  return at >= 0 && at < SAMPLES_PER_PAGE
}

/** A day as the forms write it: 2026-11-10 is 10/11/2026. */
export const paperDay = (day: string): string => day.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1')

/** A cell for a reading: red out of tolerance, marked on the screen when it is still to fill. */
const readingStyle = (x: Reading | null, missing: boolean): CellStyle => (x?.fail ? { size: 8, bold: true, color: RED, fill: FAIL_FILL } : { ...VALUE, hole: missing || x?.hole })

interface Particulars {
  date: string
  order: string
  pivot: string
  drawing: string
  product: string
  thickness: string
  inspector: string
}

export function particulars(record: FormRecord): Particulars {
  const thickness = record.thicknessMm !== null ? [sheetNumber(record.thicknessMm)] : distinct(record.samples.flatMap((x) => x.coils.map((c) => sheetNumber(c.thickness))))
  return {
    date: paperDay(record.day),
    order: record.orderNumber,
    pivot: record.pivot,
    drawing: distinct(record.samples.map((x) => x.drawing)).join(', ') || record.drawing,
    product: record.itemCode && !record.item.includes(record.itemCode) ? `${record.item} (${record.itemCode})` : record.item,
    thickness: thickness.length ? `${thickness.join(' / ')} mm` : '',
    inspector: distinct([...record.samples.map((x) => x.inspectorName), ...(record.samples.length ? [] : [record.inspectorName])]).join(', '),
  }
}

/** Fits the rows to the page: the rows that hold readings share what the fixed ones leave. */
function fitRows(g: GridBuilder, flexible: number[], min: number, max: number): void {
  const fixed = g.rows.reduce((n, h, i) => (flexible.includes(i) ? n : n + h), 0)
  const each = Math.min(max, Math.max(min, (PAGE_H_MM - fixed) / Math.max(1, flexible.length)))
  for (const i of flexible) g.rows[i] = each
}

function foot(g: GridBuilder, t: { code: string; issue: string; issueDate: string }, spans: [number, number][], issueLabel = `ISSUE NO.: ${t.issue}`): void {
  const last = g.cols.length - 1
  const note = g.row(4.5)
  g.put(note, 0, last, '* For Dimensions check last updated approved drawings', { bold: true, size: 7, align: 'left' })
  const f = g.row(5)
  const texts = ['Form code', t.code, issueLabel, 'Issue Date', t.issueDate]
  spans.forEach(([a, b], i) => g.put(f, a, b, texts[i], LABEL))
}

/** After the rows are fitted: the drawing gives way when the page is over-full, and takes what is spare, up to its own shape. */
function settleStrip(g: GridBuilder, strip: number, image: { w: number; h: number } | undefined, min: number): void {
  if (strip < 0 || !image) return
  const spare = PAGE_H_MM - g.rows.reduce((x, y) => x + y, 0)
  g.rows[strip] = spare < 0 ? Math.max(min, g.rows[strip] + spare) : Math.min(g.rows[strip] + spare, stripHeight(image, PAGE_W_MM, min, 60))
}

/** How tall a drawing across `widthMm` wants to be, within what the page can spare. */
const stripHeight = (image: { w: number; h: number }, widthMm: number, min: number, max: number) => Math.min(max, Math.max(min, (widthMm * image.h) / image.w))

function checkPage(t: FormTemplate, name: string, s: FormRecord | null, timeZone: string, rows: FilledRow[], page: TimePage): GPage {
  const side = t.panel !== 'below'
  const cols = side ? [9, 8, 11, 8, 8, 8, 8, 8, 8, 8, 8, 11, 11] : [9, 8, 11, 10.75, 10.75, 10.75, 10.75, 10.75, 10.75, 10.75, 10.75]
  const g = new GridBuilder(name, cols)
  const last = cols.length - 1
  const T0 = 3
  const T1 = 10
  const samples = s?.samples ?? []
  const shown = page.columns.map((i) => (i === null ? null : samples[i]))
  const rule = formRule(t.id)
  const blocked = s !== null && okBlockers(s).length > 0
  const p = s ? particulars(s) : null
  const q = s ? sheetQuantities(s.quantity, samples) : null
  const noTotal = s !== null && s.quantity === null
  const firstOff = samples.length ? sheetTime(samples[0].recordedAt, timeZone) : ''

  // The letterhead: the company and department, the form's title, the logo.
  const h0 = g.row(6.5)
  const h1 = g.row(6.5)
  const logoFrom = side ? 11 : 9
  g.put(h0, 0, 2, 'LinkMisr International', { bold: true, size: 11 })
  g.put(h1, 0, 2, 'Quality Department', { bold: true, size: 11 })
  g.put(h0, 3, logoFrom - 1, t.title.join('\n'), { bold: true, size: 12 }, 2)
  g.put(h0, logoFrom, last, '', {}, 2)
  g.image(FORM_LOGO, h0, logoFrom, last, 2)

  // The sheet's particulars.
  const fields: [string, string, number, number][] = side
    ? [['Date', p?.date ?? '', 0, 1], ['CUS NO', p?.order ?? '', 2, 2], ['Drawing No.', p?.drawing ?? '', 3, 4], ['Product Description', p?.product ?? '', 5, 8], ['Material Thickness', p?.thickness ?? '', 9, 10], ['Quality inspector', p?.inspector ?? '', 11, 12]]
    : [['Date', p?.date ?? '', 0, 1], ['CUS NO', p?.order ?? '', 2, 2], ['Drawing No.', p?.drawing ?? '', 3, 4], ['Product Description', p?.product ?? '', 5, 7], ['Material Thickness', p?.thickness ?? '', 8, 8], ['Quality inspector', p?.inspector ?? '', 9, 10]]
  const fl = g.row(5)
  const fv = g.row(6)
  for (const [label, value, a, b] of fields) {
    g.put(fl, a, b, label, LABEL)
    g.put(fv, a, b, value, { ...VALUE, hole: s !== null && value === '' })
  }

  // The table's head: the dimension, its tolerance and nominal, and the time of each sample.
  const th0 = g.row(4.5)
  const th1 = g.row(4.5)
  const mesh = t.visual !== undefined
  g.put(th0, 0, 0, 'Dimension*', LABEL, 2)
  // The mesh shelf's form has the nominal before the tolerance; the others after it.
  const tolCol = mesh ? 2 : 1
  const readCol = mesh ? 1 : 2
  g.put(th0, tolCol, tolCol, 'Tolerance\n(mm)', LABEL, 2)
  g.put(th0, readCol, readCol, mesh ? 'Actual\ndimension' : 'Read (mm)', LABEL, 2)
  g.put(th0, T0, T1, 'Time', LABEL)
  for (let i = 0; i < SAMPLES_PER_PAGE; i++) {
    const x = shown[i]
    g.put(th1, T0 + i, T0 + i, page.hours ? PAPER_TIMES[i] : x ? sheetTime(x.recordedAt, timeZone) : '', { bold: true, size: 7.5 })
  }

  const flexible: number[] = []
  const padded = side ? Math.max(rows.length, 9) : rows.length
  for (let n = 0; n < padded; n++) {
    const row = rows[n]
    const ri = g.row(6)
    flexible.push(ri)
    g.put(ri, 0, 0, row?.label ?? '', LABEL)
    g.put(ri, tolCol, tolCol, row?.tol ?? '', LABEL)
    g.put(ri, readCol, readCol, row?.read?.text ?? '', readingStyle(row?.read ?? null, row?.missing ?? false))
    page.columns.forEach((at, i) => {
      const reading = at === null ? null : (row?.readings[at] ?? null)
      g.put(ri, T0 + i, T0 + i, reading?.text ?? '', readingStyle(reading, at !== null && (row?.missing ?? false)))
    })
  }
  const decision = g.row(6)
  g.put(decision, 0, 2, 'Decision', LABEL)
  for (let i = 0; i < SAMPLES_PER_PAGE; i++) {
    const x = shown[i]
    const text = !x ? '' : rule?.okDecision ? (blocked ? '' : 'OK') : sampleDecision(x)
    g.put(decision, T0 + i, T0 + i, text, { size: 7, bold: true, color: ['Accepted', 'OK', ''].includes(text) ? undefined : RED, hole: x !== null && text === '' })
  }

  // The form's visual check: its listed defects, and any other recorded, with their quantities.
  const listed = new Set<string>()
  if (t.visual) {
    const band = g.row(4.5)
    g.put(band, 0, T1, 'Visual check', LABEL)
    const head = g.row(4.5)
    g.put(head, 0, 2, 'Defect', LABEL)
    g.put(head, 3, 4, 'Qty', LABEL)
    g.put(head, 5, T1, '', VALUE)
    const qty = new Map<string, number>()
    for (const x of samples) for (const d of x.defects) qty.set(dimensionKey(d.defectName), (qty.get(dimensionKey(d.defectName)) ?? 0) + d.qty)
    for (const name of [...t.visual, '']) {
      const ri = g.row(5.5)
      const key = dimensionKey(name)
      if (name && qty.has(key)) listed.add(key)
      g.put(ri, 0, 2, name, LABEL)
      g.put(ri, 3, 4, name && qty.has(key) ? sheetNumber(qty.get(key)) : '', VALUE)
      g.put(ri, 5, T1, '', VALUE)
    }
  }
  const remarks = s ? defectRemarks(samples, (d) => listed.has(dimensionKey(d.defectName))) : ''
  const coils = s ? coilsText(samples) : ''
  const left: CellStyle = { size: 8, align: 'left', valign: 'top' }

  if (side) {
    // Beside the table: the quantities, the remarks, the section's drawing.
    const coilRow = g.row(9)
    g.put(coilRow, 0, T1, `Coils NO.  ${coils}`, { bold: true, size: 8.5, align: 'left', valign: 'top', hole: samples.length > 0 && coils === '' })
    const pairs: [string, string, string, string][] = [['Total Quantity', q?.total ?? '', 'Sample', q?.sample ?? ''], ['Accepted', q?.accepted ?? '', 'Rejected', q?.rejected ?? ''], ['Hold', q?.hold ?? '', 'First OFF', firstOff]]
    pairs.forEach(([a, av, b, bv], i) => {
      g.put(th0 + i * 2, 11, 11, a, LABEL)
      g.put(th0 + i * 2, 12, 12, b, LABEL)
      g.put(th0 + i * 2 + 1, 11, 11, av, a === 'Total Quantity' ? { ...VALUE, hole: noTotal } : VALUE)
      g.put(th0 + i * 2 + 1, 12, 12, bv, VALUE)
    })
    const remarksFrom = th0 + 6
    const remarksRows = t.side ? 2 : coilRow - remarksFrom + 1
    g.put(remarksFrom, 11, 12, `Remarks : ${remarks}`, { ...left, bold: remarks === '' }, remarksRows)
    if (t.side) {
      const from2 = remarksFrom + remarksRows
      g.put(from2, 11, 12, '', {}, coilRow - from2 + 1)
      g.image(t.side, from2, 11, 12, coilRow - from2 + 1)
    }
  } else {
    // Under the table: the quantities at the left, the first-off, the coils and the remarks at the right.
    const labels: [string, string][] = [['Total Quantity', q?.total ?? ''], ['Accepted', q?.accepted ?? ''], ['Rejected', q?.rejected ?? ''], ['Hold', q?.hold ?? ''], ['Sample', q?.sample ?? '']]
    const block = labels.map(() => g.row(6.5))
    labels.forEach(([label, value], i) => {
      g.put(block[i], 0, 1, label, LABEL)
      g.put(block[i], 2, 3, value, label === 'Total Quantity' ? { ...VALUE, hole: noTotal } : VALUE)
    })
    g.put(block[0], 4, 5, 'First OFF', LABEL)
    g.put(block[0], 6, last, firstOff, VALUE)
    g.put(block[1], 4, last, `Coil Number.  ${coils}`, { ...left, bold: true, hole: samples.length > 0 && coils === '' }, 2)
    g.put(block[3], 4, last, `Remarks : ${remarks}`, { ...left, bold: remarks === '' }, 2)
  }

  let strip = -1
  if (t.strip) {
    strip = g.row(stripHeight(t.strip, PAGE_W_MM, 14, 34))
    g.put(strip, 0, last, '')
    g.image(t.strip, strip, 0, last)
  }
  foot(g, t, side ? [[0, 2], [3, 5], [6, 7], [8, 10], [11, 12]] : [[0, 2], [3, 5], [6, 7], [8, 9], [10, 10]])
  fitRows(g, flexible, 3.6, 11)
  settleStrip(g, strip, t.strip, 14)
  return g.page()
}

/** The length check, the form's second page, as the paper has it: filled by hand. */
function lengthCheckPage(t: FormTemplate, name: string): GPage {
  const check = t.lengthCheck!
  const cols = [10, ...Array.from({ length: check.pieces }, () => 7.5)]
  const g = new GridBuilder(name, cols)
  const last = cols.length - 1
  const h0 = g.row(6.5)
  const h1 = g.row(6.5)
  g.put(h0, 0, 2, 'LinkMisr International', { bold: true, size: 11 })
  g.put(h1, 0, 2, 'Quality Department', { bold: true, size: 11 })
  g.put(h0, 3, last - 2, t.title.join('\n'), { bold: true, size: 12 }, 2)
  g.put(h0, last - 1, last, '', {}, 2)
  g.image(FORM_LOGO, h0, last - 1, last, 2)
  const band = g.row(8)
  g.put(band, 0, last, 'Length Dimension Check', { bold: true, size: 13 })
  const head = g.row(8)
  g.put(head, 0, 0, '')
  for (let i = 1; i <= check.pieces; i++) g.put(head, i, i, `U${i}`, { bold: true, size: 11 })
  const flexible: number[] = []
  for (const label of [...check.lengths, '', 'Total Length']) {
    const ri = g.row(12)
    flexible.push(ri)
    g.put(ri, 0, 0, label, { bold: true, size: 10 })
    for (let i = 1; i <= check.pieces; i++) g.put(ri, i, i, '')
  }
  const third = Math.floor(last / 3)
  foot(g, t, [[0, 2], [3, 2 + third], [3 + third, 2 + 2 * third - 2], [1 + 2 * third, last - 2], [last - 1, last]])
  fitRows(g, flexible, 6, 20)
  return g.page()
}

function weldingPage(t: FormTemplate, name: string, s: FormRecord | null, timeZone: string, rows: FilledRow[], page: TimePage): GPage {
  const cols = [9, 9, 9, 9, 9, 9, 9, 9, 8, 9, 6, 11, 7]
  const g = new GridBuilder(name, cols)
  const last = cols.length - 1
  const samples = s?.samples ?? []
  const shown = page.columns.map((i) => (i === null ? null : samples[i]))
  const p = s ? particulars(s) : null
  const q = s ? sheetQuantities(s.quantity, samples) : null
  // The form runs right to left: the first sample of the page sits in the rightmost time column.
  const col = (i: number) => SAMPLES_PER_PAGE - 1 - i

  const h0 = g.row(6)
  const h1 = g.row(6)
  g.put(h0, 0, 2, 'LinkMisr International', { bold: true, size: 9, align: 'left' })
  g.put(h1, 0, 2, 'Quality Department', { bold: true, size: 9, align: 'left' })
  g.put(h0, 3, 9, t.title[0], { bold: true, size: 10 })
  g.put(h1, 3, 9, t.title[1], { bold: true, size: 10, color: RED })
  g.put(h0, 10, last, '', {}, 2)
  g.image(FORM_LOGO, h0, 10, last, 2)

  const fields: [string, string, number, number][] = [['Date', p?.date ?? '', 0, 1], ['CUS NO', p?.order ?? '', 2, 2], ['Pivot', p?.pivot ?? '', 3, 3], ['Drawing No.', p?.drawing ?? '', 4, 5], ['Product Description', p?.product ?? '', 6, 9], ['Quality inspector', p?.inspector ?? '', 10, 12]]
  const fl = g.row(4.5)
  const fv = g.row(6)
  for (const [label, value, a, b] of fields) {
    g.put(fl, a, b, label, LABEL)
    g.put(fv, a, b, value, { ...VALUE, hole: s !== null && value === '' })
  }
  let strip = -1
  if (t.strip) {
    strip = g.row(stripHeight(t.strip, PAGE_W_MM, 20, 40))
    g.put(strip, 0, last, '')
    g.image(t.strip, strip, 0, last)
  }

  const th = g.row(6)
  for (let i = 0; i < SAMPLES_PER_PAGE; i++) {
    const x = shown[i]
    g.put(th, col(i), col(i), page.hours ? PAPER_TIMES_24[i] : x ? sheetTime(x.recordedAt, timeZone, false) : '', { size: 8, color: '#1F4E9B' })
  }
  g.put(th, 8, 8, 'Read (mm)', { size: 7, bold: true, color: '#1F4E9B', fill: '#FCE4D6' })
  g.put(th, 9, 9, 'Tolerance (mm)', { size: 7, color: '#1F4E9B' })
  g.put(th, 10, last, 'Dimensions*', { size: 7, color: '#1F4E9B' })

  const flexible: number[] = []
  const crowded = rows.length > 12
  for (const row of rows) {
    const ri = g.row(7)
    flexible.push(ri)
    page.columns.forEach((at, i) => {
      const reading = at === null ? null : (row.readings[at] ?? null)
      g.put(ri, col(i), col(i), reading?.text ?? '', readingStyle(reading, at !== null && row.missing))
    })
    g.put(ri, 8, 8, row.read?.text ?? '', readingStyle(row.read, row.missing))
    g.put(ri, 9, 9, row.tol, LABEL)
    const named = row.ar !== undefined
    g.put(ri, 10, named ? 10 : last, named ? row.label : (row.en ?? row.label), LABEL)
    // Two lines as the paper has them; on one line once the rows are too many for two.
    if (named) g.put(ri, 11, last, crowded ? `${row.ar} · ${row.en ?? ''}` : `${row.ar}\n${row.en ?? ''}`, { bold: true, size: crowded ? 5.5 : 6.5 })
  }

  // Under the table: the quantities, the remarks, and the defect codes with their quantities.
  const codeOf = (d: InspectionSheetDefect) => {
    const m = /^\s*WD\s*0?(\d{1,2})\b/i.exec(d.defectName)
    if (m) return WELD_DEFECTS.find((w) => w.code === `WD${m[1]}`)?.code
    return WELD_DEFECTS.find((w) => dimensionKey(w.ar) === dimensionKey(d.defectName))?.code
  }
  const byCode = new Map<string, number>()
  for (const x of samples) for (const d of x.defects) { const code = codeOf(d); if (code) byCode.set(code, (byCode.get(code) ?? 0) + d.qty) }
  const remarks = s ? defectRemarks(samples, (d) => codeOf(d) !== undefined) : ''
  const labels: [string, string][] = [['First Off', samples.length ? sheetTime(samples[0].recordedAt, timeZone, false) : ''], ['Total Quantity', q?.total ?? ''], ['Sample', q?.sample ?? ''], ['Accepted', q?.accepted ?? ''], ['Rejected', q?.rejected ?? ''], ['Hold', q?.hold ?? ''], ['Repair', q?.repair ?? '']]
  const block = labels.map(() => g.row(5.5))
  labels.forEach(([label, value], i) => {
    g.put(block[i], 0, 1, label, LABEL)
    g.put(block[i], 2, 2, value, label === 'Total Quantity' ? { ...VALUE, hole: s !== null && value === '' } : VALUE)
  })
  g.put(block[0], 3, 4, `Remarks : ${remarks}`, { size: 8, align: 'left', valign: 'top', bold: remarks === '' }, labels.length)
  g.put(block[0], 5, 5, 'QTY', LABEL, 2)
  g.put(block[0], 6, 8, 'Defects Code', LABEL, 2)
  g.put(block[0], 9, 9, 'QTY', LABEL, 2)
  g.put(block[0], 10, last, 'Defects Code', LABEL, 2)
  for (let i = 0; i < 5; i++) {
    const a = WELD_DEFECTS[i]
    const b = WELD_DEFECTS[i + 5]
    g.put(block[i + 2], 5, 5, sheetNumber(byCode.get(a.code)), VALUE)
    g.put(block[i + 2], 6, 7, a.ar, LABEL)
    g.put(block[i + 2], 8, 8, a.code, LABEL)
    g.put(block[i + 2], 9, 9, sheetNumber(byCode.get(b.code)), VALUE)
    g.put(block[i + 2], 10, 11, b.ar, LABEL)
    g.put(block[i + 2], last, last, b.code, LABEL)
  }
  foot(g, t, [[0, 2], [3, 5], [6, 7], [8, 10], [11, 12]])
  fitRows(g, flexible, 4, 9)
  settleStrip(g, strip, t.strip, 16)
  return g.page()
}

export interface FormSheetOptions {
  /** The factory's time zone: the sheet's times are the factory's. */
  timeZone: string
  /** Add the form's second page, the length check, where it has one. */
  lengthCheck?: boolean
}

/** A record on a form: a page of the form's hours and as many more as its samples need (one, blank, without a record), then the length check when asked for. */
export function buildFormSheet(t: FormTemplate, record: FormRecord | null, o: FormSheetOptions): GPage[] {
  const rows = formRows(t, record)
  const code = t.code.replace(/\s+/g, '')
  const times = timePages(record?.samples ?? [], o.timeZone)
  const pages = times.map((page, n) => (t.kind === 'welding' ? weldingPage : checkPage)(t, times.length > 1 ? `${code} (${n + 1})` : code, record, o.timeZone, rows, page))
  if (o.lengthCheck && t.lengthCheck) pages.push(lengthCheckPage(t, 'Length check'))
  return pages
}

/** The Inspection Sheet (F-Q-02-04): a row for each of these items, sixteen to a page. They are of one day, one CUS number and one factory. */
export function buildDailySheet(records: FormRecord[] | null): GPage[] {
  const cols = [6, 7, 10, 30, 13, 7, 7, 7, 6, 6, 6, 16, 17]
  const count = Math.max(1, Math.ceil((records?.length ?? 0) / DAILY_ROWS_PER_PAGE))
  const controllers = distinct((records ?? []).flatMap((r) => r.samples.map((x) => x.inspectorName)))
  const pages: GPage[] = []
  for (let n = 0; n < count; n++) {
    const g = new GridBuilder(count > 1 ? `Inspection Sheet (${n + 1})` : 'Inspection Sheet', cols)
    const h0 = g.row(9)
    const h1 = g.row(5.5)
    g.put(h0, 0, 2, '', {}, 2)
    g.image(FORM_LOGO, h0, 0, 2, 2)
    g.put(h0, 3, 6, 'Inspection Sheet', { size: 15 })
    g.put(h0, 7, 12, 'Link Misr International\nQuality Department', { bold: true, size: 8 })
    g.put(h1, 3, 4, `Date: ${records?.length ? paperDay(records[0].day) : ''}`, { bold: true, size: 8, align: 'left' })
    g.put(h1, 5, 6, `Factory: ${records?.[0]?.factory ?? ''}`, { bold: true, size: 8, align: 'left' })
    g.put(h1, 7, 10, 'Quality Controller', LABEL)
    g.put(h1, 11, 12, controllers.join(', '), { size: controllers.length > 2 ? 5.5 : 8 })
    const head = g.row(5.5)
    const titles = ['M/C ID', 'Pivot', 'Cus', 'Item Description *', 'Drawing No.', '1st Off', 'Qty', 'Sample', 'Acc.', 'Rej.', 'Hold', 'Coil NO.', 'Remarks']
    titles.forEach((title, c) => g.put(head, c, c, title, { bold: true, size: 7.5, fill: HEAD_FILL }))
    const flexible: number[] = []
    for (let i = 0; i < DAILY_ROWS_PER_PAGE; i++) {
      const s = records?.[n * DAILY_ROWS_PER_PAGE + i]
      const ri = g.row(9)
      flexible.push(ri)
      const q = s ? sheetQuantities(s.quantity, s.samples) : null
      // The first-off is always OK, unless the item was rejected, held or failed. The coil's column stays empty by the form's rule.
      const firstOff = s && okBlockers(s).length === 0 ? 'OK' : ''
      const values = s ? [s.workCenterCode, s.pivot, s.orderNumber, s.item, particulars(s).drawing, firstOff, q!.total, q!.sample, q!.accepted, q!.rejected, q!.hold, '', defectRemarks(s.samples)] : titles.map(() => '')
      // The coil's and the remarks' columns are not missing when they are empty.
      values.forEach((v, c) => g.put(ri, c, c, v, { size: c === 3 || c >= 11 ? 7 : 7.5, hole: s !== undefined && v === '' && c < 11 }))
    }
    foot(g, DAILY_FORM, [[0, 2], [3, 3], [4, 7], [8, 10], [11, 12]], `Issue No.: ${DAILY_FORM.issue}`)
    fitRows(g, flexible, 6, 12)
    pages.push(g.page())
  }
  return pages
}

import { NON_STANDARD, type CustomSheet } from '@qc/shared/inspectionSheets'

/** Runtime filters belong to the opened session, never to the saved design. */
export function buildCustomSheet(sheet: CustomSheet, session: InspectionSheetSession | null, timeZone: string, day = '', coil = ''): GPage[] {
  const samples = (session?.samples ?? []).filter(s =>
    (!day || sheetDate(s.recordedAt, timeZone) === day) && (!coil || s.coils.some(c => c.coilNumber === coil)))
  const columns = sheet.definition.columns
  const last = columns.length - 1
  const count = Math.max(1, Math.ceil(samples.length / 12))
  return Array.from({ length: count }, (_, index) => {
    const g = new GridBuilder('Sheet ' + (index + 1), columns.map(() => 260 / columns.length))
    g.put(g.row(10), 0, last, NON_STANDARD, { bold: true, fill: '#FEF3C7', size: 11 })
    g.put(g.row(12), 0, last, sheet.label, { bold: true, size: 14 })
    g.put(g.row(9), 0, last, [session?.orderNumber, day || 'All days', coil || 'All coils', `${index + 1} / ${count}`].filter(Boolean).join(' · '))
    const header = g.row(12)
    columns.forEach((c,i) => g.put(header, i, i, c.label, { bold: true, fill: '#E2E8F0', size: 9 }))
    for (let i = 0; i < 12; i++) {
      const row = g.row(12)
      const sample = samples[index * 12 + i]
      const values = sample && session ? {
        day: sheetDate(sample.recordedAt, timeZone), time: sheetTime(sample.recordedAt, timeZone),
        order: session.orderNumber, item: session.item, machine: session.workCenterCode,
        inspector: sample.inspectorName, coil: coil || coilsText([sample]), quantity: sample.sampleQty,
        decision: sampleDecision(sample), defects: defectRemarks([sample]), drawing: sample.drawing || session.drawing,
      } : null
      columns.forEach((c,j) => g.put(row, j, j, values?.[c.field] ?? '', { size: 8 }))
    }
    return g.page()
  })
}
