// ============================================================================
// §14 — Permissions. What a person may open (a screen) and do (an action) is
// a set of permissions:
//
//   • each role has its set, which administrators can change (the defaults
//     below are where a new installation starts);
//   • a person can be given a permission their role lacks, or have one of
//     their role's taken away (an override, kept per person);
//   • ADMIN+ — the AI assistant's owner, one account — holds every
//     permission, always; nobody else can change that account, its role, its
//     permissions, its password, or remove it.
//
// A screen permission is enforced by the server on every endpoint that
// screen reads, not only by hiding it: a person without it cannot reach its
// data by another way. The server reads a person's permissions again on
// every request, so a change takes effect at once.
//
// Ids are stored in the database (permissions, role_permissions,
// user_permissions): adding one needs a migration that inserts it too.
// ============================================================================

import { PLANNING_ON } from './planningSwitch'
import type { Role } from './types'

/** The permissions, by id. Screens first, in the order of the bar. */
export const PERMISSION_IDS = [
  // ---- Screens -----------------------------------------------------------------
  'view-inspections',
  'view-history',
  'view-order-sheet',
  'view-dashboard',
  'view-planning',
  'view-3d',
  'view-mtc',
  'view-concessions',
  'view-ncr',
  'view-customer-complaints',
  'view-lab',
  'view-calibration',
  'view-suppliers',
  'view-outsource',
  'view-receiving',
  'view-coil-search',
  'use-chat',
  'manage-configuration',
  'import-data',
  'manage-users',
  'view-audit-log',
  'manage-notices',
  'view-release-notes',
  // ---- Inspections -----------------------------------------------------------------
  'record-inspection',
  'edit-open-session',
  'edit-closed-session',
  'decide-holds',
  'view-all-sessions',
  'delete-session',
  'delete-sample',
  'delete-note',
  // ---- Records and reports ---------------------------------------------------------
  'issue-forms',
  'create-custom-sheet',
  'export-records',
  'record-concession',
  'delete-concession',
  'record-ncr',
  'record-customer-complaint',
  'delete-ncr',
  'delete-customer-complaint',
  'record-lab-test',
  'manage-lab-setup',
  'record-calibration',
  'manage-calibration-setup',
  'record-slitting',
  'record-scrap',
  'edit-scrap',
  'view-inspector-ranking',
  'view-all-follow-ups',
  'purge-audit-logs',
  // ---- Communication -------------------------------------------------------------
  'read-notices',
  'manage-chat',
  // ---- Planning (§25) --------------------------------------------------------------
  'edit-planning',
  'publish-plan',
  'manage-planning-setup',
  // ---- Receiving (§27) -------------------------------------------------------------
  'create-delivery-note',
  'manage-purchase-orders',
  'decide-receiving',
  'manage-receiving-setup',
  // ---- Suppliers (§28) -------------------------------------------------------------
  'record-supplier-evaluation',
  'manage-suppliers-setup',
  // ---- Outsource inspection (§31) -------------------------------------------------
  'record-outsource',
  'manage-outsource',
  // ---- 3D (§30) -------------------------------------------------------------------
  'record-3d',
  'record-3d-site-notes',
  'manage-3d-setup',
] as const

export type Permission = (typeof PERMISSION_IDS)[number]

export const isPermission = (v: unknown): v is Permission => typeof v === 'string' && (PERMISSION_IDS as readonly string[]).includes(v)

export type PermissionGroup = 'screens' | 'inspections' | 'records' | 'communication' | 'planning' | 'receiving' | 'suppliers' | 'threeD'

export const PERMISSION_GROUPS: readonly { id: PermissionGroup; name: string }[] = [
  { id: 'screens', name: 'Screens' },
  { id: 'inspections', name: 'Inspections' },
  { id: 'records', name: 'Records and reports' },
  { id: 'communication', name: 'Communication' },
  { id: 'planning', name: 'Planning' },
  { id: 'receiving', name: 'Receiving' },
  { id: 'suppliers', name: 'Suppliers' },
  { id: 'threeD', name: '3D' },
]

export interface PermissionInfo {
  id: Permission
  group: PermissionGroup
  /** A screen opens a page or tab; an action is something done on one. */
  kind: 'screen' | 'action'
  name: string
  /** What it allows, in a sentence. */
  help: string
  /** A screen this action is done on: without it, the action cannot be reached. */
  needs?: Permission
}

