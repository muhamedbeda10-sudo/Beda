// ============================================================================
// §31 — Outsource inspection: quality inspects work done at outside suppliers,
// project by project. A project (its name, start, the responsible inspector,
// the items and weight expected, the processes it goes through) holds items
// (a drawing and its version, a total quantity — nothing required), each
// Open, Hold or Closed so the finished ones leave the working list; an item is
// visited as often as needed, each visit an inspection of one process with
// the pieces inspected and how many were accepted, rejected, held or accepted
// with a concession — the counts add up to the pieces inspected. Held and
// rejected pieces are given another decision later, from the visit or from
// the On hold & rejected list, with why written; an item's status is changed
// the same way. History keeps every change: what it was, what it became, who,
// when and why.
// ============================================================================

import type { Permission } from './permissions'

export const OUTSOURCE_PERMISSIONS: { view: Permission; record: Permission; manage: Permission } = {
  view: 'view-outsource',
  record: 'record-outsource',
  manage: 'manage-outsource',
}

export const OUTSOURCE_PROCESSES = ['manufacturing', 'sand-blasting', 'painting', 'galvanization'] as const
export type OutsourceProcess = (typeof OUTSOURCE_PROCESSES)[number]
export const OUTSOURCE_PROCESS_NAMES: Record<OutsourceProcess, string> = {
  manufacturing: 'Manufacturing',
  'sand-blasting': 'Sand blasting',
  painting: 'Painting',
  galvanization: 'Galvanization',
}

export const PROJECT_STATUSES = ['open', 'closed'] as const
export type OutsourceProjectStatus = (typeof PROJECT_STATUSES)[number]
export const PROJECT_STATUS_NAMES: Record<OutsourceProjectStatus, string> = { open: 'Open', closed: 'Closed' }

export const ITEM_STATUSES = ['open', 'hold', 'closed'] as const
export type OutsourceItemStatus = (typeof ITEM_STATUSES)[number]
export const ITEM_STATUS_NAMES: Record<OutsourceItemStatus, string> = { open: 'Open', hold: 'Hold', closed: 'Closed' }

/** The four decisions a visit's pieces get, in the order the form asks them. */
export const DECISIONS = ['accepted', 'rejected', 'hold', 'concession'] as const
export type OutsourceDecision = (typeof DECISIONS)[number]
export const DECISION_NAMES: Record<OutsourceDecision, string> = { accepted: 'Accepted', rejected: 'Rejected', hold: 'Hold', concession: 'Concession' }

/** Pieces counted by decision. */
export interface DecisionCounts {
  accepted: number
  rejected: number
  hold: number
  concession: number
}

/**
 * The figures kept on an item or a project from its visits. An item counts once, however many stages it is inspected
 * at: inspected is the most at one stage, accepted (and concession) is its project's last stage, rejected (and hold)
 * is every stage together (migration 0112). What each stage made of it: OutsourceStage.
 */
export interface OutsourceTotals extends DecisionCounts {
  inspections: number
  inspected: number
  lastInspectedOn: string | null
}

/** One stage of an item or a project: its visits added up. */
export interface OutsourceStage extends DecisionCounts {
  process: OutsourceProcess
  inspections: number
  inspected: number
}

export interface OutsourceFile {
  id: string
  inspectionId: string
  fileName: string
  contentType: string
  byteSize: number
  uploadedByName: string
  uploadedAt: string
}

export interface OutsourceProject {
  id: string
  name: string
  supplier: string
  startDate: string | null
  inspectorId: string | null
  inspectorName: string
  plannedItems: number | null
  estimatedWeightKg: number | null
  processes: OutsourceProcess[]
  status: OutsourceProjectStatus
  notes: string
  items: number
  itemsOpen: number
  itemsHold: number
  itemsClosed: number
  totals: OutsourceTotals
  version: number
  createdAt: string
  createdByName: string
  updatedAt: string | null
}

export interface OutsourceItem {
  id: string
  projectId: string
  name: string
  drawingNo: string
  drawingRev: string
  totalQty: number | null
  status: OutsourceItemStatus
  notes: string
  totals: OutsourceTotals
  lastProcess: OutsourceProcess | null
  version: number
  createdAt: string
  createdByName: string
  updatedAt: string | null
}

export interface OutsourceInspection {
  id: string
  itemId: string
  projectId: string
  inspectedOn: string
  process: OutsourceProcess
  inspected: number
  counts: DecisionCounts
  concessionBy: string
  notes: string
  files: OutsourceFile[]
  version: number
  createdAt: string
  createdByName: string
  updatedAt: string | null
  updatedByName: string | null
}

export interface OutsourceProjectList {
  projects: OutsourceProject[]
  total: number
  hasMore: boolean
  counts: { open: number; closed: number }
  /** The stages inspected of each project listed, by its id. */
  stages: Record<string, OutsourceStage[]>
}

