// ============================================================================
// §21 — the people an automation may reach: live accounts of the factory,
// each once, never the system sender. A role means its accounts at the time
// of the run, not when the automation was made.
// ============================================================================

import { AI_PERMISSION_DOMAINS, type AiDomain } from '@qc/shared/ai'
import type { AutomationDraft } from '@qc/shared/automation'
import { ROLES, type Role } from '@qc/shared/types'
import { domainsAllMayRead } from '../ai/access'
import type { Queryable } from '../db/pool'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

/** The values that are uuids, lower-cased, each once, in their first order. Anything else (a query's stray cell) is left out. */
export function distinctIds(values: readonly unknown[]): string[] {
  const out = new Set<string>()
  for (const v of values) if (isUuid(v)) out.add(v.toLowerCase())
  return [...out]
}

/** An account that can be told something now. Requires the alias `u` for users. */
export const LIVE_PERSON = `u.is_active AND u.deleted_at IS NULL AND NOT u.is_system`

/**
 * The live accounts among these people and the members of these roles,
 * each once, by name. Ids that are not live accounts are dropped.
 */
export async function activeUserIds(q: Queryable, sel: { userIds?: string[]; roles?: Role[] }): Promise<string[]> {
  const ids = distinctIds(sel.userIds ?? [])
  const roles = [...new Set(sel.roles ?? [])].filter((r) => ROLES.includes(r))
  if (ids.length === 0 && roles.length === 0) return []
  const { rows } = await q.query<{ id: string }>(
    `SELECT u.id FROM users u
      WHERE ${LIVE_PERSON} AND (u.id = ANY($1::uuid[]) OR u.role::text = ANY($2::text[]))
      ORDER BY lower(u.name), u.id`,
    [ids, roles],
  )
  return rows.map((r) => r.id)
}

/**
 * Of a creator's domains, those an automation may read: what it finds is shown to its recipients and to whoever gets
 * its follow-ups, so what follows a page's permission (the concessions) is read only while every one of them holds
 * it. People a case names in a column are not known before the query runs: with them it is never read.
 */
export async function domainsForPeople(q: Queryable, a: Pick<AutomationDraft, 'recipients' | 'actions'>, domains: readonly AiDomain[]): Promise<AiDomain[]> {
  if (!domains.some((d) => d in AI_PERMISSION_DOMAINS)) return [...domains]
  const assignee = a.actions.followUp?.assignee
  if (assignee?.kind === 'column' || a.recipients.some((r) => r.kind === 'column')) return domains.filter((d) => !(d in AI_PERMISSION_DOMAINS))
  const told = await activeUserIds(q, {
    userIds: [...a.recipients.flatMap((r) => (r.kind === 'user' ? [r.userId] : [])), ...(assignee?.kind === 'user' ? [assignee.userId] : [])],
    roles: a.recipients.flatMap((r) => (r.kind === 'role' ? [r.role] : [])),
  })
  return domainsAllMayRead(q, domains, told)
}