export const PERMISSIONS: readonly PermissionInfo[] = [
  { id: 'view-inspections', group: 'screens', kind: 'screen', name: 'Inspections', help: 'The board of sessions in progress, with their samples and holds.' },
  { id: 'view-history', group: 'screens', kind: 'screen', name: 'History', help: 'Every session, PDI and scrap record, with their samples, measurements, defects and photos.' },
  { id: 'view-order-sheet', group: 'screens', kind: 'screen', name: 'Access', help: 'The ERP’s order sheet as a table.' },
  { id: 'view-dashboard', group: 'screens', kind: 'screen', name: 'Dashboard', help: 'The quality KPIs, trends and insights.' },
  PLANNING_ON
    ? {
        id: 'view-planning',
        group: 'screens',
        kind: 'screen',
        name: 'Planning',
        help: 'The planning tab (a trial): the factories’ map, the automatic plan, the plans and scenarios, load, lateness, material, plan against actual and what the data lacks; and the order sheet’s changes (Administration → Order changes). Read only.',
      }
    : {
        id: 'view-planning',
        group: 'screens',
        kind: 'screen',
        name: 'Order changes',
        help: 'What each upload of the order sheet and each Access sync changed: who, when, field by field (Administration → Order changes). Read only.',
      },
  {
    id: 'view-3d',
    group: 'screens',
    kind: 'screen',
    name: '3D',
    help: 'The 3D tab (a trial): the parts as 3D models with their dimensions placed on them, the pieces measured against them, and the sites’ racking in 3D with the inspection notes and their photos pinned on it.',
  },
  { id: 'view-mtc', group: 'screens', kind: 'screen', name: 'MTC', help: 'The coil, welding wire and mesh wire registers. Uploading certificates is set in the AI settings.' },
  { id: 'view-concessions', group: 'screens', kind: 'screen', name: 'Concessions', help: 'The concessions register, including the email screenshots attached to each record.' },
  { id: 'view-ncr', group: 'screens', kind: 'screen', name: 'NCR', help: 'Non-conformity reports, corrective actions and their effectiveness.' },
  { id: 'view-customer-complaints', group: 'screens', kind: 'screen', name: 'Customer Complaints', help: 'Customer complaints, product details and supporting photos.' },
  { id: 'view-lab', group: 'screens', kind: 'screen', name: 'Lab', help: 'The tensile testing machine’s log and the material testing reports of coils, bolts and wire, with the curves.' },
  { id: 'view-calibration', group: 'screens', kind: 'screen', name: 'Calibration', help: 'The calibration plan of the measuring instruments, their certificates (and the outside laboratories’ PDFs) and the scrapped instruments.' },
  {
    id: 'view-suppliers',
    group: 'screens',
    kind: 'screen',
    name: 'Suppliers',
    help: 'The suppliers’ evaluation: their details, pre-assessment questionnaires (with the evidence they sent), audit checklists (with the photos taken on site) and periodic ratings, with each grade.',
  },
  {
    id: 'view-outsource',
    group: 'screens',
    kind: 'screen',
    name: 'Outsource inspection',
    help: 'The projects done at outside suppliers: their items (drawing, version, quantity; open, hold or closed) and every inspection visit with its process, the pieces accepted, rejected, held or under concession, its files and photos.',
  },
  {
    id: 'view-receiving',
    group: 'screens',
    kind: 'screen',
    name: 'Receiving',
    help: 'Incoming deliveries: the delivery notes sent by the warehouse, their quality decisions (accepted, rejected, hold), the purchase orders and the delivered coils against their MTC.',
  },
  { id: 'view-coil-search', group: 'screens', kind: 'screen', name: 'Coil search', help: 'A coil’s samples, orders and customers.' },
  { id: 'use-chat', group: 'screens', kind: 'screen', name: 'Chat', help: 'Read and write in the team chat.' },
  {
    id: 'manage-configuration',
    group: 'screens',
    kind: 'screen',
    name: 'Configuration',
    help: 'Machines, item dimensions, reference images, machine defects, grade mappings, PT consumables, work instructions, KPI targets and the dashboard’s layout.',
  },
  { id: 'import-data', group: 'screens', kind: 'screen', name: 'Data import', help: 'Import production orders, coils and the production record; clear orders; the Access sync.' },
  { id: 'manage-users', group: 'screens', kind: 'screen', name: 'Users and permissions', help: 'Add, change and remove accounts; set what each role and each person may open and do.' },
  { id: 'view-audit-log', group: 'screens', kind: 'screen', name: 'Audit log', help: 'Who changed what, and when.' },
  { id: 'manage-notices', group: 'screens', kind: 'screen', name: 'Notices', help: 'Write notices, choose who receives them, withdraw them, and see who acknowledged.' },
  { id: 'view-release-notes', group: 'screens', kind: 'screen', name: 'What’s new', help: 'The application’s release notes.' },

  { id: 'record-inspection', group: 'inspections', kind: 'action', name: 'Record inspections', help: 'Start sessions, record samples and photos, and make PDIs.' },
  { id: 'edit-open-session', group: 'inspections', kind: 'action', name: 'Correct open sessions', help: 'Correct anyone’s samples and quantities while the session is open.' },
  { id: 'edit-closed-session', group: 'inspections', kind: 'action', name: 'Correct and reopen closed sessions', help: 'Correct samples and quantities after closing, and reopen a session.' },
  { id: 'decide-holds', group: 'inspections', kind: 'action', name: 'Decide Holds', help: 'Give a defect on Hold its decision (repair, reject, scrap, use in another order, accept with concession) — split line by line when its pieces went different ways — in open and closed sessions alike.' },
  { id: 'view-all-sessions', group: 'inspections', kind: 'action', name: 'Discard anyone’s empty session', help: 'Discard a session with no samples that someone else started.' },
  { id: 'delete-session', group: 'inspections', kind: 'action', name: 'Delete sessions', help: 'Mark a session deleted, from History.', needs: 'view-history' },
  { id: 'delete-sample', group: 'inspections', kind: 'action', name: 'Delete samples', help: 'Mark a sample deleted.' },
  { id: 'delete-note', group: 'inspections', kind: 'action', name: 'Delete order notes', help: 'Mark a note on an order deleted.' },

  { id: 'issue-forms', group: 'records', kind: 'action', name: 'Edit and issue forms', help: 'Change a form before printing, issue it, and open and print again every form that was issued. The records themselves are not changed.', needs: 'view-history' },
  { id: 'create-custom-sheet', group: 'records', kind: 'action', name: 'Create personal sheets', help: 'Save non-standard inspection sheet templates.', needs: 'view-history' },
  { id: 'export-records', group: 'records', kind: 'action', name: 'Export to Excel', help: 'Export History’s sessions, samples, measurements, defects and PDIs.', needs: 'view-history' },
  { id: 'record-concession', group: 'records', kind: 'action', name: 'Record concessions', help: 'Record a concession and attach email screenshots, correct a saved one; add concession categories.', needs: 'view-concessions' },
  { id: 'delete-concession', group: 'records', kind: 'action', name: 'Delete concessions', help: 'Mark a concession deleted (it stays in the audit log).', needs: 'view-concessions' },
  { id: 'record-ncr', group: 'records', kind: 'action', name: 'Record and update NCRs', help: 'Create non-conformity reports and update their corrective-action follow-up.', needs: 'view-ncr' },
  { id: 'record-customer-complaint', group: 'records', kind: 'action', name: 'Record and update complaints', help: 'Create and update customer complaints and their evidence.', needs: 'view-customer-complaints' },
  { id: 'delete-ncr', group: 'records', kind: 'action', name: 'Delete NCRs', help: 'Mark an NCR deleted (it stays in the audit log).', needs: 'view-ncr' },
  { id: 'delete-customer-complaint', group: 'records', kind: 'action', name: 'Delete complaints', help: 'Mark a customer complaint deleted, and with it, when asked, the external NCR it raised.', needs: 'view-customer-complaints' },
  { id: 'record-lab-test', group: 'records', kind: 'action', name: 'Record lab tests', help: 'Record and correct material testing reports: results, hardness, the supplier certificate’s values and the curve.', needs: 'view-lab' },
  { id: 'manage-lab-setup', group: 'records', kind: 'action', name: 'Lab setup', help: 'The lab’s grades and their limits, its lists (thicknesses, sizes, indenters, scales, machines), importing the machine log and deleting a test.', needs: 'view-lab' },
  { id: 'record-calibration', group: 'records', kind: 'action', name: 'Record calibrations', help: 'Add and correct instruments, record their calibration certificates (attaching an outside laboratory’s PDF) and scrap an instrument.', needs: 'view-calibration' },
  {
    id: 'manage-calibration-setup',
    group: 'records',
    kind: 'action',
    name: 'Calibration setup',
    help: 'The categories (code prefix, interval, certificate template and reference) and departments, importing the old workbooks, restoring a scrapped instrument and deleting an instrument or a certificate.',
    needs: 'view-calibration',
  },
  { id: 'record-slitting', group: 'records', kind: 'action', name: 'Record slitting', help: 'Record a coil’s slitting on the MTC tab — the day and the strips’ widths — and take one back.', needs: 'view-mtc' },
  { id: 'record-scrap', group: 'records', kind: 'action', name: 'Record scrap', help: 'Record scrap from Inspections with its weight and the photos of its card and box; correct or delete one’s own records; add scrap types.', needs: 'view-inspections' },
  { id: 'edit-scrap', group: 'records', kind: 'action', name: 'Correct anyone’s scrap', help: 'Correct or delete any scrap record, from History.', needs: 'view-history' },
  { id: 'view-inspector-ranking', group: 'records', kind: 'action', name: 'Inspectors’ ranking', help: 'The dashboard’s Inspectors tab: how each inspector is scored and placed.', needs: 'view-dashboard' },
  { id: 'view-all-follow-ups', group: 'records', kind: 'action', name: 'Everyone’s follow-ups', help: 'See and reassign every follow-up, not only one’s own.' },
  { id: 'purge-audit-logs', group: 'records', kind: 'action', name: 'Purge the audit log', help: 'Remove old entries from the audit log.', needs: 'view-audit-log' },

  { id: 'read-notices', group: 'communication', kind: 'action', name: 'Receive notices', help: 'Notices under the megaphone at the top, and those shown on the way into an inspection.' },
  { id: 'manage-chat', group: 'communication', kind: 'action', name: 'Chat groups', help: 'Create chat groups, rename or remove conversations, and remove messages in groups.', needs: 'use-chat' },

  { id: 'edit-planning', group: 'planning', kind: 'action', name: 'Make plans and scenarios', help: 'Make, change, archive and delete draft plans and what-if scenarios (one’s own, and others’).', needs: 'view-planning' },
  { id: 'publish-plan', group: 'planning', kind: 'action', name: 'Publish the plan', help: 'Make a plan or a scenario the factory’s published plan, the one the floor and plan-against-actual follow.', needs: 'view-planning' },
  {
    id: 'manage-planning-setup',
    group: 'planning',
    kind: 'action',
    name: 'Planning setup',
    help: 'The calendar’s holidays, each machine’s hours and pace, the planning settings and the factories’ map.',
    needs: 'view-planning',
  },

  { id: 'create-delivery-note', group: 'receiving', kind: 'action', name: 'Send delivery notes', help: 'The warehouse: send what arrived on a PO to quality receiving (with its coils), correct it until QC decides, then print and close it.', needs: 'view-receiving' },
  { id: 'manage-purchase-orders', group: 'receiving', kind: 'action', name: 'Purchase orders', help: 'Add, correct and import the purchase orders and their lines that deliveries are received against.', needs: 'view-receiving' },
  { id: 'decide-receiving', group: 'receiving', kind: 'action', name: 'Decide deliveries', help: 'Quality receiving: accept, reject (why, with photos) or hold each line of a delivery note, and record its coils. Hears of every new delivery note.', needs: 'view-receiving' },
  { id: 'manage-receiving-setup', group: 'receiving', kind: 'action', name: 'Receiving setup', help: 'The factories, hold reasons and units lists; reopen a closed delivery note; delete a delivery note or a PO.', needs: 'view-receiving' },

  {
    id: 'record-supplier-evaluation',
    group: 'suppliers',
    kind: 'action',
    name: 'Evaluate suppliers',
    help: 'Add and correct suppliers, send a pre-assessment link and evaluate the answers, fill an audit checklist on site with its photos, and record the periodic ratings.',
    needs: 'view-suppliers',
  },
  {
    id: 'manage-suppliers-setup',
    group: 'suppliers',
    kind: 'action',
    name: 'Suppliers setup',
    help: 'Reopen a completed evaluation, delete a supplier, an evaluation or a rating, and import the periodic ratings’ workbook.',
    needs: 'view-suppliers',
  },
  {
    id: 'record-outsource',
    group: 'suppliers',
    kind: 'action',
    name: 'Record outsource inspections',
    help: 'Add and correct outsource projects and their items, open, hold or close an item, and record each inspection visit with its counts, files and photos.',
    needs: 'view-outsource',
  },
  {
    id: 'manage-outsource',
    group: 'suppliers',
    kind: 'action',
    name: 'Delete outsource records',
    help: 'Delete an outsource project, an item or an inspection visit (kept in the audit log).',
    needs: 'view-outsource',
  },

  { id: 'record-3d', group: 'threeD', kind: 'action', name: 'Measure pieces', help: 'Start a piece on a 3D part, enter and correct its actual readings, finish it and reopen it.', needs: 'view-3d' },
  {
    id: 'record-3d-site-notes',
    group: 'threeD',
    kind: 'action',
    name: 'Site inspection notes',
    help: 'Pin a note or a defect, with its photos, on a site’s 3D model, correct and delete one’s own, and close or reopen any of them.',
    needs: 'view-3d',
  },
  {
    id: 'manage-3d-setup',
    group: 'threeD',
    kind: 'action',
    name: '3D setup',
    help: 'Define the 3D parts: the model’s sizes, the dimensions with their nominals and tolerances and where each sits on the model; delete a part or a measured piece; correct or delete anyone’s site note.',
    needs: 'view-3d',
  },
]

