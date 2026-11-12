// ============================================================================
// §25 — Planning over HTTP (/api/planning): what the app asks for and what it
// gets. Times of a plan travel as wall minutes (time.ts), so the app draws
// them on the factory's clock wherever it is opened; instants that happened
// (a session's start, a sync) travel as ISO strings.
// ============================================================================

import type { DurationMeaningResult, ItemRoute, MachineSpeed, MachineStats, ProcessOrderResult } from './inference'
import type { MaintenanceRule, SetupTimeRule } from './maintenance'
import type { LineChange, PlanComparison, WeekLoad } from './analysis'
import type {
  CalendarException,
  DurationSource,
  ExclusionReason,
  OperationFlag,
  MachineCapacity,
  MachineRate,
  PlanEvent,
  PlanExclusion,
  PlanOperation,
  PlanOptimisation,
  PlanSettings,
  PlanSummary,
  PlanningProcess,
} from './types'

export type PlanKind = 'auto' | 'plan' | 'scenario'
export type PlanStatus = 'draft' | 'published' | 'superseded' | 'archived'

/** The automatic plan: worked out from the data as it is now, never kept. */
export const AUTO_PLAN_ID = 'auto'

export interface PlanHeader {
  /** A kept plan's id, or AUTO_PLAN_ID. */
  id: string
  kind: PlanKind
  name: string
  description: string
  status: PlanStatus
  /** The plan a scenario was made from (a kept plan's id, or AUTO_PLAN_ID). */
  baseId: string | null
  createdByName: string
  /** Made in the app, or by the AI assistant at someone's word. */
  createdVia: 'app' | 'assistant'
  createdAt: string
  updatedAt: string
  /** When its operations were last worked out. */
  computedAt: string | null
  publishedAt: string | null
  publishedByName: string | null
  version: number
  eventCount: number
  summary: PlanSummary | null
  /** The person may change it: theirs or they may edit plans, and it is not published, superseded or archived. */
  editable: boolean
}

/** A machine as a plan names it. */
export interface PlanMachineInfo {
  key: string
  code: string
  name: string
  factory: string
  process: PlanningProcess | null
  known: boolean
  hoursPerDay: number
  capacitySource: MachineCapacity['source']
}

export interface PlanDetail {
  plan: PlanHeader & { events: PlanEvent[]; settings: Partial<PlanSettings> }
  /** The settings it was worked out with, in full. */
  effectiveSettings: PlanSettings
  /** Wall minutes it was worked out from. */
  now: number
  operations: PlanOperation[]
  excluded: PlanExclusion[]
  warnings: string[]
  machines: PlanMachineInfo[]
  /** What the optimiser did, when the plan was worked out now (not kept with a published plan). */
  optimisation?: PlanOptimisation
}

export interface PlansResponse {
  plans: PlanHeader[]
}

export interface CreatePlanRequest {
  kind: 'plan' | 'scenario'
  name: string
  description?: string
  /** Start from this plan's events and settings (a kept plan's id, or AUTO_PLAN_ID). */
  fromId?: string
  events?: PlanEvent[]
  settings?: Partial<PlanSettings>
}

export interface UpdatePlanRequest {
  version: number
  name?: string
  description?: string
  events?: PlanEvent[]
  settings?: Partial<PlanSettings>
}

export interface PublishPlanRequest {
  version: number
}

export type ComparisonResponse = PlanComparison & { baseName: string; scenarioName: string }
export type { LineChange }

export interface LoadResponse {
  weeks: string[]
  rows: WeekLoad[]
  machines: PlanMachineInfo[]
}

// ---- The floor now ------------------------------------------------------------------

export interface MachineSession {
  sessionId: string
  lineKey: string
  orderNumber: string
  item: string
  customer: string
  startedAt: string
  inspector: string
}

export interface MachineNow {
  key: string
  code: string
  name: string
  factory: string
  process: PlanningProcess | null
  /** Where it stands on its factory's map; null until someone places it. */
  layout: MachineLayout | null
  hoursPerDay: number
  capacitySource: MachineCapacity['source']
  /** Inspection sessions open on it now: what it is making, by the quality record. */
  sessions: MachineSession[]
  /** Its last day on the production record. */
  lastRecord: { workDay: string; shift: string; workers: string[]; producedQty: number; item: string } | null
  /** By the published plan (or the automatic one when none is published): what it should be on now, and next. */
  current: PlanOperation | null
  next: PlanOperation | null
  /** Its queue in the plan: lines, hours, late lines. */
  queueLines: number
  queueHours: number
  lateLines: number
  status: 'running' | 'planned' | 'idle'
  /** Its pace of the last two weeks as a share of its usual (80 = a fifth slower); null when not learnt. */
  speedPct: number | null
}

