// ============================================================================
// §28 — A supplier's file: its details and contacts, where it stands in the
// three steps — the pre-assessment (its link sent, the answers evaluated),
// the audit on site, the periodic rating — each with its grade, every
// evaluation and rating on record, and its history from the audit log.
// ============================================================================

import { useState, type ReactNode } from 'react'
import { Building2, ClipboardCheck, ClipboardList, Copy, History, Link2, Loader2, Mail, Pencil, Plus, Star, Trash2 } from 'lucide-react'
import {
  PORTAL_DEFAULT_DAYS, PORTAL_MAX_DAYS, PORTAL_PATH, SUPPLIER_INFO_FIELDS, SUPPLIER_PERMISSIONS,
  type Assessment, type SupplierDetail, type SupplierRating,
} from '@qc/shared/suppliers'
import { Badge, Button, Modal } from '@/components/ui'
import { formatDateTime } from '@/lib/utils'
import { useDeleteRating, useDeleteSupplier, useNewPortalLink, useStartAssessment, useSupplier } from '@/services/suppliers'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'
import { AuditForm } from './AuditForm'
import { GradeBadge, pct, supDay, SupplierStatusBadge } from './common'
import { PreAssessmentForm } from './PreAssessmentForm'
import { RatingDialog } from './RatingDialog'
import { SupplierDialog } from './SupplierDialog'

const ASSESSMENT_WORDS = { open: 'Open', submitted: 'To evaluate', completed: 'Completed' } as const