export const PERMISSION_INFO: Record<Permission, PermissionInfo> = Object.fromEntries(PERMISSIONS.map((p) => [p.id, p])) as Record<Permission, PermissionInfo>

/**
 * The permissions the Users screens list: while Planning is closed (planningSwitch.ts), without the actions inside it.
 * Whoever holds one keeps it, for the day it opens again.
 */
export const LISTED_PERMISSIONS: readonly PermissionInfo[] = PERMISSIONS.filter((p) => PLANNING_ON || p.group !== 'planning')

/** The groups those fall under, in order. */
export const LISTED_PERMISSION_GROUPS = PERMISSION_GROUPS.filter((g) => LISTED_PERMISSIONS.some((p) => p.group === g.id))

/**
 * Where each role starts, on a new installation; administrators change them
 * under Users → Roles. The migration that made the tables seeded these.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  // Reads what the floor produces; writes nothing, hears nothing.
  viewer: ['view-inspections', 'view-history', 'view-order-sheet', 'view-dashboard', 'view-mtc', 'view-all-sessions'],
  // §27 — the store: receives against the POs, sends what came to quality, closes what quality decided.
  warehouse: ['view-receiving', 'create-delivery-note', 'manage-purchase-orders'],
  inspector: ['view-inspections', 'view-history', 'view-mtc', 'view-lab', 'view-calibration', 'view-outsource', 'view-receiving', 'view-coil-search', 'use-chat', 'record-inspection', 'edit-open-session', 'decide-holds', 'record-slitting', 'record-scrap', 'read-notices', 'record-outsource'],
  supervisor: [
    'view-inspections',
    'view-history',
    'view-order-sheet',
    'view-mtc',
    'view-lab',
    'view-calibration',
    'view-suppliers',
    'view-outsource',
    'view-receiving',
    'view-coil-search',
    'use-chat',
    'view-audit-log',
    'record-inspection',
    'edit-open-session',
    'edit-closed-session',
    'decide-holds',
    'view-all-sessions',
    'create-custom-sheet',
    'export-records',
    'record-lab-test',
    'record-calibration',
    'record-slitting',
    'record-scrap',
    'edit-scrap',
    'view-all-follow-ups',
    'read-notices',
    'decide-receiving',
    'manage-receiving-setup',
    'record-supplier-evaluation',
    'record-outsource',
  ],
  admin: PERMISSION_IDS,
}

/** The account above the roles: the AI assistant's owner. */
export const ADMIN_PLUS = 'ADMIN+'