export interface MachineLayout {
  x: number
  y: number
  w: number
  h: number
}

/** The grid each factory's map is drawn on, in cells. */
export const LAYOUT_COLUMNS = 24
export const LAYOUT_ROWS = 16

export interface FloorResponse {
  /** Wall minutes now. */
  now: number
  factories: string[]
  machines: MachineNow[]
  /** The plan the queues are read from. */
  planId: string
  planName: string
}

export interface SaveLayoutRequest {
  positions: ({ machineKey: string } & MachineLayout)[]
}

// ---- Overview -------------------------------------------------------------------------

export interface OverviewResponse {
  now: number
  auto: PlanSummary
  /** What the optimiser did to the automatic plan. */
  optimisation?: PlanOptimisation
  published: { plan: PlanHeader; summary: PlanSummary } | null
  byProcess: { process: PlanningProcess; lines: number; hours: number; late: number }[]
  lateByCustomer: { customer: string; late: number; lines: number; maxLateDays: number }[]
  /** The factory's load by process, week by week. */
  load: { process: PlanningProcess; week: string; plannedHours: number; capacityHours: number; loadPct: number | null }[]
  machinesRunning: number
  machinesTotal: number
  freshness: Freshness
  /** How many of the data checks found something missing. */
  gaps: number
  /** The lines the automatic plan left out, by why (types.ts ExclusionReason); a reason with none is absent. */
  excludedByReason: Partial<Record<ExclusionReason, number>>
  /** Machines running slower than usual of late (speed_pct under 80), the slowest first. */
  slowMachines: { machineKey: string; machineName: string; speedPct: number; recentDays: number }[]
}

export interface Freshness {
  ordersSyncedAt: string | null
  ordersImportedAt: string | null
  productionImportedAt: string | null
  productionLastWorkDay: string | null
  learntAt: string | null
}

// ---- Plan against actual ----------------------------------------------------------------

export interface ActualRow {
  machineKey: string
  day: string
  plannedQty: number
  plannedHours: number
  actualQty: number
  actualHours: number | null
}

export interface PlanVsActualResponse {
  from: string
  to: string
  /** The published plans the days were read from, with when each was published. */
  plans: { id: string; name: string; publishedAt: string }[]
  rows: ActualRow[]
  machines: (PlanMachineInfo & { plannedQty: number; actualQty: number; adherencePct: number | null })[]
  /** The ERP's own plan against what was made: its lines due to finish in the span. */
  erp: { lines: number; finishedOnPlan: number; late: number }
}

// ---- Material ----------------------------------------------------------------------------

export type MaterialState = 'received' | 'partial' | 'promised-in-time' | 'promised-late' | 'no-promise' | 'no-data'

export interface MaterialRow {
  lineKey: string
  orderNumber: string
  item: string
  customer: string
  machineKey: string
  rawMaterialQty: number | null
  rmReceivedQty: number | null
  rmPromiseDate: string | null
  /** When the automatic plan starts it (wall minutes). */
  plannedStart: number | null
  dueDate: string | null
  state: MaterialState
}

export interface MaterialsResponse {
  rows: MaterialRow[]
  counts: Record<MaterialState, number>
}

// ---- Setup ---------------------------------------------------------------------------------

export interface CapacityRow {
  machine: PlanMachineInfo
  stats: MachineStats | null
  /** Its pace of the last two weeks against its usual; null when not learnt. */
  speed: MachineSpeed | null
  /** Set by someone, if so. */
  set: { hoursPerDay: number; efficiency: number | null; worksFridays: boolean; note: string; updatedByName: string; updatedAt: string } | null
  /** What the plan uses. */
  effective: MachineCapacity
}

export interface CapacityResponse {
  rows: CapacityRow[]
  learntAt: string | null
}

export interface SetCapacityRequest {
  hoursPerDay: number
  /** Planned ÷ actual (1 = standard); null = learn it. */
  efficiency: number | null
  worksFridays: boolean
  note?: string
}

export interface RatesResponse {
  set: (MachineRate & { note: string; updatedByName: string; updatedAt: string })[]
  learnt: MachineRate[]
  learntAt: string | null
}

export interface SetRateRequest {
  machineKey: string
  itemFamily: string
  piecesPerHour: number
  note?: string
}

export interface RoutesResponse {
  routes: ItemRoute[]
  total: number
  processOrder: ProcessOrderResult
  learntAt: string | null
}

