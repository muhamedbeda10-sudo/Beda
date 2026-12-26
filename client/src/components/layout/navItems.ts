// The app's sections: the work an inspector does, the inspector's tools, and
// administration behind the gear. Each is shown only to someone who may open
// it (§14: their role's permissions with their own overrides — the server
// refuses the screen's data to anyone else), or, for the AI assistant's
// settings, to the one person who owns the assistant. Automations (§21) open from the assistant's header, and
// follow-ups (§21) from the bell, and notices (§16) from their own button beside it: none is a tab here. Shared reports —
// the saved reports shared with a person — is always a tab for inspectors,
// and for anyone else once a report is shared with them.

import { Box, ChartGantt, ClipboardCheck, FileChartColumn, FileClock, FileText, FlaskConical, History, LayoutDashboard, Printer, ScrollText, Search, ShieldCheck, SlidersHorizontal, Sparkles, Table2, UploadCloud, Users, Zap } from 'lucide-react'
import { can, type Permission } from '@qc/shared/permissions'
import { PLANNING_ON } from '@qc/shared/planningSwitch'
import type { Role } from '@qc/shared/types'

export interface NavItem {
  to: string
  label: string
  icon: typeof ClipboardCheck
  end?: boolean
  needs?: Permission
  /** Shown to whoever holds any one of these: a tab over several screens (QA), each with its own permission. */
  needsAny?: readonly Permission[]
  /** §20 — for the AI assistant's owner alone, whatever the role; to anyone else the entry does not exist. */
  aiOwner?: boolean
  /** One line shown under the label in the administration menu. */
  hint?: string
  /** Always for inspectors; also for anyone with a shared report (shared/reportShares.ts). */
  sharedReports?: boolean
}

/** The work an inspector does: centred in the bar on a desktop, in the menu on a tablet or phone. */
export const NAV: NavItem[] = [
  { to: '/access', label: 'Access', icon: Table2, needs: 'view-order-sheet' },
  { to: '/', label: 'Inspections', icon: ClipboardCheck, end: true, needs: 'view-inspections' },
  { to: '/history', label: 'History', icon: History, needs: 'view-history' },
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, needs: 'view-dashboard' },
  { to: '/concessions', label: 'Concessions', icon: FileText, needs: 'view-concessions' },
  // The quality registers, under one tab; each is a part inside it (pages/QaPage's QA_PARTS) for whoever may open it.
  // MTC among them: uploading a mill test certificate into its registers is set in the AI settings (ai_access.mtc).
  // Receiving (§27), Calibration and Suppliers (§28) too: the warehouse, holding Receiving alone, sees QA with that one part.
  { to: '/qa', label: 'QA', icon: ShieldCheck, needsAny: ['view-customer-complaints', 'view-ncr', 'view-mtc', 'view-receiving', 'view-suppliers', 'view-outsource', 'view-calibration'] },
  // §26 — the tensile testing machine's log and the material testing reports of what comes in.
  { to: '/lab', label: 'Lab', icon: FlaskConical, needs: 'view-lab' },
  // Inspectors always have a place to find reports; other roles see it once one is shared with them.
  // The inspection record on the factory's controlled forms (pages/SheetsPage), printed or exported.
  { to: '/sheets', label: 'Reports', icon: Printer, needs: 'view-history' },
  { to: '/reports', label: 'Shared reports', icon: FileChartColumn, sharedReports: true },
]

/**
 * §25 — Planning, a trial: a pill of its own beside the tabs (and its own entry in the menu), marked Trial, so it
 * reads as the module on trial it is rather than one of the work's tabs. Its parts are icons inside it. Shown only
 * while the module is open (shared/planningSwitch.ts): TRIALS_NAV.
 */
export const PLANNING_NAV: NavItem = { to: '/planning', label: 'Planning', icon: ChartGantt, needs: 'view-planning' }

/** §30 — 3D, a trial too: its own pill beside Planning's, marked Trial. It keeps its own records. */
export const THREE_D_NAV: NavItem = { to: '/3d', label: '3D', icon: Box, needs: 'view-3d' }

/**
 * Energy, a trial too: the factory's electricity from its meters in TedEn CP, read through a read-only proxy. For
 * whoever may open the dashboard, as the factory's other figures are.
 */
export const ENERGY_NAV: NavItem = { to: '/energy', label: 'Energy', icon: Zap, needs: 'view-dashboard' }

/** The modules on trial that are open, in their order on the bar. */
export const TRIALS_NAV: NavItem[] = [...(PLANNING_ON ? [PLANNING_NAV] : []), THREE_D_NAV, ENERGY_NAV]

/** What each trial's mark says when pointed at. */
export const TRIAL_NOTE: Record<string, string> = {
  '/planning': 'A trial: it reads the order sheet, the production record and the inspections, and changes none of them',
  '/energy': 'A trial: the factory’s electricity, read from its meters in TedEn CP. It reads TedEn and changes nothing',
  '/3d': 'A trial: parts in 3D with their dimensions and the pieces measured on them, and the sites’ racking in 3D with its inspection notes. It keeps its own records and changes nothing in the inspections',
}

/**
 * The tools an inspector opens from the board (its Coil search and New PDI
 * buttons), named again in the menu: on a tablet or phone the menu is where
 * someone looks for a place to go, and a button on one page is easy to miss.
 */
export const TOOLS_NAV: NavItem[] = [
  { to: '/coils', label: 'Coil search', icon: Search, needs: 'view-coil-search' },
  { to: '/pdi', label: 'New PDI', icon: FileText, needs: 'record-inspection' },
]

/** Administration, behind the gear. */
export const ADMIN_NAV: NavItem[] = [
  { to: '/admin/configuration', label: 'Configuration', icon: SlidersHorizontal, needs: 'manage-configuration', hint: 'Machines, items, defects, grades' },
  { to: '/admin/import', label: 'Data import', icon: UploadCloud, needs: 'import-data', hint: 'Production orders and coils' },
  // §7.7.2 — under the permission it had as a part of Planning, open or closed.
  { to: '/admin/order-changes', label: 'Order changes', icon: FileClock, needs: 'view-planning', hint: 'What each upload and sync changed' },
  { to: '/admin/users', label: 'Users', icon: Users, needs: 'manage-users', hint: 'Accounts, roles and permissions' },
  { to: '/admin/audit', label: 'Audit log', icon: ScrollText, needs: 'view-audit-log', hint: 'Who changed what, and when' },
  { to: '/admin/whats-new', label: "What's new", icon: Sparkles, needs: 'view-release-notes', hint: 'Every update, newest first' },
]

/**
 * The entries this person sees: by their permissions, the AI assistant's settings only for its owner, and Reports
 * for inspectors even before the first report is shared, and for other roles while one is shared with them.
 */
export function visibleNav(items: readonly NavItem[], permissions: readonly Permission[], aiOwner: boolean, sharedReports = false, role?: Role): NavItem[] {
  return items.filter((n) =>
    n.aiOwner ? aiOwner : n.sharedReports ? sharedReports || role === 'inspector' : n.needsAny ? n.needsAny.some((p) => can(permissions, p)) : !n.needs || can(permissions, n.needs),
  )
}
