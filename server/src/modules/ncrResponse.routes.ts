// ============================================================================
// §29 — An NCR answered through a link, as a supplier answers its
// pre-assessment (supplierPortal.routes.ts), by whoever is responsible for it
// — often someone without an account. The link is the key: its token (32
// random bytes) is checked against the fingerprint kept on the NCR (never the
// token itself), only while the link is open (not past its day, not replaced
// or withdrawn, not answered yet, the NCR neither deleted nor closed), and it
// reaches that one NCR and nothing else.
//
// What it shows is the non-conformity as reported (no photos, no names of
// who raised it beyond the NCR's own fields); what it writes is the
// correction and the corrective action (immediate action, responsible
// person, its date, the disposition, whether a corrective action is
// required, root cause, actions with their dates) and the name of who wrote
// them. Sending writes them into the NCR — audited as "<name> (NCR link)"
// under the person who sent the link — tells that person by the bell, and
// closes the link: a further answer needs a new link.
// ============================================================================

import { createHash } from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import type { NcrData, NcrResponse, NcrResponseView } from '@qc/shared/qualityRecords'
import type { AppContext } from '../context'
import { withTransaction, type Queryable } from '../db/pool'
import { auditChanges } from '../audit/service'
import { HttpError, notFound } from '../lib/errors'
import { parse } from '../lib/validate'
import { RateLimiter } from '../lib/rateLimit'
import { createNotifications } from '../automations/notify'
import { ncrResponseSchema } from './qualityRecords.schemas'

/** A token as newPortalToken makes it: 32 random bytes, base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/
/** The fingerprint kept for a token: its own domain, so a supplier's token never opens an NCR (nor the reverse). */
export const ncrResponseTokenHash = (token: string) => createHash('sha256').update(`ncr-response:${token}`).digest('hex')

interface Row {
  id: string
  reference: string
  date: string
  status: 'open' | 'closed'
  data: NcrData
  recipient: string
  expiresAt: string
  expired: boolean
  submittedAt: string | null
  sentById: string | null
  createdById: string
}

const gone = () => new HttpError(410, 'not_found', 'This link has expired or was replaced. Ask the quality team for a new one.')
const answered = () => new HttpError(409, 'conflict', 'This NCR was already answered through this link. Ask the quality team if something needs to change.')

const responseOf = (d: NcrData, by = ''): NcrResponse => ({
  respondentName: by, immediateAction: d.immediateAction, responsiblePerson: d.responsiblePerson, correctionDate: d.correctionDate ?? '',
  rootCause: d.rootCause, correctiveActions: d.correctiveActions,
  dispositions: d.dispositions ?? [], correctiveActionRequired: d.correctiveActionRequired ?? null,
})

export function ncrResponseRoutes(ctx: AppContext, limiter = new RateLimiter(300, 10 * 60_000)): Router {
  const r = Router()

  // A link is guessed no faster than a person answers an NCR; nothing here is cached or passed on as a referrer.
  r.use((req: Request, res: Response, next: NextFunction) => {
    const wait = limiter.hit(`ncr-response:${req.ip ?? ''}`)
    if (wait > 0) {
      res.setHeader('Retry-After', String(wait))
      return next(new HttpError(429, 'rate_limited', `Too many requests. Try again in ${wait} seconds.`))
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    next()
  })

  /** The NCR a token opens, or none: a malformed, unknown, replaced or deleted link is "not found". */
  async function find(q: Queryable, token: string, lock = false): Promise<Row> {
    if (!TOKEN.test(token)) throw notFound('That link')
    const row = (await q.query<Row>(`SELECT q.id, q.reference, to_char(q.date, 'YYYY-MM-DD') AS date, q.status, q.data, q.response_recipient AS recipient,
        q.response_expires_at AS "expiresAt", q.response_expires_at <= now() AS expired, q.response_submitted_at AS "submittedAt",
        q.response_sent_by_id AS "sentById", q.created_by_id AS "createdById"
      FROM quality_records q WHERE q.response_token_hash = $1 AND q.kind = 'ncr' AND q.deleted_at IS NULL ${lock ? 'FOR UPDATE' : ''}`, [ncrResponseTokenHash(token)])).rows[0]
    if (!row) throw notFound('That link')
    if (row.expired || row.status === 'closed') throw gone()
    return row
  }

  const view = (row: Row): NcrResponseView => ({
    reference: row.reference, date: row.date, ncrType: row.data.ncrType ?? 'internal', orderNumber: row.data.orderNumber, customer: row.data.customer,
    machines: row.data.machines.map((m) => m.displayName || m.code), sources: row.data.sources, totalQuantity: row.data.totalQuantity,
    rejectedQuantity: row.data.rejectedQuantity, description: row.data.description, recipient: row.recipient,
    expiresAt: new Date(row.expiresAt).toISOString(), submittedAt: row.submittedAt, response: responseOf(row.data),
  })

  r.get('/:token', async (req, res) => {
    const row = await find(ctx.db, String(req.params.token))
    await ctx.db.query('UPDATE quality_records SET response_opened_at = now() WHERE id = $1 AND response_opened_at IS NULL', [row.id])
    res.json(view(row))
  })

  /** Sends the answer: it goes into the NCR, and the link reads only from then on. */
  r.post('/:token', async (req, res) => {
    const body = parse(ncrResponseSchema, req.body)
    const out = await withTransaction(ctx.db, async (tx) => {
      const row = await find(tx, String(req.params.token), true)
      if (row.submittedAt) throw answered()
      const by = `${body.respondentName} (NCR link)`.slice(0, 200)
      const author = row.sentById ?? row.createdById
      const data: NcrData = {
        ...row.data,
        immediateAction: body.immediateAction, responsiblePerson: body.responsiblePerson, correctionDate: body.correctionDate,
        rootCause: body.rootCause, correctiveActions: body.correctiveActions,
        dispositions: body.dispositions ?? row.data.dispositions ?? [],
        correctiveActionRequired: body.correctiveActionRequired === undefined ? row.data.correctiveActionRequired ?? null : body.correctiveActionRequired,
        completedBy: row.data.completedBy || body.respondentName,
      }
      const before = responseOf(row.data), after = responseOf(data)
      await auditChanges(tx, { userId: author, userName: by, entity: 'NCR', entityId: row.id, orderNumber: row.data.orderNumber || undefined },
        { ...before, completedBy: row.data.completedBy }, { ...after, completedBy: data.completedBy })
      await tx.query(`UPDATE quality_records SET data = $2, response_submitted_at = now(), response_submitted_by = $3, updated_at = now(), updated_by_name = $4,
        version = version + 1 WHERE id = $1`, [row.id, JSON.stringify(data), body.respondentName, by])
      await createNotifications(tx, [author], {
        kind: 'ncr', severity: 'info',
        title: `${row.reference} was answered by ${body.respondentName}`,
        body: 'The correction and corrective action are in the NCR, ready for your follow-up.',
        link: `/qa/ncr?open=${row.id}`,
      })
      const at = (await tx.query<{ at: string }>('SELECT response_submitted_at AS at FROM quality_records WHERE id = $1', [row.id])).rows[0].at
      return { ...view({ ...row, data, submittedAt: at }), response: responseOf(data, body.respondentName) }
    })
    res.json(out)
  })

  return r
}