export interface CalendarResponse {
  from: string
  to: string
  days: (CalendarException & { updatedByName: string | null })[]
}

export interface SetCalendarDayRequest {
  working: boolean
  name: string
}

export interface SettingsResponse {
  /** What the planners set; the rest is learnt or the defaults. */
  set: Partial<PlanSettings>
  /** To send back with a change. */
  version: number
  effective: PlanSettings
  learnt: { processOrder: ProcessOrderResult | null; erpDuration: DurationMeaningResult | null; learntAt: string | null }
}

export interface SaveSettingsRequest {
  settings: Partial<PlanSettings>
  version: number
}

// ---- A delivery date for a customer, and advice to meet one ---------------------------------------

export interface QuoteItemInput {
  itemCode: string
  qty: number
  /** The name, for an item the record does not know. */
  item?: string
  weightKg?: number | null
  /** The steps to plan it on when the learnt route is not to be used (or there is none). */
  steps?: { machineKey: string; hours?: number }[]
}

export interface QuoteRequest {
  orderNumber?: string
  customer?: string
  dueDate?: string | null
  items: QuoteItemInput[]
  /** The plan the order is laid on: the published one when there is one (the default), the automatic one, or a kept plan's id. */
  basePlan?: 'auto' | 'published' | string
}

export interface QuoteLine {
  lineKey: string
  itemCode: string
  item: string
  process: PlanningProcess | null
  machineKey: string
  machineName: string
  qty: number
  hours: number
  durationSource: DurationSource
  start: number | null
  end: number | null
  lateDays: number
  flags: OperationFlag[]
}

/** What laying the order on the plan gives: its own lines and dates, and what it does to the lines already there. */
export interface QuoteOutcome {
  lines: QuoteLine[]
  /** When its last line finishes (wall minutes); null when a line could not be placed. */
  completes: number | null
  completesDay: string | null
  /** Days after its due day (0 = in time, or no due day). */
  lateDays: number
  /** Lines of other orders that turn late, or recover, because of it. */
  newlyLate: number
  recovered: number
  /** The late tonnes of other orders: the scenario's less the plan's (kg). */
  lateWeightKgDelta: number
  /** The lines of other orders it moves most. */
  impacted: LineChange[]
}

export interface QuoteResponse {
  orderNumber: string
  baseName: string
  now: number
  dueDate: string | null
  /** Taken in its turn, by the sequence rule. */
  asIs: QuoteOutcome
  /** Rushed ahead of everything else on its machines. */
  rushed: QuoteOutcome
  /** Items with no learnt route and no steps given: not planned. */
  unknownItems: string[]
  warnings: string[]
  /** The event that lays the order on a plan, to keep as a scenario. */
  events: PlanEvent[]
}

export interface AdviseRequest {
  /** An order on the sheet… */
  orderNumber?: string
  /** …or one not on it yet. */
  newOrder?: Omit<QuoteRequest, 'basePlan'>
  /** The day it must be done by (its last line finished before the day ends). */
  dueDate: string
  basePlan?: 'auto' | 'published' | string
}

export interface AdviceOption {
  id: string
  name: string
  detail: string
  /** The events that make it (with the new order's own, when the target is one): to keep as a scenario. */
  events: PlanEvent[]
  completes: number | null
  completesDay: string | null
  meetsDue: boolean
  lateDays: number
  /** What it does to the other orders. */
  newlyLate: number
  recovered: number
  lateTonneDaysDelta: number
  /** In the factory's currency by the settings' prices; null when nothing is priced. */
  cost: number | null
  costLines: string[]
}

export interface AdviseResponse {
  target: { orderNumber: string; lines: number; machines: string[]; isNew: boolean }
  dueDate: string
  baseName: string
  now: number
  /** The order as the plan stands (its own event only, for a new one). */
  asIs: AdviceOption
  options: AdviceOption[]
  /** The option to take: the cheapest that meets the day, else the one that comes nearest. */
  bestId: string | null
  priced: boolean
  warnings: string[]
}

// ---- Changeovers and maintenance ----------------------------------------------------------------

export interface SetupTimesResponse {
  rules: (SetupTimeRule & { updatedByName: string; updatedAt: string })[]
}

export interface SetSetupTimeRequest {
  machineKey: string | null
  process: PlanningProcess | null
  fromFamily: string
  toFamily: string
  minutes: number
  note?: string
}

export interface MaintenanceResponse {
  rules: (MaintenanceRule & { note: string; updatedByName: string; updatedAt: string })[]
}

