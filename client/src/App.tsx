import { useEffect, useState } from 'react'
import { Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { AppShell } from '@/components/layout/AppShell'
import { NEWER_VERSION_WAIT_MS, lookForNewerVersion } from '@/lib/unknownRoute'
import { Brand } from '@/components/brand/Brand'
import { InspectionsPage } from '@/pages/InspectionsPage'
import { WizardPage } from '@/pages/WizardPage'
import { HistoryPage } from '@/pages/HistoryPage'
import { AccessPage } from '@/pages/AccessPage'
import { DashboardPage } from '@/pages/DashboardPage'
import { ChatPage } from '@/pages/ChatPage'
import { CoilSearchPage } from '@/pages/CoilSearchPage'
import { PDIPage } from '@/pages/PDIPage'
import { LoginPage } from '@/pages/LoginPage'
import { ConfigurationPage } from '@/pages/admin/ConfigurationPage'
import { DataImportPage } from '@/pages/admin/DataImportPage'
import { UsersPage } from '@/pages/admin/UsersPage'
import { AuditPage } from '@/pages/admin/AuditPage'
import { PlanningClosedPage } from '@/pages/PlanningClosedPage'
import { NoticesPage } from '@/pages/NoticesPage'
import { WhatsNewPage } from '@/pages/admin/WhatsNewPage'
import { ErrorBoundary, LoadFailed } from '@/components/ui/ErrorBoundary'
import { useAuth } from '@/store/AuthContext'
import { useAiMe } from '@/services/queries'
import { useAi } from '@/components/ai/AiAssistantProvider'
import { AiAddress } from '@/components/ai/AiAddress'
import { PLANNING_ON } from '@qc/shared/planningSwitch'
import { homePath, type Permission } from '@qc/shared/permissions'
import { ncrResponseToken, portalToken } from '@/lib/portal'
import { lazy, Suspense, type ReactElement } from 'react'
import { usePushBridge } from '@/lib/push'
import { useSharedReportsStatus } from '@/services/reportShares'

// §20 — the assistant's settings are its owner's alone: fetched when first opened, in nobody else's bundle.
// §20 — the assistant's full page, for the people given it: fetched when first opened, like its panel.
// §21 — automations: their pages for the few who may create them, a delivered report for whoever it went to.
// §28 — the supplier portal opens without an account: its own small page, outside the app's shell.
const NcrResponsePage = lazy(() => import('@/pages/NcrResponsePage').then((m) => ({ default: m.NcrResponsePage })))
const SupplierPortalPage = lazy(() => import('@/pages/SupplierPortalPage').then((m) => ({ default: m.SupplierPortalPage })))
const AutomationsPage = lazy(() => import('@/pages/AutomationsPage').then((m) => ({ default: m.AutomationsPage })))
const AutomationPage = lazy(() => import('@/pages/AutomationPage').then((m) => ({ default: m.AutomationPage })))
const AutomationDeliveryPage = lazy(() => import('@/pages/AutomationDeliveryPage').then((m) => ({ default: m.AutomationDeliveryPage })))
// §21 — follow-ups: the list and, over it, the one opened (/follow-ups/<id>); the server says whose each person sees.
const FollowUpsPage = lazy(() => import('@/pages/FollowUpsPage').then((m) => ({ default: m.FollowUpsPage })))
const TasksPage = lazy(() => import('@/pages/TasksPage').then((m) => ({ default: m.TasksPage })))
const TaskPage = lazy(() => import('@/pages/TaskPage').then((m) => ({ default: m.TaskPage })))
const PlaybookPage = lazy(() => import('@/pages/PlaybookPage').then((m) => ({ default: m.PlaybookPage })))
const SavedTablesPage = lazy(() => import('@/pages/SavedTablesPage').then((m) => ({ default: m.SavedTablesPage })))
const ReportStylesPage = lazy(() => import('@/pages/ReportStylesPage').then((m) => ({ default: m.ReportStylesPage })))
// The saved reports shared with a person, the assistant or not: the server says which, and answers 404 for any other.
const ReportsPage = lazy(() => import('@/pages/ReportsPage').then((m) => ({ default: m.ReportsPage })))
const SheetsPage = lazy(() => import('@/pages/SheetsPage').then((m) => ({ default: m.SheetsPage })))
const OrderChangesPage = lazy(() => import('@/pages/admin/OrderChangesPage').then((m) => ({ default: m.OrderChangesPage })))
// §25 — planning, a trial: its own bundle, for the people given the screen.
const PlanningPage = lazy(() => import('@/pages/PlanningPage').then((m) => ({ default: m.PlanningPage })))
// §30 — 3D, a trial: its own bundle (the 3D library with it), fetched when the tab is first opened.
const ThreeDPage = lazy(() => import('@/pages/ThreeDPage').then((m) => ({ default: m.ThreeDPage })))
// Energy, a trial: the factory's meters in TedEn CP, read through a proxy; its own bundle, fetched when first opened.
const EnergyPage = lazy(() => import('@/pages/EnergyPage').then((m) => ({ default: m.EnergyPage })))
const ConcessionsPage = lazy(() => import('@/pages/ConcessionsPage').then((m) => ({ default: m.ConcessionsPage })))
// The quality registers (Customer Complaints, NCR, MTC…) as parts of one QA tab, each to whoever may open it.
const QaPage = lazy(() => import('@/pages/QaPage').then((m) => ({ default: m.QaPage })))
const LabPage = lazy(() => import('@/pages/LabPage').then((m) => ({ default: m.LabPage })))

/** An address of a QA part from before it moved under QA: the same place inside QA, the rest of the path kept. */
function ToQa({ part }: { part: string }) {
  const rest = useParams()['*']
  return <Navigate to={`/qa/${part}${rest ? `/${rest}` : ''}`} replace />
}

/** A page the person may not open (§14) sends them home; the API refuses its data anyway. */
function Only({ cap, children }: { cap: Permission; children: ReactElement }) {
  const { can } = useAuth()
  return can(cap) ? children : <Navigate to="/" replace />
}

/**
 * Home: the Inspections board for those who may open it; anyone else, to the
 * first screen they may open (§14), or to Reports for inspectors and report recipients; and
 * someone with none of those is told so.
 */
function Home() {
  const { can, permissions, role } = useAuth()
  // Asked by the shell for its menu already: read here, not asked twice.
  const shared = useSharedReportsStatus(true)
  if (can('view-inspections')) return <InspectionsPage />
  const home = homePath(permissions)
  if (home && home !== '/') return <Navigate to={home} replace />
  if (role === 'inspector' || shared.data?.any) return <Navigate to="/reports" replace />
  if (shared.isPending) return <PageLoading />
  return (
    <p className="mx-auto max-w-md py-16 text-center text-sm text-muted">
      You have no screens to open yet. Ask an administrator to give you the ones you need.
    </p>
  )
}

/**
 * §20 — the AI assistant's settings, for the one person who owns it (/ai/me
 * says who), whatever their role. Anyone else is sent home as from an address
 * that does not exist — the server answers them 404 as well.
 */
function OnlyAiOwner({ children }: { children: ReactElement }) {
  const { data, isError } = useAiMe()
  if (data) return data.owner ? children : <Navigate to="/" replace />
  return isError ? <LoadFailed what="This page" /> : <PageLoading />
}

/**
 * §20 — the assistant's pages (its addresses, which open its popup; the
 * Playbook), for the people the owner gave it to (/ai/me says who), whatever
 * their role. Anyone else is sent home; someone it was taken from while the
 * page was open stays, to be told so.
 */
function OnlyAiGranted({ children }: { children: ReactElement }) {
  const { data, isError } = useAiMe()
  const { revoked } = useAi()
  if (data) return data.granted || revoked ? children : <Navigate to="/" replace />
  return isError ? <LoadFailed what="This page" /> : <PageLoading />
}

/**
 * §21 — the Automations pages, for the people who may create automations
 * (/ai/me says who: the assistant's owner, and those the owner allowed),
 * whatever their role. Anyone else is sent home — the server answers them
 * 404 as well.
 */
function OnlyAutomator({ children }: { children: ReactElement }) {
  const { data, isError } = useAiMe()
  if (data) return data.automations ? children : <Navigate to="/" replace />
  return isError ? <LoadFailed what="This page" /> : <PageLoading />
}

/** A page fetched when first opened, with a word should its file not arrive. */
function LazyPage({ what, children }: { what: string; children: ReactElement }) {
  return (
    <ErrorBoundary fallback={(error) => <LoadFailed what={what} error={error} />}>
      <Suspense fallback={<PageLoading />}>{children}</Suspense>
    </ErrorBoundary>
  )
}

/** A page still being fetched: a spinner where it will be. */
function PageLoading() {
  return (
    <p className="flex items-center justify-center gap-2 py-16 text-sm text-muted">
      <Loader2 className="h-4 w-4 animate-spin" /> Loading…
    </p>
  )
}

/** §7.7.2 — the changes' first address (/planning/changes), with the upload or the filters it names. */
function ToOrderChanges() {
  const { search } = useLocation()
  return <Navigate to={`/admin/order-changes${search}`} replace />
}

/** §24 — pushes while the app is open: the chime and a refresh; a tapped notification opens its page. */
function PushBridge({ userId }: { userId: string }) {
  usePushBridge(userId)
  return null
}

function Splash() {
  return (
    <div className="grid min-h-screen place-items-center bg-ground dark:bg-slate-950">
      <div className="flex flex-col items-center gap-4 animate-scale-in">
        <Brand size="lg" />
        <Loader2 className="h-5 w-5 animate-spin text-muted" />
      </div>
    </div>
  )
}

/**
 * An address this version does not know (lib/unknownRoute.ts): the newest version is asked for first — a link from
 * the bell or a push may name a page it added — and the page reloads into it when it takes over (main.tsx); with
 * none, or after waiting long enough, home.
 */
function UnknownAddress() {
  const [home, setHome] = useState(false)
  useEffect(() => {
    let gone = false
    let timer: number | undefined
    void (async () => {
      const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration().catch(() => undefined) : undefined
      const found = await lookForNewerVersion(registration)
      if (gone) return
      if (found === 'none') setHome(true)
      else timer = window.setTimeout(() => setHome(true), NEWER_VERSION_WAIT_MS)
    })()
    return () => {
      gone = true
      window.clearTimeout(timer)
    }
  }, [])
  if (home) return <Navigate to="/" replace />
  return (
    <div className="grid min-h-[50vh] place-items-center">
      <p className="flex items-center gap-2 text-sm text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Opening…
      </p>
    </div>
  )
}

export default function App() {
  const { ready, profile } = useAuth()
  const portal = portalToken(window.location.pathname)

  if (portal) return <LazyPage what="The questionnaire"><SupplierPortalPage token={portal} /></LazyPage>
  // §29 — an NCR answered through its link: no account either.
  const ncrToken = ncrResponseToken(window.location.pathname)
  if (ncrToken) return <LazyPage what="The NCR"><NcrResponsePage token={ncrToken} /></LazyPage>
  if (!ready) return <Splash />
  if (!profile) return <LoginPage />

  return (
    <AppShell>
      <PushBridge userId={profile.id} />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/wizard/:sessionId" element={<Only cap="record-inspection"><WizardPage /></Only>} />
        <Route path="/wizard/:sessionId/edit/:sampleId" element={<Only cap="record-inspection"><WizardPage /></Only>} />
        <Route path="/coils" element={<Only cap="view-coil-search"><CoilSearchPage /></Only>} />
        <Route path="/pdi" element={<Only cap="record-inspection"><PDIPage /></Only>} />
        <Route path="/history" element={<Only cap="view-history"><HistoryPage /></Only>} />
        <Route path="/access" element={<Only cap="view-order-sheet"><AccessPage /></Only>} />
        <Route path="/dashboard" element={<Only cap="view-dashboard"><DashboardPage /></Only>} />
        <Route path="/concessions" element={<Only cap="view-concessions"><LazyPage what="Concessions"><ConcessionsPage /></LazyPage></Only>} />
        {/* A part's own addresses below it (Receiving's /qa/receiving/notes/<id>) are the part's to read. */}
        <Route path="/qa/:section?/*" element={<LazyPage what="QA"><QaPage /></LazyPage>} />
        {/* The registers' first addresses, kept for the links and bookmarks that name them. */}
        <Route path="/ncr" element={<Navigate to="/qa/ncr" replace />} />
        <Route path="/customer-complaints" element={<Navigate to="/qa/customer-complaints" replace />} />
        <Route path="/mtc" element={<Navigate to="/qa/mtc" replace />} />
        <Route path="/lab" element={<Only cap="view-lab"><LazyPage what="The lab"><LabPage /></LazyPage></Only>} />
        {/* Receiving and Calibration are parts of QA; their first addresses (and the bell's alerts that name them) still lead there. */}
        <Route path="/receiving/*" element={<ToQa part="receiving" />} />
        <Route path="/calibration" element={<Navigate to="/qa/calibration" replace />} />
        <Route path="/suppliers" element={<Navigate to="/qa/suppliers" replace />} />
        {/* The order sheet's changes were a part of Planning: links and bookmarks to them keep their upload and filters. */}
        <Route path="/planning/changes" element={<ToOrderChanges />} />
        <Route
          path="/planning/:section?"
          element={PLANNING_ON ? <Only cap="view-planning"><LazyPage what="Planning"><PlanningPage /></LazyPage></Only> : <PlanningClosedPage />}
        />
        <Route path="/3d/:section?/:id?" element={<Only cap="view-3d"><LazyPage what="3D"><ThreeDPage /></LazyPage></Only>} />
        <Route path="/energy/:section?" element={<Only cap="view-dashboard"><LazyPage what="Energy"><EnergyPage /></LazyPage></Only>} />
        <Route path="/chat/:conversationId?" element={<Only cap="use-chat"><ChatPage /></Only>} />
        {/* §20 — the assistant's addresses (/ai?c=<conversation>, /ai/reports/<id>) open its popup, large, on that place. */}
        <Route path="/ai/*" element={<OnlyAiGranted><AiAddress /></OnlyAiGranted>} />
        {/* §21 — automations; a delivered report opens for the people it was sent to (the server decides who). */}
        <Route path="/automations" element={<OnlyAutomator><LazyPage what="This page"><AutomationsPage /></LazyPage></OnlyAutomator>} />
        <Route path="/automations/deliveries/:id" element={<LazyPage what="This report"><AutomationDeliveryPage /></LazyPage>} />
        <Route path="/automations/:id" element={<OnlyAutomator><LazyPage what="This page"><AutomationPage /></LazyPage></OnlyAutomator>} />
        <Route path="/follow-ups/:id?" element={<LazyPage what="Follow-ups"><FollowUpsPage /></LazyPage>} />
        <Route path="/tasks" element={<LazyPage what="Tasks"><TasksPage /></LazyPage>} />
        <Route path="/tasks/:id" element={<LazyPage what="The task"><TaskPage /></LazyPage>} />
        <Route path="/playbook" element={<OnlyAiGranted><LazyPage what="The playbook"><PlaybookPage /></LazyPage></OnlyAiGranted>} />
        <Route path="/saved-tables" element={<OnlyAiGranted><LazyPage what="The saved tables"><SavedTablesPage /></LazyPage></OnlyAiGranted>} />
        <Route path="/report-styles" element={<OnlyAiGranted><LazyPage what="The report styles"><ReportStylesPage /></LazyPage></OnlyAiGranted>} />
        {/* The saved reports shared with the person (the bell's alert opens one): for anyone signed in, the server decides which. */}
        <Route path="/reports/:id?" element={<LazyPage what="Reports"><ReportsPage /></LazyPage>} />
        {/* The inspection record on the factory's forms (pages/SheetsPage): for whoever reads History. */}
        <Route path="/sheets" element={<Only cap="view-history"><LazyPage what="Reports"><SheetsPage /></LazyPage></Only>} />
        {/* Administration lives behind the gear; every section keeps its own address. */}
        <Route path="/admin" element={<Navigate to="/admin/configuration" replace />} />
        <Route path="/admin/configuration/:section?" element={<Only cap="manage-configuration"><ConfigurationPage /></Only>} />
        <Route path="/admin/import" element={<Only cap="import-data"><DataImportPage /></Only>} />
        <Route path="/admin/order-changes" element={<Only cap="view-planning"><LazyPage what="Order changes"><OrderChangesPage /></LazyPage></Only>} />
        <Route path="/admin/users" element={<Only cap="manage-users"><UsersPage /></Only>} />
        <Route path="/admin/audit" element={<Only cap="view-audit-log"><AuditPage /></Only>} />
        {/* §16 — notices have a page of their own, opened from the bell; the old address under Administration leads there. */}
        <Route path="/notices" element={<Only cap="manage-notices"><NoticesPage /></Only>} />
        <Route path="/admin/notices" element={<Navigate to="/notices" replace />} />
        <Route path="/admin/whats-new" element={<Only cap="view-release-notes"><WhatsNewPage /></Only>} />
        {/* §20 — the assistant's settings live in its popup (the gear): this address opens them there, large. */}
        <Route path="/admin/ai" element={<OnlyAiOwner><AiAddress /></OnlyAiOwner>} />
        <Route path="/audit" element={<Navigate to="/admin/audit" replace />} />
        <Route path="*" element={<UnknownAddress />} />
      </Routes>
    </AppShell>
  )
}
