// ============================================================================
// An NCR (F-QHSE-03-01) or a customer complaint (F-Q-03-01) printed as its
// paper form: the controlled header (code, issue, issue date — the snapshot
// the record was saved with), then the form's sections boxed in order, the
// choices as tick boxes with every option shown, and the signatures. What
// was left empty prints as an empty box, to be filled by hand if need be.
// ============================================================================

import type { ReactNode } from 'react'
import { COMPLAINT_ISSUES, EFFECTIVENESS, NCR_DISPOSITIONS, NCR_SOURCES, NCR_TYPES, NCR_TYPE_LABELS, QUALITY_SECTIONS, QUALITY_STATUSES, QUALITY_STATUS_LABELS, type QualityRecord } from '@qc/shared/qualityRecords'
import { FORM_BORDER, FormHeader, Tick, formBand, formLabel, formValue } from '@/components/print/FormHeader'
import { cn } from '@/lib/utils'

const Text = ({ children, tall = false }: { children: string | undefined; tall?: boolean }) => <div dir="auto" className={cn('whitespace-pre-wrap break-words', tall && 'min-h-[3.2em]')}>{children || ' '}</div>

/** A row of label/value pairs: two pairs side by side, or one across. */
function Row({ cells }: { cells: [ReactNode, ReactNode][] }) {
  return <tr>{cells.map(([label, value], i) => <Pair key={i} label={label} value={value} wide={cells.length === 1} />)}</tr>
}
function Pair({ label, value, wide }: { label: ReactNode; value: ReactNode; wide: boolean }) {
  return <><th scope="row" className={cn(formLabel, 'text-start')}>{label}</th><td className={formValue} colSpan={wide ? 3 : 1}>{value}</td></>
}
const Band = ({ children }: { children: ReactNode }) => <tr><th colSpan={4} scope="colgroup" className={cn(formBand, 'text-start')}>{children}</th></tr>

function Photos({ record }: { record: QualityRecord }) {
  const n = record.imageIds.length + QUALITY_SECTIONS[record.kind].reduce((sum, s) => sum + (record.sectionImageIds[s]?.length ?? 0), 0)
  return n ? <p className="mt-1 text-[10px] text-slate-600">{n} photo{n === 1 ? '' : 's'} attached in the application ({record.reference}).</p> : null
}