export interface SetMaintenanceRequest {
  machineKey: string
  name: string
  everyDays: number | null
  everyRunHours: number | null
  durationHours: number
  lastDone: string | null
  startTime?: string | null
  note?: string
}

// ---- Balancing the machines ---------------------------------------------------------------------

export interface BalanceMove {
  lineKey: string
  orderNumber: string
  item: string
  customer: string
  fromMachineKey: string
  toMachineKey: string
  hours: number
}

export interface BalanceResponse {
  baseName: string
  now: number
  /** The weeks looked at (Saturdays). */
  weeks: string[]
  /** Machines loaded past their hours in those weeks, before. */
  overloaded: { machineKey: string; machineName: string; loadPct: number }[]
  moves: BalanceMove[]
  /** The move events, to keep as a scenario. */
  events: PlanEvent[]
  before: PlanSummary
  after: PlanSummary
  /** Machines still loaded past their hours after the moves. */
  stillOverloaded: { machineKey: string; machineName: string; loadPct: number }[]
  warnings: string[]
}

// ---- Data the plan is missing -------------------------------------------------------------------

export interface DataGap {
  id: string
  area: 'orders' | 'production' | 'machines' | 'calendar' | 'materials' | 'quality'
  title: string
  detail: string
  /** How much of what it counts has the figure (0–100); null for a yes/no check. */
  filledPct: number | null
  /** How many lack it. */
  missing: number
  severity: 'high' | 'medium' | 'low'
  /** What would close it. */
  fix: string
}

export interface DataGapsResponse {
  gaps: DataGap[]
  openLines: number
  freshness: Freshness
}

// ---- The ERP's plan, done and to come ---------------------------------------------------------

/** The ERP's day a line is read by: its planned finish, or its planned start. */
export type ErpPlanBasis = 'finish' | 'start'
export const ERP_PLAN_BASES: readonly ErpPlanBasis[] = ['finish', 'start']
/** The longest span read at once. */
export const ERP_PLAN_MAX_DAYS = 93

/**
 * A line against its planned day. By planned finish, "met" is finished (nothing left to make); by planned start, it
 * is started (something made). on-time: met by the day; late: met after it; overdue: the day is past and it is not
 * met; coming: the day is today or later and it is not met yet.
 */
export type ErpPlanState = 'on-time' | 'late' | 'overdue' | 'coming'
export const ERP_PLAN_STATES: readonly ErpPlanState[] = ['overdue', 'late', 'on-time', 'coming']

/** Lines added up: counts by state, pieces and weight. */
export interface ErpPlanSum {
  lines: number
  onTime: number
  late: number
  overdue: number
  coming: number
  requiredQty: number
  /** Made so far, never more than required. */
  finishedQty: number
  /** Made on or before the planned day (the production record; the finished quantity where the record has no row). */
  madeByDayQty: number
  remainingQty: number
  weightKg: number
  /** The weight of what is made: a line's weight by its finished share. */
  finishedKg: number
  remainingKg: number
}

export interface ErpPlanLine {
  lineKey: string
  orderNumber: string
  itemCode: string
  item: string
  customer: string
  machineKey: string
  /** The planned day read by: the planned finish or start. */
  day: string
  plannedStart: string | null
  plannedFinish: string | null
  dueDate: string | null
  requiredQty: number
  finishedQty: number
  madeByDayQty: number
  remainingQty: number
  weightKg: number | null
  /** First and last day worked on the production record. */
  firstWorkDay: string | null
  lastWorkDay: string | null
  state: ErpPlanState
  /** Days met after the planned day, or overdue by today; 0 otherwise. */
  daysLate: number
}

export interface ErpPlanResponse {
  from: string
  to: string
  basis: ErpPlanBasis
  /** The factory's day now: days before it are the past, it and later are to come. */
  today: string
  totals: ErpPlanSum
  /** The span's days before today, and from today on. */
  past: ErpPlanSum
  ahead: ErpPlanSum
  /** Every day of the span, with or without lines. */
  days: (ErpPlanSum & { day: string })[]
  machines: (ErpPlanSum & { key: string; name: string; factory: string })[]
  customers: (ErpPlanSum & { customer: string })[]
  orders: (ErpPlanSum & { orderNumber: string; customer: string; firstDay: string; lastDay: string })[]
  /** The lines, by day; at most 5,000 (`truncated` when there were more — the sums count them all). */
  lines: ErpPlanLine[]
  truncated: boolean
  /** Not met and planned before the span (and before today), up to a year back: what the span inherits. */
  carried: { lines: number; remainingQty: number; remainingKg: number }
}