/** A person's own difference from their role: a permission given (true) or taken away (false). */
export interface PermissionOverride {
  permission: Permission
  granted: boolean
}

/** What a person holds: their role's set, with their overrides; ADMIN+ holds everything. */
export function effectivePermissions(rolePermissions: readonly Permission[], overrides: readonly PermissionOverride[], adminPlus = false): Permission[] {
  if (adminPlus) return [...PERMISSION_IDS]
  const held = new Set<Permission>(rolePermissions)
  for (const o of overrides) {
    if (o.granted) held.add(o.permission)
    else held.delete(o.permission)
  }
  return PERMISSION_IDS.filter((p) => held.has(p))
}

/**
 * The overrides that make `wanted` out of a role's set: only the
 * differences, so a person follows later changes to their role in every
 * other permission.
 */
export function overridesFor(rolePermissions: readonly Permission[], wanted: readonly Permission[]): PermissionOverride[] {
  const role = new Set(rolePermissions)
  const want = new Set(wanted)
  return PERMISSION_IDS.flatMap((p): PermissionOverride[] => {
    if (want.has(p) && !role.has(p)) return [{ permission: p, granted: true }]
    if (!want.has(p) && role.has(p)) return [{ permission: p, granted: false }]
    return []
  })
}

/** Whether a set of permissions — a person's, as the server or the client holds it — includes one. */
export function can(held: ReadonlySet<Permission> | readonly Permission[] | null | undefined, permission: Permission): boolean {
  if (!held) return false
  return Array.isArray(held) ? held.includes(permission) : (held as ReadonlySet<Permission>).has(permission)
}

