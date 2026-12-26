// ============================================================================
// Forms: changing a form before it is printed, issuing it, and the forms
// issued so far. For whoever holds 'issue-forms' (administrators) alone.
// The records a form was filled from are read again as it is issued: one
// that changed since is not issued, and the person looks at it again.
// ============================================================================

import { Router } from 'express'
import { z } from 'zod'
import { FORM_REGISTRY, canShareSheet } from '@qc/shared/forms'
import { cellId, cellText, type GPage } from '@qc/shared/formPages'
import { FORM_RECORDS_MAX_DAYS, type FormRecord } from '@qc/shared/inspectionSheets'
import {
  FORM_ASSIST_FIELDS_MAX,
  FORM_ASSIST_REQUEST_MAX,
  FORM_CELL_TEXT_MAX,
  FORM_EDITS_MAX,
  FORM_EDIT_TEXT_MAX,
  FORM_NAME_MAX,
  ISSUED_FORM_PAGES_MAX,
  ISSUED_FORM_RECORDS_MAX,
  type FormEdit,
  type FormSourceQuery,
  type IssuedForm,
  type IssuedFormsResponse,
  type IssuedFormSummary,
} from '@qc/shared/issuedForms'
import type { AppContext } from '../context'
import { requirePermission, requireUser } from '../auth/middleware'
import { auditCreate } from '../audit/service'
import { withTransaction, type Queryable } from '../db/pool'
import { HttpError, badRequest, notFound } from '../lib/errors'
import { parse } from '../lib/validate'
import { callForPerson } from '../reportStyles/aiDrafts'
import { readFormRecords } from './formRecords'
import { formAssistParams, readFormAssist } from './issuedForms.assist'

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a day, YYYY-MM-DD').refine((d) => !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d), 'a day of the calendar')
// PostgreSQL keeps no null character, in a text or in JSON.
const text = (max: number) => z.string().max(max).refine((s) => !s.includes('\u0000'), 'a character that cannot be kept')
const at = z.number().int().min(0).max(1_000)
const colour = z.string().regex(/^#[0-9A-Fa-f]{6}$/)
const size = z.number().positive().max(100)
const pixels = z.number().positive().max(20_000)

const cellSchema = z.object({
  r: at, c: at, rs: at.optional(), cs: at.optional(),
  v: z.union([text(FORM_CELL_TEXT_MAX), z.number().finite()]).optional(),
  bold: z.boolean().optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
  valign: z.enum(['top', 'middle']).optional(),
  size: size.optional(), full: size.optional(),
  fill: colour.optional(), color: colour.optional(),
  border: z.boolean().optional(), hole: z.boolean().optional(),
  name: text(FORM_NAME_MAX).optional(), of: text(2_000).optional(), lead: text(60).optional(),
  cut: text(FORM_CELL_TEXT_MAX).optional(),
}).strict()
const pageSchema: z.ZodType<GPage> = z.object({
  name: text(100).refine((s) => s.trim() !== '', 'a page has a name'),
  of: text(2_000).optional(),
  portrait: z.boolean().optional(),
  cols: z.array(z.number().positive().max(10_000)).min(1).max(100),
  rows: z.array(z.number().positive().max(10_000)).min(1).max(400),
  cells: z.array(cellSchema).max(4_000),
  // The app's own drawings alone.
  images: z.array(z.object({ src: z.string().regex(/^\/forms\/[a-z0-9-]+\.png$/), w: pixels, h: pixels, r: at, c: at, rs: at, cs: at }).strict()).max(40),
}).strict()

const sourceSchema = z.object({
  from: day, to: day,
  factory: text(120).optional(), workCenterCode: text(60).optional(), orderNumber: text(120).optional(),
  keys: z.array(text(2_000)).min(1).max(ISSUED_FORM_RECORDS_MAX),
}).strict()
  .refine((q) => q.from <= q.to, 'The range ends before it starts.')
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < FORM_RECORDS_MAX_DAYS, `Choose at most ${FORM_RECORDS_MAX_DAYS} days.`)