export interface OutsourceProjectDetail {
  project: OutsourceProject
  items: OutsourceItem[]
  /** The project's stages inspected so far, in their order. */
  stages: OutsourceStage[]
}

export interface OutsourceItemDetail {
  item: OutsourceItem
  project: OutsourceProject
  inspections: OutsourceInspection[]
  /** The item's changes, newest first (its visits' first decisions left out). */
  history: OutsourceHistoryRow[]
}

/** The decisions that can be changed on their own: pieces waiting, and pieces refused. */
export const REDECIDABLE = ['hold', 'rejected'] as const
export type RedecidableDecision = (typeof REDECIDABLE)[number]
/** What held or rejected pieces may become. */
export const nextDecisions = (from: RedecidableDecision): OutsourceDecision[] => DECISIONS.filter((d) => d !== from)

/** POST /outsource/inspections/:id/decide — some or all of the visit's held (or rejected) pieces given another decision. */
export interface DecideOutsourceRequest {
  version: number
  from: RedecidableDecision
  /** How many of them go to each decision; the rest stay as they are. */
  to: Partial<DecisionCounts>
  concessionBy?: string
  reason: string
}

/** POST /outsource/items/:id/status */
export interface OutsourceItemStatusRequest {
  version: number
  status: OutsourceItemStatus
  reason: string
}

export const HISTORY_KINDS = ['recorded', 'decided', 'corrected', 'item-status'] as const
export type OutsourceHistoryKind = (typeof HISTORY_KINDS)[number]
export const HISTORY_KIND_NAMES: Record<OutsourceHistoryKind, string> = {
  recorded: 'First decision', decided: 'Decision changed', corrected: 'Visit corrected', 'item-status': 'Item status',
}

/** One change: the counts of a visit before and after it, or an item's status. */
export interface OutsourceHistoryRow {
  id: string
  kind: OutsourceHistoryKind
  projectId: string
  project: string
  supplier: string
  itemId: string
  itemName: string
  drawingNo: string
  drawingRev: string
  inspectionId: string | null
  inspectedOn: string | null
  process: OutsourceProcess | null
  before: DecisionCounts | null
  after: DecisionCounts | null
  statusBefore: OutsourceItemStatus | null
  statusAfter: OutsourceItemStatus | null
  reason: string
  concessionBy: string
  byName: string
  at: string
}
export interface OutsourceHistoryList {
  rows: OutsourceHistoryRow[]
  total: number
  hasMore: boolean
}
export interface OutsourceHistoryQuery {
  q?: string
  /** Without the visits' first decisions. */
  changes?: 'true'
  from?: string
  to?: string
  cf?: string
  sort?: string
  offset?: number
  limit?: number
}

/** A row of On hold & rejected: a visit with held or rejected pieces, or an item whose own status is Hold. */
export interface OutsourceHeldRow {
  /** The visit's id, or the item's. */
  id: string
  kind: 'visit' | 'item'
  projectId: string
  project: string
  supplier: string
  itemId: string
  itemName: string
  drawingNo: string
  drawingRev: string
  inspectedOn: string | null
  process: OutsourceProcess | null
  counts: DecisionCounts
  concessionBy: string
  notes: string
  byName: string
  version: number
}
export interface OutsourceHeldList {
  rows: OutsourceHeldRow[]
  total: number
  hasMore: boolean
}
export interface OutsourceHeldQuery {
  q?: string
  show?: 'hold' | 'rejected'
  cf?: string
  sort?: string
  offset?: number
  limit?: number
}

export interface OutsourcePerson {
  id: string
  name: string
}

export interface OutsourceProjectListQuery {
  q?: string
  status?: OutsourceProjectStatus | 'all'
  offset?: number
  limit?: number
}

export interface SaveOutsourceProjectRequest {
  submissionId?: string
  version?: number
  name: string
  supplier?: string
  startDate?: string | null
  inspectorId?: string | null
  inspectorName?: string
  plannedItems?: number | null
  estimatedWeightKg?: number | null
  processes?: OutsourceProcess[]
  status?: OutsourceProjectStatus
  notes?: string
}

export interface SaveOutsourceItemRequest {
  submissionId?: string
  version?: number
  name?: string
  drawingNo?: string
  drawingRev?: string
  totalQty?: number | null
  status?: OutsourceItemStatus
  notes?: string
}

export interface SaveOutsourceInspectionRequest {
  submissionId?: string
  version?: number
  inspectedOn: string
  process: OutsourceProcess
  inspected: number
  counts: DecisionCounts
  concessionBy?: string
  notes?: string
}

export const decisionTotal = (c: DecisionCounts): number => c.accepted + c.rejected + c.hold + c.concession