export function QualityFormPaper({ record: r }: { record: QualityRecord }) {
  const d = r.data
  const table = 'mt-[-1px] w-full table-fixed border-collapse'
  const cols = <colgroup><col className="w-[20%]" /><col className="w-[30%]" /><col className="w-[20%]" /><col className="w-[30%]" /></colgroup>
  const status = <>{QUALITY_STATUSES.map((s) => <Tick key={s} on={r.status === s}>{QUALITY_STATUS_LABELS[s]}</Tick>)}</>
  if (d.kind === 'ncr') return <div className="print-sheet quality-form text-slate-900">
    <FormHeader title="Non-Conformity Report (NCR)" titleAr="تقرير عدم مطابقة" control={r.form} />
    <table className={table}>{cols}<tbody>
      <Row cells={[['NCR No.', <b key="ref" dir="ltr">{r.reference}</b>], ['Date', r.date]]} />
      <Row cells={[['NCR type', <span key="t">{NCR_TYPES.map((t) => <Tick key={t} on={(d.ncrType ?? 'internal') === t}>{NCR_TYPE_LABELS[t]}</Tick>)}</span>], ['Status', status]]} />
      <Row cells={[['Order No.', <Text key="o">{d.orderNumber}</Text>], ['Customer', <Text key="c">{d.customer}</Text>]]} />
      <Row cells={[['Factory', <Text key="f">{d.factories.join(', ')}</Text>], ['MC', <Text key="m">{d.machines.map((m) => m.displayName || m.code).join(', ')}</Text>]]} />
      <Row cells={[['Raised by', <Text key="r">{d.raisedBy}</Text>], ['Assigned to', <Text key="a">{d.assignedTo}</Text>]]} />
      {r.linkedRecord && <Row cells={[['Customer complaint', <span key="l" dir="ltr">{r.linkedRecord.reference}</span>]]} />}
      <Band>1. Non-conformity (Issue)</Band>
      <Row cells={[['Source of non-conformity', <div key="s" className="flex flex-wrap gap-y-0.5">{NCR_SOURCES.map((s) => <Tick key={s} on={d.sources.includes(s)}>{s}</Tick>)}{d.sourceOther && <span dir="auto">— {d.sourceOther}</span>}</div>]]} />
      <Row cells={[['Total QTY', <Text key="t">{d.totalQuantity}</Text>], ['Rejected QTY', <Text key="r">{d.rejectedQuantity}</Text>]]} />
      <Row cells={[['Description of non-conformity', <Text key="d" tall>{d.description}</Text>]]} />
      <Band>2. Correction / Corrective action</Band>
      <Row cells={[['Proposed immediate actions (Correction)', <Text key="i" tall>{d.immediateAction}</Text>]]} />
      <Row cells={[['Responsible person', <Text key="p">{d.responsiblePerson}</Text>], ['Corrective action date', <Text key="cd">{d.correctionDate}</Text>]]} />
      <Row cells={[['Disposition', <span key="dp">{NCR_DISPOSITIONS.map((v) => <Tick key={v} on={d.dispositions.includes(v)}>{v}</Tick>)}</span>], ['Corrective action required', <span key="car"><Tick on={d.correctiveActionRequired === true}>Yes</Tick><Tick on={d.correctiveActionRequired === false}>No</Tick></span>]]} />
      <Row cells={[['Root cause', <Text key="rc" tall>{d.rootCause}</Text>]]} />
      <Row cells={[['Completed by', <Text key="cb">{d.completedBy}</Text>]]} />
    </tbody></table>
    <table className={table}>
      <colgroup><col className="w-[7%]" /><col className="w-[53%]" /><col className="w-[22%]" /><col className="w-[18%]" /></colgroup>
      <thead><tr>{['No.', 'Corrective action', 'Responsibility', 'Completion date'].map((h) => <th key={h} scope="col" className={cn(formLabel, 'text-center')}>{h}</th>)}</tr></thead>
      <tbody>{(d.correctiveActions.length ? d.correctiveActions : [{ description: '', responsibility: '', completionDate: '' }, { description: '', responsibility: '', completionDate: '' }]).map((a, i) => <tr key={i} className="break-inside-avoid">
        <td className={cn(formValue, 'text-center')}>{i + 1}</td><td className={formValue}><Text>{a.description}</Text></td><td className={formValue}><Text>{a.responsibility}</Text></td><td className={cn(formValue, 'text-center')}>{a.completionDate || ' '}</td>
      </tr>)}</tbody>
    </table>
    <table className={table}>{cols}<tbody>
      <Band>3. Follow-up — effectiveness of actions</Band>
      <Row cells={[['Effectiveness of actions', <Text key="e" tall>{d.effectivenessDetails}</Text>]]} />
      <Row cells={[['Effectiveness', <span key="ef">{EFFECTIVENESS.filter((v) => v !== 'Pending').map((v) => <Tick key={v} on={d.effectiveness === v}>{v}</Tick>)}</span>], ['Date', <Text key="ed">{d.effectivenessDate}</Text>]]} />
    </tbody></table>
    <Signatures names={['Raised by', 'Quality Manager', 'Closed by']} />
    <Photos record={r} />
  </div>

  return <div className="print-sheet quality-form text-slate-900">
    <FormHeader title="Customer Complaint Form" titleAr="نموذج شكوى عميل" control={r.form} />
    <table className={table}>{cols}<tbody>
      <Row cells={[['Complaint serial no.', <b key="ref" dir="ltr">{r.reference}</b>], ['Date of complaint', r.date]]} />
      <Row cells={[['Status', status], ['External NCR', <span key="n" dir="ltr">{r.linkedRecord?.reference ?? ' '}</span>]]} />
      <Band>1. Customer details</Band>
      <Row cells={[['Customer name', <Text key="c">{d.customer}</Text>], ['Order no.', <Text key="o">{d.orderNumber}</Text>]]} />
      <Row cells={[['Contact person', <Text key="cp">{d.contactPerson}</Text>], ['Tel. no.', <Text key="t">{d.telephone}</Text>]]} />
      <Row cells={[['E-mail', <Text key="e">{d.email}</Text>]]} />
      <Band>2. Product details</Band>
      <Row cells={[['Product name', <Text key="p">{d.productName}</Text>], ['Item code', <Text key="i">{d.itemCode}</Text>]]} />
      <Row cells={[['Dimensions', <Text key="d">{(d.dimensions ?? []).join(', ')}</Text>], ['Colour', <Text key="c">{(d.colour ?? []).join(', ')}</Text>]]} />
      <Row cells={[['Invoice no.', <Text key="in">{d.invoiceNumber}</Text>], ['Invoice date', <Text key="id">{d.invoiceDate}</Text>]]} />
      <Row cells={[['Quantity', <Text key="q">{d.quantity}</Text>]]} />
      <Band>3. Complaint</Band>
      <Row cells={[['Non-compliance details', <Text key="n" tall>{d.nonComplianceDetails}</Text>]]} />
      <Row cells={[['Product issue', <div key="pi" className="flex flex-wrap gap-y-0.5">{COMPLAINT_ISSUES.map((v) => <Tick key={v} on={d.issues.includes(v)}>{v}</Tick>)}{d.issueOther && <span dir="auto">— {d.issueOther}</span>}</div>]]} />
      <Row cells={[['Observations / Description', <Text key="o" tall>{d.description}</Text>]]} />
      <Row cells={[['Quantity processed', <Text key="qp">{d.processedQuantity}</Text>], ['Quantity lost / replaced', <Text key="ql">{d.lostQuantity}</Text>]]} />
      <Row cells={[['Date', <Text key="rd">{d.reportDate}</Text>], ['Name', <Text key="rn">{d.reportName}</Text>]]} />
      <Row cells={[['Signature', <div key="s" className="min-h-[2.4em]" dir="auto">{d.signature}</div>]]} />
    </tbody></table>
    <Photos record={r} />
  </div>
}

function Signatures({ names }: { names: string[] }) {
  return <table className="mt-[-1px] w-full table-fixed border-collapse break-inside-avoid"><tbody><tr>{names.map((n) => <td key={n} className={cn(FORM_BORDER, 'h-16 px-2 py-1 align-top text-[11px] font-bold')}>{n}<div className="mt-8 border-t border-dotted border-slate-500 pt-0.5 text-[10px] font-normal text-slate-600">Name / Signature / Date</div></td>)}</tr></tbody></table>
}