const cell = z.string().regex(/^\d{1,3}:\d{1,4}:\d{1,4}$/)
const editSchema = z.object({ cell, name: text(FORM_NAME_MAX), from: text(FORM_CELL_TEXT_MAX), to: text(FORM_EDIT_TEXT_MAX), by: z.enum(['hand', 'assistant']) }).strict()

const issueSchema = z.object({
  submissionId: z.string().uuid(),
  codes: z.array(z.string().refine((c) => FORM_REGISTRY.some((f) => f.code === c && !f.pending), 'a form of the application')).min(1).max(5),
  source: sourceSchema,
  records: z.array(z.unknown()).min(1).max(ISSUED_FORM_RECORDS_MAX),
  pages: z.array(pageSchema).min(1).max(ISSUED_FORM_PAGES_MAX),
  edits: z.array(editSchema).max(FORM_EDITS_MAX),
}).strict()

const assistSchema = z.object({
  source: sourceSchema,
  fields: z.array(z.object({ cell, name: text(FORM_NAME_MAX), value: text(FORM_CELL_TEXT_MAX) }).strict()).min(1).max(FORM_ASSIST_FIELDS_MAX),
  request: text(FORM_ASSIST_REQUEST_MAX).refine((s) => s.trim() !== '', 'Say what to change.'),
  before: z.array(z.object({ request: text(FORM_ASSIST_REQUEST_MAX), reply: text(1_000) }).strict()).max(6),
}).strict()

const listSchema = z.object({
  q: text(120).transform((s) => s.trim()).optional(),
  from: day.optional(), to: day.optional(),
  before: z.coerce.number().int().positive().optional(),
})
const PAGE = 50

const SUMMARY = `f.id, f.number::float8 AS number, f.codes, to_char(f.day, 'YYYY-MM-DD') AS day, f.order_number AS "orderNumber", f.items, f.machine, f.factory,
  jsonb_array_length(f.edits) AS "editCount", f.issued_at AS "issuedAt", f.issued_by_name AS "issuedByName"`
const iso = <T extends { issuedAt: string }>(f: T): T => ({ ...f, issuedAt: new Date(f.issuedAt).toISOString() })