/** The visits added up stage by stage, in the order the work goes through them; a stage with no visit is not among them. */
export function stagesOf(visits: readonly Pick<OutsourceInspection, 'process' | 'inspected' | 'counts'>[]): OutsourceStage[] {
  return OUTSOURCE_PROCESSES.flatMap((process) => {
    const of = visits.filter((v) => v.process === process)
    if (!of.length) return []
    const stage: OutsourceStage = { process, inspections: of.length, inspected: 0, accepted: 0, rejected: 0, hold: 0, concession: 0 }
    for (const v of of) {
      stage.inspected += v.inspected
      for (const d of DECISIONS) stage[d] += v.counts[d]
    }
    return [stage]
  })
}

/** How many pieces a stage has beyond the item's quantity; 0 when it fits, or the quantity is not known. */
export const overQuantity = (inspected: number, totalQty: number | null): number => (totalQty ? Math.max(0, inspected - totalQty) : 0)

/**
 * What is wrong with a visit's figures, in the words the form shows; null when
 * they hold. The counts must add up to the pieces inspected, and a concession
 * names who gave it.
 */
export function inspectionProblem(v: { inspected: number; counts: DecisionCounts; concessionBy?: string }): string | null {
  if (!Number.isInteger(v.inspected) || v.inspected <= 0) return 'Enter how many pieces were inspected.'
  for (const d of DECISIONS) {
    const n = v.counts[d]
    if (!Number.isInteger(n) || n < 0) return `${DECISION_NAMES[d]} must be a whole number, 0 or more.`
  }
  const sum = decisionTotal(v.counts)
  if (sum !== v.inspected) {
    return `Accepted + Rejected + Hold + Concession = ${sum.toLocaleString('en-US')}, but ${v.inspected.toLocaleString('en-US')} were inspected: they must be equal.`
  }
  if (v.counts.concession > 0 && !v.concessionBy?.trim()) return 'Write who gave the concession.'
  return null
}

/**
 * A visit's counts once some of its held or rejected pieces are given another
 * decision, or what is wrong with it, in the words the form shows.
 */
export function redecide(counts: DecisionCounts, d: Omit<DecideOutsourceRequest, 'version'>): { counts: DecisionCounts } | { error: string } {
  const what = d.from === 'hold' ? 'on hold' : 'rejected'
  const next = { ...counts }
  let moved = 0
  for (const to of nextDecisions(d.from)) {
    const n = d.to[to] ?? 0
    if (!Number.isInteger(n) || n < 0) return { error: `${DECISION_NAMES[to]} must be a whole number, 0 or more.` }
    next[to] += n
    moved += n
  }
  if (!moved) return { error: 'Enter how many pieces get a new decision.' }
  if (moved > counts[d.from]) return { error: `${moved.toLocaleString('en-US')} pieces decided, but only ${counts[d.from].toLocaleString('en-US')} are ${what}.` }
  next[d.from] -= moved
  if ((d.to.concession ?? 0) > 0 && !d.concessionBy?.trim()) return { error: 'Write who gave the concession.' }
  if (!d.reason.trim()) return { error: 'Write why the decision changes.' }
  return { counts: next }
}

/** A change in words, only what moved: "Hold 5 · Accepted 6" and "Hold 0 · Accepted 11"; a first decision has no before. */
export function historyWords(h: Pick<OutsourceHistoryRow, 'kind' | 'before' | 'after' | 'statusBefore' | 'statusAfter'>): { was: string; became: string } {
  if (h.kind === 'item-status') return { was: h.statusBefore ? `Item ${ITEM_STATUS_NAMES[h.statusBefore]}` : '', became: h.statusAfter ? `Item ${ITEM_STATUS_NAMES[h.statusAfter]}` : '' }
  const { before, after } = h
  if (!before || !after) return { was: '', became: '' }
  const words = (c: DecisionCounts, ds: readonly OutsourceDecision[]) => ds.map((d) => `${DECISION_NAMES[d]} ${c[d].toLocaleString('en-US')}`).join(' · ')
  if (h.kind === 'recorded') return { was: '', became: words(after, DECISIONS.filter((d) => after[d] > 0)) }
  const moved = DECISIONS.filter((d) => before[d] !== after[d])
  return { was: words(before, moved), became: words(after, moved) }
}

/** An item as people call it: its name, its drawing (with its version), or both. */
export function itemLabel(i: { name: string; drawingNo: string; drawingRev: string }): string {
  const drawing = i.drawingNo.trim() ? `${i.drawingNo.trim()}${i.drawingRev.trim() ? ` rev ${i.drawingRev.trim()}` : ''}` : ''
  if (i.name.trim() && drawing) return `${i.name.trim()} · ${drawing}`
  return i.name.trim() || drawing || 'Unnamed item'
}

export const OUTSOURCE_MAX_FILES = 30
