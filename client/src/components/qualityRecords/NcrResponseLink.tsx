// ============================================================================
// §29 — An NCR's response link, from the NCR itself: send one to the person
// responsible (who may have no account), see whether it was opened and
// answered, withdraw it. The link is shown once, when it is made: only its
// fingerprint is kept, so a lost one is replaced by a new one.
// ============================================================================

import { useState } from 'react'
import { Copy, Link2, Loader2, Mail, MessageCircle, Send, Unlink } from 'lucide-react'
import { NCR_RESPONSE_DEFAULT_DAYS, NCR_RESPONSE_MAX_DAYS, NCR_RESPONSE_PATH, type QualityRecord } from '@qc/shared/qualityRecords'
import { Button, Modal } from '@/components/ui'
import { useMakeNcrResponseLink, useWithdrawNcrResponseLink } from '@/services/qualityRecords'
import { useApp } from '@/store/AppContext'

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '')

export function NcrResponseLink({ record }: { record: QualityRecord }) {
  const { toast } = useApp()
  const make = useMakeNcrResponseLink(record.id)
  const withdraw = useWithdrawNcrResponseLink(record.id)
  const [asking, setAsking] = useState(false)
  const [recipient, setRecipient] = useState(record.data.kind === 'ncr' ? record.data.assignedTo : '')
  const [days, setDays] = useState(String(NCR_RESPONSE_DEFAULT_DAYS))
  const [made, setMade] = useState<{ url: string; expiresAt: string } | null>(null)
  const link = record.responseLink
  const live = link && !link.expired && !link.submittedAt
  const n = Number(days)
  const daysOk = Number.isInteger(n) && n >= 1 && n <= NCR_RESPONSE_MAX_DAYS

  async function create() {
    try {
      const out = await make.mutateAsync({ version: record.version, days: n, recipient: recipient.trim() })
      setMade({ url: `${window.location.origin}${NCR_RESPONSE_PATH}/${out.token}`, expiresAt: out.record.responseLink?.expiresAt ?? '' })
      setAsking(false)
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not make the link.', 'error') }
  }
  async function copy(url: string) {
    try { await navigator.clipboard.writeText(url); toast('Link copied.', 'success') } catch { toast('Copy the link from the box.', 'info') }
  }
  const message = (url: string) => `${record.reference}: please write the correction and corrective action for this non-conformity through this link:\n${url}`

  return <section className="rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-700" aria-labelledby="ncr-link">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id="ncr-link" className="flex items-center gap-2 font-semibold"><Link2 className="h-4 w-4" />Response link</h3>
      <div className="flex flex-wrap gap-2">
        {live && <Button disabled={withdraw.isPending} onClick={() => void withdraw.mutateAsync().then(() => toast('The link no longer works.', 'success'), (e: unknown) => toast(e instanceof Error ? e.message : 'Could not withdraw it.', 'error'))}><Unlink className="h-4 w-4" />Withdraw</Button>}
        {record.status === 'open' && <Button variant={live ? 'secondary' : 'primary'} onClick={() => setAsking(true)}><Send className="h-4 w-4" />{link ? 'Send a new link' : 'Send a link to respond'}</Button>}
      </div>
    </div>
    <p className="mt-1 text-xs text-muted">
      {!link ? 'Whoever is responsible — with or without an account — answers the correction and corrective action through a link.'
        : link.submittedAt ? `Answered by ${link.submittedBy} on ${when(link.submittedAt)}.`
        : link.expired ? 'The last link is closed (expired or withdrawn).'
        : `Sent to ${link.recipient || '—'}, open until ${when(link.expiresAt)}${link.openedAt ? ` · opened ${when(link.openedAt)}` : ' · not opened yet'}.`}
    </p>
    {asking && <Modal open size="sm" title="Send a response link" onClose={() => !make.isPending && setAsking(false)} footer={<>
      <Button disabled={make.isPending} onClick={() => setAsking(false)}>Cancel</Button>
      <Button variant="primary" disabled={make.isPending || !daysOk} onClick={() => void create()}>{make.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Make the link</Button>
    </>}>
      <div className="space-y-3">
        <label className="block"><span className="label">Sent to</span><input className="input" dir="auto" maxLength={200} value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="Name of the person responsible" /></label>
        <label className="block"><span className="label">Open for (days)</span><input className="input tabular-nums" type="number" min={1} max={NCR_RESPONSE_MAX_DAYS} value={days} aria-invalid={!daysOk || undefined} onChange={(e) => setDays(e.target.value)} /></label>
        {link && !link.expired && !link.submittedAt && <p className="text-xs text-warning-700 dark:text-warning-400">The link sent before stops working.</p>}
        <p className="text-xs text-muted">Whoever has the link can answer this NCR once, until it closes — send it only to the person responsible.</p>
      </div>
    </Modal>}
    {made && <Modal open size="md" title="The response link" icon={<Link2 className="h-5 w-5" />} onClose={() => setMade(null)} footer={<>
      <a className="btn-secondary" href={`https://wa.me/?text=${encodeURIComponent(message(made.url))}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="h-4 w-4" />WhatsApp</a>
      <a className="btn-secondary" href={`mailto:?subject=${encodeURIComponent(`${record.reference} — response needed`)}&body=${encodeURIComponent(message(made.url))}`}><Mail className="h-4 w-4" />E-mail</a>
      <Button variant="primary" onClick={() => void copy(made.url)}><Copy className="h-4 w-4" />Copy</Button>
    </>}>
      <div className="space-y-3 text-sm">
        <p>Send this link to {recipient || 'the person responsible'}. It opens {record.reference} without an account until <b>{when(made.expiresAt)}</b>, and takes one answer.</p>
        <input readOnly dir="ltr" className="input font-mono text-xs" value={made.url} onFocus={(e) => e.target.select()} aria-label="The link" />
        <p className="text-xs text-muted">It is shown this once: only a fingerprint of it is kept. Lost, make a new one — the old one then stops working.</p>
      </div>
    </Modal>}
  </section>
}
