// ============================================================================
// §7.7.2 — the order sheet's change history: what an import or an Access sync
// changed of each order line, field by field, compared by value. Pure: the
// API reads the stored lines and the incoming rows and asks this module what
// differs; the page Order changes (Administration) shows the result.
//
// Compared by value, not by spelling: a number is a number ("1,350",
// 1350 and "1350.000" are equal; exactly, never rounded), a day is a
// calendar day, a moment is an instant, and text ignores whitespace alone
// (spaces at either end, runs of spaces, non-breaking and zero-width
// spaces). An empty text and no value are
// the same. Case is NOT ignored: "XYZ" → "xyz" is a change.
// ============================================================================

import { ORDER_IMPORT_FIELDS, parseDay, type OrderImportField } from './orderImport'

/**
 * What happened to a line:
 *   • added   — a line the sheet did not have (or one back after it was removed or missing);
 *   • changed — one field of a line the sheet had, old → new;
 *   • removed — the line left the sheet (retired by the Access sync, or not brought back after "Remove all");
 *   • missing — a full file upload did not carry it; the line itself is kept.
 */
export type OrderChangeType = 'added' | 'changed' | 'removed' | 'missing'
export const ORDER_CHANGE_TYPES: readonly OrderChangeType[] = ['added', 'changed', 'removed', 'missing']

export interface OrderHistoryField {
  key: string
  label: string
  kind: OrderImportField['kind']
}

/**
 * Every field the history follows: each column of the order sheet but the Order ID (the key itself), and the two
 * values the sheet implies or the import may carry without a column of their own.
 */
export const ORDER_HISTORY_FIELDS: readonly OrderHistoryField[] = [
  ...ORDER_IMPORT_FIELDS.filter((f) => f.key !== 'lineKey').map((f) => ({ key: f.key, label: f.label, kind: f.kind })),
  { key: 'expectedGrade', label: 'Expected grade', kind: 'text' },
  { key: 'issue', label: 'Issue', kind: 'text' },
]

/** The quantities of the order sheet (required, finished, stock, hold…): they move with every upload, so the list can leave them out. */
export const ORDER_QUANTITY_FIELDS: readonly string[] = ORDER_HISTORY_FIELDS.filter((f) => f.kind === 'number' && f.key.endsWith('Qty')).map((f) => f.key)

const FIELD_BY_KEY = new Map(ORDER_HISTORY_FIELDS.map((f) => [f.key, f]))

/** A field's name for people: its label, or the key itself for one the list does not know. */
export const orderFieldLabel = (key: string | null | undefined): string => (key ? FIELD_BY_KEY.get(key)?.label ?? key : '')

/** A value as it comes from the database or from an import row. `undefined` means "not carried": the stored value stays. */
export type OrderFieldValue = string | number | Date | null | undefined

/** Whitespace of every kind, the invisible ones Excel and Access leave behind included. */
const SPACES = /[\s\u00a0\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]+/g

/** Text with its whitespace made plain: trimmed, runs of spaces as one. Null when nothing is left. */
export function normaliseText(v: string): string | null {
  const t = v.replace(SPACES, ' ').trim()
  return t === '' ? null : t
}

/**
 * A decimal as written once, exactly: "1,350", "1350.000", "+1.35e3" all read "1350", and "1000000000.001" stays
 * itself (no rounding — only the zeros that say nothing go). Null when the text is not a plain decimal.
 */
export function canonicalDecimal(text: string): string | null {
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d{1,4}))?$/.exec(text.replace(/,/g, ''))
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) return null
  const exponent = m[4] ? Number(m[4]) : 0
  if (Math.abs(exponent) > 400) return null
  let digits = m[2] + (m[3] ?? '')
  // Where the point falls in `digits`, the exponent applied.
  let point = m[2].length + exponent
  if (point < 0) {
    digits = '0'.repeat(-point) + digits
    point = 0
  }
  if (point > digits.length) digits += '0'.repeat(point - digits.length)
  const whole = digits.slice(0, point).replace(/^0+/, '') || '0'
  const fraction = digits.slice(point).replace(/0+$/, '')
  const out = fraction ? `${whole}.${fraction}` : whole
  return out === '0' ? '0' : `${m[1] === '-' ? '-' : ''}${out}`
}

/**
 * A JavaScript number as a decimal: to 15 significant digits, all a double carries reliably (so 0.1 + 0.2 reads 0.3,
 * and every numeric(14,3) quantity is exact). The database's own numbers are read as text and never pass here.
 */
function canonicalNumber(n: number): string {
  return canonicalDecimal(n.toPrecision(15)) ?? String(n)
}

/**
 * The value of a field in the one form two values are compared in (and the history keeps): null for no value, else
 * text. A value that does not read as its kind (a number column holding "n/a") is compared as text.
 */