const contains = (value: string) => `%${value.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
/** As it reads once sent: what the client was given and what the server holds are compared by it. */
const canonical = (v: unknown): string => {
  const sorted = (x: unknown): unknown => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, y]) => [k, sorted(y)])) : x)
  return JSON.stringify(sorted(JSON.parse(JSON.stringify(v))))
}

/** The changes are those the pages show: each names a cell that holds a value, and the cell says what it was changed to. */
function checkEdits(pages: GPage[], edits: FormEdit[]): void {
  const cells = new Map(pages.flatMap((p, i) => p.cells.map((c) => [cellId(i, c), c] as const)))
  if (new Set(edits.map((e) => e.cell)).size !== edits.length) throw badRequest('A cell is changed twice.')
  for (const e of edits) {
    const c = cells.get(e.cell)
    if (c?.name === undefined) throw badRequest(`${e.name || 'A cell'} is not a value of the form.`)
    if (cellText(c) !== e.to) throw badRequest(`${e.name || 'A cell'} does not read as it was changed.`)
  }
}

export function issuedFormsRoutes(ctx: AppContext): Router {
  const r = Router()
  const db = ctx.db
  // The records are read by whoever opens the Forms page; changing and issuing them is a permission of its own.
  r.use(requirePermission('view-history'), requirePermission('issue-forms'))

  /** The picked records as they are now, in the order they were picked. */
  const readSource = async (source: FormSourceQuery): Promise<FormRecord[]> => {
    const { records } = await readFormRecords(db, { from: source.from, to: source.to, tz: ctx.config.FACTORY_TIMEZONE }, source)
    const byKey = new Map(records.map((x) => [x.key, x]))
    return source.keys.map((k) => byKey.get(k)).filter((x) => x !== undefined)
  }
  const one = async (q: Queryable, where: string, value: string) =>
    (await q.query<IssuedForm & { submittedBy: string }>(`SELECT ${SUMMARY}, f.pages, f.edits, f.records, f.issued_by_id AS "submittedBy" FROM issued_forms f WHERE ${where} = $1`, [value])).rows[0]
  const whole = ({ submittedBy: _s, ...f }: IssuedForm & { submittedBy: string }): IssuedForm => iso(f)

  r.get('/', async (req, res) => {
    const q = parse(listSchema, req.query)
    const params: unknown[] = []
    const p = (v: unknown) => `$${params.push(v)}`
    const clauses = ['true']
    if (q.from) clauses.push(`f.day >= ${p(q.from)}::date`)
    if (q.to) clauses.push(`f.day <= ${p(q.to)}::date`)
    if (q.before) clauses.push(`f.number < ${p(q.before)}::bigint`)
    if (q.q) {
      const like = p(contains(q.q))
      clauses.push(`(f.order_number ILIKE ${like} OR f.machine ILIKE ${like} OR f.issued_by_name ILIKE ${like} OR array_to_string(f.items, ' ') ILIKE ${like} OR array_to_string(f.codes, ' ') ILIKE ${like} OR f.number::text = ${p(q.q.replace(/^#/, ''))})`)
    }
    const { rows } = await db.query<IssuedFormSummary>(`SELECT ${SUMMARY} FROM issued_forms f WHERE ${clauses.join(' AND ')} ORDER BY f.number DESC LIMIT ${PAGE + 1}`, params)
    const body: IssuedFormsResponse = { forms: rows.slice(0, PAGE).map(iso), hasMore: rows.length > PAGE }
    res.json(body)
  })

  r.get('/:id', async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id)
    const found = await one(db, 'f.id', id)
    if (!found) throw notFound('This form was not found.')
    res.json(whole(found))
  })

  r.post('/', async (req, res) => {
    const user = requireUser(req)
    const body = parse(issueSchema, req.body)
    // Sent again after an answer that did not arrive: the form is issued already.
    const again = async (q: Queryable) => {
      const before = await one(q, 'f.submission_id', body.submissionId)
      if (before && before.submittedBy !== user.id) throw new HttpError(409, 'conflict', 'This form was issued by someone else.')
      return before
    }
    const already = await again(db)
    if (already) return void res.json(whole(already))

    checkEdits(body.pages, body.edits)
    const records = await readSource(body.source)
    if (canonical(records) !== canonical(body.records)) throw new HttpError(409, 'conflict', 'The record of this form has changed since it was opened. Look at the form again, then issue it.')
    const first = records[0]
    if (records.some((x) => !canShareSheet(first, x))) throw badRequest('A form is of one CUS number, one day and one factory.')
    const uniq = (values: string[]) => Array.from(new Set(values.filter(Boolean)))
    const id = await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ id: string; number: number }>(
        `INSERT INTO issued_forms (submission_id, codes, day, order_number, items, machine, factory, pages, edits, records, issued_by_id, issued_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11, $12)
         ON CONFLICT (submission_id) DO NOTHING RETURNING id, number::float8 AS number`,
        [body.submissionId, body.codes, first.day, first.orderNumber, uniq(records.map((x) => x.item)), uniq(records.map((x) => x.machine || x.workCenterCode)).join(', '), uniq(records.map((x) => x.factory)).join(', '),
          JSON.stringify(body.pages), JSON.stringify(body.edits), JSON.stringify(records), user.id, user.name],
      )
      if (!rows[0]) return null
      await auditCreate(tx, { userId: user.id, userName: user.name, entity: 'IssuedForm', entityId: rows[0].id, orderNumber: first.orderNumber, item: `#${rows[0].number} ${body.codes.join(', ')}`, workCenterCode: first.workCenterCode })
      return rows[0].id
    })
    // The same press arrived twice at once: the other one issued it.
    const issued = id ? await one(db, 'f.id', id) : await again(db)
    res.status(id ? 201 : 200).json(whole(issued!))
  })

  r.post('/assist', async (req, res) => {
    const user = requireUser(req)
    const body = parse(assistSchema, req.body)
    const records = await readSource(body.source)
    if (records.length !== body.source.keys.length) throw new HttpError(409, 'conflict', 'The record of this form has changed since it was opened. Look at the form again.')
    const raw = await callForPerson(ctx, user.id, formAssistParams(body, records), 'Changing the form')
    res.json(readFormAssist(raw, body, records))
  })

  return r
}
