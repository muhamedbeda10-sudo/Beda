// ============================================================================
// §31 — Outsource inspection: quality inspects work done at outside suppliers,
// project by project. A project (its name, start, the responsible inspector,
// the items and weight expected, the processes it goes through) holds items
// (a drawing and its version, a total quantity — nothing required), each
// Open, Hold or Closed so the finished ones leave the working list; an item is
// visited as often as needed, each visit an inspection of one process with
// the pieces inspected and how many were accepted, rejected, held or accepted
// with a concession — the counts add up to the pieces inspected.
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

/** The figures kept on an item or a project from its visits. */
export interface OutsourceTotals extends DecisionCounts {
  inspections: number
  inspected: number
  lastInspectedOn: string | null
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
}

export interface OutsourceProjectDetail {
  project: OutsourceProject
  items: OutsourceItem[]
}

export interface OutsourceItemDetail {
  item: OutsourceItem
  project: OutsourceProject
  inspections: OutsourceInspection[]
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

/** An item as people call it: its name, its drawing (with its version), or both. */
export function itemLabel(i: { name: string; drawingNo: string; drawingRev: string }): string {
  const drawing = i.drawingNo.trim() ? `${i.drawingNo.trim()}${i.drawingRev.trim() ? ` rev ${i.drawingRev.trim()}` : ''}` : ''
  if (i.name.trim() && drawing) return `${i.name.trim()} · ${drawing}`
  return i.name.trim() || drawing || 'Unnamed item'
}

export const OUTSOURCE_MAX_FILES = 30