export function canonicalOrderValue(kind: OrderImportField['kind'], v: OrderFieldValue): string | null {
  if (v === null || v === undefined) return null
  if (kind === 'number') {
    if (typeof v === 'number') return Number.isFinite(v) ? canonicalNumber(v) : null
    const text = v instanceof Date ? v.toISOString() : normaliseText(v)
    if (text === null) return null
    return canonicalDecimal(text) ?? text
  }
  if (kind === 'day') {
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10)
    const text = normaliseText(String(v))
    if (text === null) return null
    return parseDay(text) ?? text
  }
  if (kind === 'date') {
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString()
    const text = normaliseText(String(v))
    if (text === null) return null
    const t = new Date(text)
    return Number.isNaN(t.getTime()) ? text : t.toISOString()
  }
  return normaliseText(typeof v === 'string' ? v : v instanceof Date ? v.toISOString() : String(v))
}

/** Whether two values of a field are the same by value. */
export function sameOrderValue(kind: OrderImportField['kind'], a: OrderFieldValue, b: OrderFieldValue): boolean {
  return canonicalOrderValue(kind, a) === canonicalOrderValue(kind, b)
}

export interface OrderFieldChange {
  field: string
  oldValue: string | null
  newValue: string | null
}

/** A line's values by field key (ORDER_HISTORY_FIELDS); the line key is not among them. */
export type OrderLineValues = Readonly<Record<string, OrderFieldValue>>

/**
 * What one incoming row changes of its stored line, field by field, by value. A field the row does not carry
 * (`undefined`) keeps its stored value and is no change; a field it carries as null clears the stored one (an ERP
 * detail the ERP no longer has). An empty list: the row changes nothing.
 */
export function diffOrderLine(stored: OrderLineValues, incoming: OrderLineValues): OrderFieldChange[] {
  const out: OrderFieldChange[] = []
  for (const f of ORDER_HISTORY_FIELDS) {
    const next = incoming[f.key]
    if (next === undefined) continue
    const oldValue = canonicalOrderValue(f.kind, stored[f.key])
    const newValue = canonicalOrderValue(f.kind, next)
    if (oldValue !== newValue) out.push({ field: f.key, oldValue, newValue })
  }
  return out
}

/** The values a new line arrives with, each in its compared form, the empty ones left out. */
export function orderLineSnapshot(values: OrderLineValues): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of ORDER_HISTORY_FIELDS) {
    const v = canonicalOrderValue(f.kind, values[f.key])
    if (v !== null) out[f.key] = v
  }
  return out
}

/** A stored or incoming line as the history compares it. */
export interface OrderLineState {
  lineKey: string
  values: OrderLineValues
}

export type OrderLineDiff =
  | { lineKey: string; type: 'added'; values: Record<string, string> }
  | { lineKey: string; type: 'changed'; changes: OrderFieldChange[] }

/**
 * A batch of incoming rows against the stored lines (matched on the line key without regard to case, as the import
 * matches them; the last row of a key wins, as the import applies it). A key with no stored line is added; a stored
 * line is changed when a field differs by value; an unchanged line gives nothing.
 */
export function diffOrderLines(stored: ReadonlyMap<string, OrderLineValues>, incoming: readonly OrderLineState[]): OrderLineDiff[] {
  const last = new Map<string, OrderLineState>()
  for (const row of incoming) last.set(row.lineKey.trim().toLowerCase(), row)
  const out: OrderLineDiff[] = []
  for (const [key, row] of last) {
    const before = stored.get(key)
    if (!before) {
      out.push({ lineKey: row.lineKey, type: 'added', values: orderLineSnapshot(row.values) })
      continue
    }
    const changes = diffOrderLine(before, row.values)
    if (changes.length > 0) out.push({ lineKey: row.lineKey, type: 'changed', changes })
  }
  return out
}

/** The share of the current lines a file may leave out and still be listed line by line: past it, the file was not the whole sheet. */
export const LEFT_OUT_LIST_MAX_SHARE = 0.5

export interface LeftOutResult<T> {
  /** The lines to record as left out (or removed): not carried, and not already recorded so. */
  list: T[]
  /** Lines not carried that are counted only, because more than the share of the current lines were not carried. */
  notListed: number
  /** Every current line not carried, those already recorded included. */
  leftOut: number
}

/**
 * The current lines a whole sheet did not carry (keys matched without regard to case or surrounding spaces). A line
 * already recorded as left out is not listed again. When more than `maxShare` of the current lines are not carried,
 * the file was plainly part of the sheet: none is listed, they are counted.
 */
export function linesLeftOut<T extends { key: string; alreadyLeftOut?: boolean }>(
  current: readonly T[],
  carriedKeys: Iterable<string>,
  maxShare: number = LEFT_OUT_LIST_MAX_SHARE,
): LeftOutResult<T> {
  const carried = new Set<string>()
  for (const k of carriedKeys) carried.add(k.trim().toLowerCase())
  const notCarried = current.filter((l) => !carried.has(l.key.trim().toLowerCase()))
  if (notCarried.length > 0 && notCarried.length > current.length * maxShare) return { list: [], notListed: notCarried.length, leftOut: notCarried.length }
  return { list: notCarried.filter((l) => !l.alreadyLeftOut), notListed: 0, leftOut: notCarried.length }
}
