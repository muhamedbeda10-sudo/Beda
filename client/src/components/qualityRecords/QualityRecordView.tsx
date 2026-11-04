import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ExternalLink, Loader2, Printer, Trash2 } from 'lucide-react'
import { NCR_TYPE_LABELS, QUALITY_FORMS, QUALITY_SECTIONS, QUALITY_SECTION_LABELS, QUALITY_STATUS_LABELS, type QualityKind, type QualityRecord, type QualitySection } from '@qc/shared/qualityRecords'
import { Badge, Button, Modal } from '@/components/ui'
import { ScrollX } from '@/components/ui/ScrollX'
import { ImagePicker } from '@/components/inspection/ImagePicker'
import { usePrint } from '@/components/print/usePrint'
import { useDeleteQualityRecord, useQualityRecord } from '@/services/qualityRecords'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'
import { QualityFormPaper } from './QualityFormPaper'
import { NcrResponseLink } from './NcrResponseLink'

/** Where a record of a kind opens: its register, with the record named in the address. */
export const qualityRecordPath = (kind: QualityKind, id: string) => `/qa/${kind === 'ncr' ? 'ncr' : 'customer-complaints'}?open=${encodeURIComponent(id)}`

export function QualityRecordView({ kind, id, onClose, onEdit }: { kind: QualityKind; id: string; onClose: () => void; onEdit: (record: QualityRecord) => void }) {
  const query = useQualityRecord(kind, id)
  const { can } = useAuth()
  const { toast } = useApp()
  const navigate = useNavigate()
  const printer = usePrint()
  const remove = useDeleteQualityRecord(kind)
  const [confirming, setConfirming] = useState(false)
  const [withLinked, setWithLinked] = useState(true)
  const config = QUALITY_FORMS[kind]
  const r = query.data
  const d = r?.data
  const fields: [string, string | undefined][] = d ? d.kind === 'ncr' ? [
    ['Date', r!.date], ['NCR type', NCR_TYPE_LABELS[d.ncrType ?? 'internal']], ['Order no.', d.orderNumber], ['Factory', d.factories.join(', ')], ['MC', d.machines.map((m) => m.displayName || m.code).join(', ')], ['Process', d.process], ['Raised by', d.raisedBy], ['Assigned to', d.assignedTo], ['Source', d.sources.join(', ')], ['Other source', d.sourceOther], ['Total QTY', d.totalQuantity], ['Rejected QTY', d.rejectedQuantity], ['Description of non-conformity', d.description], ['Proposed immediate actions (Correction)', d.immediateAction], ['Responsible person', d.responsiblePerson], ['Disposition', d.dispositions.join(', ')], ['Corrective action required', d.correctiveActionRequired === null ? '' : d.correctiveActionRequired ? 'Yes' : 'No'], ['Corrective action date', d.correctionDate], ['Root cause', d.rootCause], ['Completed by', d.completedBy], ['Effectiveness of actions', d.effectivenessDetails], ['Effectiveness', d.effectiveness], ['Effectiveness date', d.effectivenessDate],
  ] : [
    ['Date of complaint', r!.date], ['Order no.', d.orderNumber], ['Customer name', d.customer], ['Product name', d.productName], ['Item code', d.itemCode], ['Contact person', d.contactPerson], ['E-mail', d.email], ['Tel. no.', d.telephone], ['Dimensions', (d.dimensions ?? []).join(', ')], ['Colour', (d.colour ?? []).join(', ')], ['Invoice no.', d.invoiceNumber], ['Invoice date', d.invoiceDate], ['Quantity', d.quantity], ['Non-compliance details', d.nonComplianceDetails], ['Product issue', d.issues.join(', ')], ['Other issue', d.issueOther], ['Observations / Description', d.description], ['Quantity processed', d.processedQuantity], ['Quantity lost / replaced', d.lostQuantity], ['Date', d.reportDate], ['Name', d.reportName], ['Signature', d.signature],
  ] : []
  const mayDelete = can(kind === 'ncr' ? 'delete-ncr' : 'delete-customer-complaint')
  const mayDeleteLinked = !!r?.linkedRecord && can(r.linkedRecord.kind === 'ncr' ? 'delete-ncr' : 'delete-customer-complaint')

  async function confirmDelete() {
    if (!r) return
    try {
      await remove.mutateAsync({ id: r.id, version: r.version, withLinked: mayDeleteLinked && withLinked })
      toast(`${r.reference} deleted.`, 'success')
      onClose()
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not delete.', 'error') }
  }

  return <>
    <Modal open title={r ? <span className="flex flex-wrap items-center gap-2">{r.reference}<Badge tone={r.status === 'closed' ? 'neutral' : 'amber'}>{QUALITY_STATUS_LABELS[r.status]}</Badge>{d?.kind === 'ncr' && <Badge tone={d.ncrType === 'external' ? 'blue' : 'violet'}>{NCR_TYPE_LABELS[d.ncrType ?? 'internal']}</Badge>}</span> : config.singular} size="xl" onClose={onClose} footer={<>
      {r && mayDelete && <Button variant="danger" className="me-auto" onClick={() => setConfirming(true)}><Trash2 className="h-4 w-4" />Delete</Button>}
      <Button onClick={onClose}>Close</Button>
      {r && <Button onClick={() => printer.print(<QualityFormPaper record={r} />, { title: `${config.form.code} ${r.reference}`, bare: true })}><Printer className="h-4 w-4" />Print</Button>}
      {r && can(config.record) && <Button variant="primary" onClick={() => onEdit(r)}>Edit</Button>}
    </>}>
      {query.isPending ? <p className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p> : query.isError ? <p role="alert" className="text-sm text-danger-600">{query.error.message} <button className="underline" onClick={() => void query.refetch()}>Retry</button></p> : r && <div className="space-y-5">
        {r.linkedRecord && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-50 px-3 py-2 text-sm ring-1 ring-brand-200 dark:bg-brand-500/10 dark:ring-brand-500/30">
          <span>{r.linkedRecord.kind === 'ncr' ? 'Its external NCR' : 'Raised by the customer complaint'}: <b>{r.linkedRecord.reference}</b></span>
          {can(QUALITY_FORMS[r.linkedRecord.kind].view) && <Button onClick={() => { onClose(); navigate(qualityRecordPath(r.linkedRecord!.kind, r.linkedRecord!.id)) }}><ExternalLink className="h-4 w-4" />Open {r.linkedRecord.kind === 'ncr' ? 'NCR' : 'complaint'}</Button>}
        </div>}
        {r.kind === 'ncr' && can(config.record) && <NcrResponseLink record={r} />}
        <dl className="grid gap-4 sm:grid-cols-2">{fields.filter(([, value]) => value).map(([label, value]) => <div key={label} className={value!.length > 150 ? 'sm:col-span-2' : undefined}><dt className="label">{label}</dt><dd dir="auto" className="whitespace-pre-wrap break-words text-sm">{value}</dd></div>)}</dl>
        {d?.kind === 'ncr' && d.correctiveActions.length > 0 && <section><h3 className="label">Corrective actions</h3><ScrollX label="Corrective actions"><table className="w-full min-w-[500px] text-left text-sm"><thead><tr>{['No.', 'Action', 'Responsibility', 'Completion date'].map((v) => <th key={v} className="border-b px-2 py-2 dark:border-slate-700">{v}</th>)}</tr></thead><tbody>{d.correctiveActions.map((a, i) => <tr key={i}><td className="border-b px-2 py-2 dark:border-slate-700">{i + 1}</td><td dir="auto" className="whitespace-pre-wrap border-b px-2 py-2 dark:border-slate-700">{a.description}</td><td dir="auto" className="border-b px-2 py-2 dark:border-slate-700">{a.responsibility}</td><td className="border-b px-2 py-2 dark:border-slate-700">{a.completionDate || '—'}</td></tr>)}</tbody></table></ScrollX></section>}
        {QUALITY_SECTIONS[kind].map((section: QualitySection) => (r.sectionImageIds[section]?.length ?? 0) > 0 && <div key={section}><span className="label">{QUALITY_SECTION_LABELS[section]} — images</span><ImagePicker imageIds={r.sectionImageIds[section]!} onChange={() => undefined} readOnly /></div>)}
        {r.imageIds.length > 0 && <div><span className="label">Images</span><ImagePicker imageIds={r.imageIds} onChange={() => undefined} readOnly /></div>}
        <p className="text-xs text-muted">{r.form.code} · Issue {r.form.issue} · {r.form.issueDate}{r.closedAt ? ` · Closed ${new Date(r.closedAt).toLocaleDateString()}` : ''}</p>
        <p className="text-xs text-muted">{r.updatedByName} · {new Date(r.updatedAt).toLocaleString()}</p>
      </div>}
    </Modal>
    {confirming && r && <Modal open size="sm" title={`Delete ${r.reference}?`} onClose={() => !remove.isPending && setConfirming(false)} footer={<>
      <Button disabled={remove.isPending} onClick={() => setConfirming(false)}>Keep it</Button>
      <Button variant="danger" disabled={remove.isPending} onClick={() => void confirmDelete()}>{remove.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Delete</Button>
    </>}>
      <p className="text-sm">It leaves the register; the audit log keeps it and who deleted it.</p>
      {r.linkedRecord && (mayDeleteLinked
        ? <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={withLinked} onChange={(e) => setWithLinked(e.target.checked)} />Also delete {r.linkedRecord.reference}</label>
        : <p className="mt-3 text-xs text-muted">{r.linkedRecord.reference} stays: you may not delete it.</p>)}
    </Modal>}
    {printer.node}
  </>
}