/** The permissions in `wanted` that `editor` does not hold: one cannot give what one does not have. */
export function permissionsBeyond(editor: readonly Permission[], wanted: readonly Permission[]): Permission[] {
  const held = new Set(editor)
  return PERMISSION_IDS.filter((p) => wanted.includes(p) && !held.has(p))
}

/** The screens' paths, in the bar's order, for the first one a person may open. */
export const SCREEN_PATHS: readonly { permission: Permission; path: string }[] = [
  { permission: 'view-inspections', path: '/' },
  { permission: 'view-history', path: '/history' },
  { permission: 'view-order-sheet', path: '/access' },
  { permission: 'view-dashboard', path: '/dashboard' },
  { permission: 'view-planning', path: PLANNING_ON ? '/planning' : '/admin/order-changes' },
  { permission: 'view-3d', path: '/3d' },
  { permission: 'view-mtc', path: '/qa/mtc' },
  { permission: 'view-concessions', path: '/concessions' },
  { permission: 'view-ncr', path: '/qa/ncr' },
  { permission: 'view-customer-complaints', path: '/qa/customer-complaints' },
  { permission: 'view-lab', path: '/lab' },
  { permission: 'view-calibration', path: '/qa/calibration' },
  { permission: 'view-suppliers', path: '/qa/suppliers' },
  { permission: 'view-outsource', path: '/qa/outsource' },
  { permission: 'view-receiving', path: '/qa/receiving' },
  { permission: 'view-coil-search', path: '/coils' },
  { permission: 'use-chat', path: '/chat' },
  { permission: 'manage-configuration', path: '/admin/configuration' },
  { permission: 'import-data', path: '/admin/import' },
  { permission: 'manage-users', path: '/admin/users' },
  { permission: 'view-audit-log', path: '/admin/audit' },
  { permission: 'manage-notices', path: '/notices' },
  { permission: 'view-release-notes', path: '/admin/whats-new' },
]

/** Where a person lands: the first screen they may open, or null when they may open none. */
export function homePath(held: readonly Permission[]): string | null {
  return SCREEN_PATHS.find((s) => held.includes(s.permission))?.path ?? null
}

// ---- The API ------------------------------------------------------------------

/** GET /api/users/roles — each role's set, and which roles the asker may change. */
export interface RolePermissionsResponse {
  roles: Record<Role, Permission[]>
  /** The admin role's set is changed by ADMIN+ alone. */
  editable: Role[]
}

/** PUT /api/users/roles/:role */
export interface RolePermissionsRequest {
  permissions: Permission[]
}

/** PUT /api/users/:id/permissions — the person's overrides, all of them (a full replacement). */
export interface UserPermissionsRequest {
  overrides: PermissionOverride[]
}