/** The link, shown this once: copied, or sent by e-mail to the supplier's contact. */
function LinkDialog({ token, supplier, email, expiresAt, onClose }: { token: string; supplier: string; email?: string; expiresAt: string | null; onClose: () => void }) {
  const { toast } = useApp()
  const url = `${window.location.origin}${PORTAL_PATH}/${token}`
  const subject = `Supplier pre-assessment questionnaire — ${supplier}`
  const body = `Dear ${supplier},\n\nPlease fill in our supplier pre-assessment questionnaire, with the documents it asks for, through this link:\n${url}\n\nThe link is open until ${supDay(expiresAt)}.\n\nThank you.`
  async function copy() {
    try { await navigator.clipboard.writeText(url); toast('Link copied.', 'success') } catch { toast('Copy the link from the box.', 'info') }
  }
  return <Modal open size="md" title="The supplier’s link" icon={<Link2 className="h-5 w-5" />} onClose={onClose} footer={<>
    <a className="btn-secondary" href={`mailto:${encodeURIComponent(email ?? '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}><Mail className="h-4 w-4" />E-mail it</a>
    <Button variant="primary" onClick={() => void copy()}><Copy className="h-4 w-4" />Copy the link</Button>
  </>}>
    <div className="space-y-3 text-sm">
      <p>Send this link to the supplier. It opens its questionnaire without an account, until <b>{supDay(expiresAt)}</b>. It cannot send its answers until it attaches the evidence each answer asks for.</p>
      <input readOnly dir="ltr" className="input font-mono text-xs" value={url} onFocus={(e) => e.target.select()} aria-label="The link" />
      <p className="text-xs text-muted">It is shown this once: only a fingerprint of it is kept. Lost, make a new one — the old one then stops working.</p>
    </div>
  </Modal>
}

function Step({ n, title, icon, children, actions }: { n: number; title: string; icon: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return <div className="flex min-w-0 flex-col rounded-2xl p-3 ring-1 ring-slate-200 dark:ring-slate-800">
    <p className="flex items-center gap-2 text-sm font-semibold"><span className="grid h-6 w-6 place-items-center rounded-full bg-slate-100 text-xs dark:bg-slate-800">{n}</span>{icon}{title}</p>
    <div className="mt-2 flex-1 space-y-1 text-sm">{children}</div>
    {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
  </div>
}

export function SupplierView({ id, today, onClose }: { id: string; today: string; onClose: () => void }) {
  const { can } = useAuth()
  const { toast } = useApp()
  const detail = useSupplier(id)
  const start = useStartAssessment(id)
  const newLink = useNewPortalLink()
  const removeSupplier = useDeleteSupplier()
  const removeRating = useDeleteRating()
  const [editing, setEditing] = useState(false)
  const [opened, setOpened] = useState<string | null>(null)
  const [rating, setRating] = useState<SupplierRating | 'new' | null>(null)
  const [link, setLink] = useState<{ token: string; expiresAt: string | null } | null>(null)
  const [days, setDays] = useState(PORTAL_DEFAULT_DAYS)
  const [confirm, setConfirm] = useState<{ what: string; run: () => Promise<void> } | null>(null)
  const canRecord = can(SUPPLIER_PERMISSIONS.record)
  const canSetup = can(SUPPLIER_PERMISSIONS.setup)

  if (!detail.data) {
    return <Modal open size="xl" title="Supplier" onClose={onClose}>
      {detail.isError ? <p role="alert" className="py-8 text-center text-sm text-danger-600">{detail.error.message}</p>
        : <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>}
    </Modal>
  }
  const { supplier, assessments, ratings, history }: SupplierDetail = detail.data
  const pre = assessments.find((a) => a.kind === 'pre')
  const audit = assessments.find((a) => a.kind === 'audit')
  const openAssessment = assessments.find((a) => a.id === opened)
  const auditAllowed = pre?.status === 'completed' && pre.accepted && (!audit || audit.status === 'completed')

  async function startPre() {
    try {
      const r = await start.mutateAsync({ kind: 'pre', submissionId: crypto.randomUUID(), portalDays: days })
      if (r.portalToken) setLink({ token: r.portalToken, expiresAt: r.assessment.portalExpiresAt })
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not start.', 'error') }
  }
  async function relink(a: Assessment) {
    try {
      const r = await newLink.mutateAsync({ id: a.id, version: a.version, portalDays: days })
      if (r.portalToken) setLink({ token: r.portalToken, expiresAt: r.assessment.portalExpiresAt })
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not make a link.', 'error') }
  }
  async function startAudit() {
    try {
      const r = await start.mutateAsync({ kind: 'audit', submissionId: crypto.randomUUID() })
      setOpened(r.assessment.id)
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not start.', 'error') }
  }
  const daysInput = <label className="flex items-center gap-1 text-xs text-muted">Open for
    <input type="number" min={1} max={PORTAL_MAX_DAYS} className="input h-8 w-16 px-2 text-xs" value={days} onChange={(e) => setDays(Math.min(PORTAL_MAX_DAYS, Math.max(1, Number(e.target.value) || 1)))} aria-label="Days the link stays open" />days</label>
  const info = SUPPLIER_INFO_FIELDS.filter((f) => supplier.info[f.key])

  return <>
    <Modal open size="xl" onClose={onClose} icon={<Building2 className="h-5 w-5" />}
      title={<span className="flex flex-wrap items-center gap-2"><span dir="auto">{supplier.name}</span><SupplierStatusBadge status={supplier.status} /></span>}
      footer={<>
        {canSetup && <Button variant="ghost" className="mr-auto text-danger-700 dark:text-danger-400" onClick={() => setConfirm({ what: `Delete ${supplier.name}?`, run: async () => { await removeSupplier.mutateAsync(supplier.id); onClose() } })}><Trash2 className="h-4 w-4" />Delete</Button>}
        {canRecord && <Button onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Edit</Button>}
      </>}>
      <div className="space-y-4">
        <div className="text-sm">
          {supplier.supplies && <p><span className="text-muted">Supplies:</span> <span dir="auto">{supplier.supplies}</span></p>}
          {info.length > 0 ? <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
            {info.map((f) => <div key={f.key} className="min-w-0"><dt className="text-xs text-muted">{f.en}</dt><dd dir="auto" className="truncate" title={supplier.info[f.key]}>
              {f.type === 'email' ? <a className="underline" href={`mailto:${supplier.info[f.key]}`}>{supplier.info[f.key]}</a> : f.type === 'tel' ? <a className="underline" href={`tel:${supplier.info[f.key]}`}>{supplier.info[f.key]}</a> : supplier.info[f.key]}
            </dd></div>)}
          </dl> : <p className="text-muted">No contact details yet: the pre-assessment asks the supplier for them.</p>}
          {supplier.notes && <p dir="auto" className="mt-2 whitespace-pre-line">{supplier.notes}</p>}
        </div>

        <div className="grid gap-3 lg:grid-cols-3">
          <Step n={1} title="Pre-assessment" icon={<ClipboardCheck className="h-4 w-4" />} actions={canRecord && <>
            {(!pre || pre.status === 'completed') && <>{daysInput}<Button variant={pre ? 'secondary' : 'primary'} disabled={start.isPending} onClick={() => void startPre()}><Link2 className="h-4 w-4" />{pre ? 'Send a new questionnaire' : 'Send the questionnaire'}</Button></>}
            {pre && pre.status !== 'completed' && <>{daysInput}<Button disabled={newLink.isPending} onClick={() => setConfirm({ what: pre.status === 'submitted' ? 'Send the answers back to the supplier with a new link?' : 'Make a new link? The old one stops working.', run: () => relink(pre) })}><Link2 className="h-4 w-4" />New link</Button></>}
            {pre && <Button variant={pre.status === 'submitted' ? 'primary' : 'secondary'} onClick={() => setOpened(pre.id)}>{pre.status === 'submitted' ? 'Evaluate' : 'Open'}</Button>}
          </>}>
            {!pre ? <p className="text-muted">Not sent yet. A new supplier answers it first.</p> : <>
              <p className="flex flex-wrap items-center gap-2"><Badge tone={pre.status === 'completed' ? 'green' : pre.status === 'submitted' ? 'amber' : 'blue'}>{ASSESSMENT_WORDS[pre.status]}</Badge>{pre.status === 'completed' && <GradeBadge grade={pre.grade} />}</p>
              {pre.status === 'open' && <p className="text-muted">With the supplier · {pre.answered} of {pre.total} answered · link until {supDay(pre.portalExpiresAt)}{pre.portalExpiresAt && pre.portalExpiresAt < new Date().toISOString() && <b className="text-danger-700 dark:text-danger-400"> (expired)</b>}</p>}
              {pre.status === 'submitted' && <p className="text-muted">Sent {formatDateTime(pre.submittedAt ?? '')}: evaluate its answers.</p>}
              {pre.status === 'completed' && <p className="text-muted">{pct(pre.score)} · {supDay(pre.assessedOn)}</p>}
            </>}
          </Step>
          <Step n={2} title="Audit (site visit)" icon={<ClipboardList className="h-4 w-4" />} actions={canRecord && <>
            {auditAllowed && <Button variant={audit ? 'secondary' : 'primary'} disabled={start.isPending} onClick={() => void startAudit()}><Plus className="h-4 w-4" />{audit ? 'New audit' : 'Start the audit'}</Button>}
            {audit && <Button variant={audit.status === 'open' ? 'primary' : 'secondary'} onClick={() => setOpened(audit.id)}>{audit.status === 'open' ? 'Continue' : 'Open'}</Button>}
          </>}>
            {!audit ? <p className="text-muted">{pre?.status === 'completed' && pre.accepted ? 'Its pre-assessment passed: audit it on site.' : 'Follows an accepted pre-assessment.'}</p> : <>
              <p className="flex flex-wrap items-center gap-2"><Badge tone={audit.status === 'completed' ? 'green' : 'blue'}>{audit.status === 'completed' ? 'Completed' : 'In progress'}</Badge>{audit.status === 'completed' && <GradeBadge grade={audit.grade} />}</p>
              <p className="text-muted">{audit.status === 'completed' ? `${pct(audit.score)} · ${supDay(audit.assessedOn)}` : `${audit.answered} of ${audit.total} answered`}{audit.header.auditor ? ` · ${audit.header.auditor}` : ''}</p>
            </>}
          </Step>
          <Step n={3} title="Periodic rating" icon={<Star className="h-4 w-4" />} actions={canRecord && <Button onClick={() => setRating('new')}><Plus className="h-4 w-4" />Rate</Button>}>
            {!supplier.rating ? <p className="text-muted">Not rated yet: quality, price, delivery, terms.</p> : <>
              <p className="flex flex-wrap items-center gap-2"><span className="font-semibold">{supplier.rating.period}</span><GradeBadge grade={supplier.rating.grade} /></p>
              <p className="text-muted">{supplier.rating.score} / 100 · {supDay(supplier.rating.ratedOn)}</p>
            </>}
          </Step>
        </div>

        {assessments.length > 0 && <div><h3 className="mb-1 text-sm font-semibold">Evaluations</h3>
          <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm">
            <thead className="text-xs text-muted"><tr>{['Form', 'Status', 'Started', 'Completed', 'Score', 'Grade', 'Files'].map((h) => <th key={h} scope="col" className="py-1 pe-2 text-start">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{assessments.map((a) => <tr key={a.id} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" onClick={() => setOpened(a.id)}>
              <td className="py-1.5 pe-2"><button type="button" className="text-start font-semibold hover:underline" onClick={(e) => { e.stopPropagation(); setOpened(a.id) }}>{a.kind === 'pre' ? 'Pre-assessment' : 'Audit'}</button><span className="block text-xs text-muted">{a.form}</span></td>
              <td className="pe-2">{ASSESSMENT_WORDS[a.status]}</td><td className="pe-2 tabular-nums">{supDay(a.createdAt)}</td><td className="pe-2 tabular-nums">{supDay(a.completedAt)}</td>
              <td className="pe-2 tabular-nums">{pct(a.score)}</td><td className="pe-2"><GradeBadge grade={a.grade} words={false} /></td><td className="tabular-nums">{a.files.length}</td>
            </tr>)}</tbody>
          </table></div></div>}

        {ratings.length > 0 && <div><h3 className="mb-1 text-sm font-semibold">Periodic ratings</h3>
          <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-sm">
            <thead className="text-xs text-muted"><tr>{['Period', 'Rated on', 'Quality', 'Price', 'Delivery', 'Terms', 'Score', 'Grade', 'By', ''].map((h, i) => <th key={i} scope="col" className="py-1 pe-2 text-start">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{ratings.map((r) => <tr key={r.id}>
              <td className="py-1.5 pe-2 font-semibold">{r.period}</td><td className="pe-2 tabular-nums">{supDay(r.ratedOn)}</td>
              {[r.quality, r.price, r.delivery, r.terms].map((v, i) => <td key={i} className="pe-2 tabular-nums">{v ?? '—'}</td>)}
              <td className="pe-2 font-semibold tabular-nums">{r.score}</td><td className="pe-2"><GradeBadge grade={r.grade} words={false} /></td><td dir="auto" className="pe-2">{r.ratedBy}{r.source === 'import' && <span className="text-xs text-muted"> (imported)</span>}</td>
              <td className="whitespace-nowrap text-end">
                {canRecord && <button type="button" className="rounded p-1 text-muted hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Edit the rating ${r.period}`} onClick={() => setRating(r)}><Pencil className="h-4 w-4" /></button>}
                {canSetup && <button type="button" className="rounded p-1 text-muted hover:bg-slate-100 hover:text-danger-600 dark:hover:bg-slate-800" aria-label={`Delete the rating ${r.period}`}
                  onClick={() => setConfirm({ what: `Delete the rating for ${r.period}?`, run: () => removeRating.mutateAsync(r.id) })}><Trash2 className="h-4 w-4" /></button>}
              </td>
            </tr>)}</tbody>
          </table></div></div>}

        <details className="rounded-xl ring-1 ring-slate-200 dark:ring-slate-800">
          <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-semibold"><History className="h-4 w-4" />History ({history.length})</summary>
          <ul className="max-h-72 space-y-1 overflow-y-auto px-3 pb-3 text-xs">{history.map((h, i) => <li key={i}><span className="tabular-nums text-muted">{formatDateTime(h.at)}</span> · <b>{h.userName}</b> · {h.action}
            {h.field ? <> {h.field}: <span className="text-muted line-through">{h.oldValue || '—'}</span> → {h.newValue || '—'}</> : h.item ? <> {h.item}</> : null}</li>)}</ul>
        </details>
        <p className="text-xs text-muted">Added {formatDateTime(supplier.createdAt)} by {supplier.createdByName} · changed {formatDateTime(supplier.updatedAt)} by {supplier.updatedByName}</p>
      </div>
    </Modal>
    {editing && <SupplierDialog supplier={supplier} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
    {openAssessment && (openAssessment.kind === 'pre'
      ? <PreAssessmentForm key={openAssessment.id} assessment={openAssessment} onClose={() => setOpened(null)} />
      : <AuditForm key={openAssessment.id} assessment={openAssessment} onClose={() => setOpened(null)} />)}
    {rating && <RatingDialog supplierId={supplier.id} supplierName={supplier.name} rating={rating === 'new' ? undefined : rating} today={today} onClose={() => setRating(null)} />}
    {link && <LinkDialog token={link.token} supplier={supplier.name} email={supplier.info.contactEmail} expiresAt={link.expiresAt} onClose={() => setLink(null)} />}
    {confirm && <Modal open size="sm" title={confirm.what} onClose={() => setConfirm(null)} footer={<><Button onClick={() => setConfirm(null)}>Cancel</Button>
      <Button variant="primary" onClick={() => { const c = confirm; setConfirm(null); void c.run().catch((e: unknown) => toast(e instanceof Error ? e.message : 'Could not do that.', 'error')) }}>Yes</Button></>}>
      <p className="text-sm">The audit log keeps who did it, and when.</p>
    </Modal>}
  </>
}
