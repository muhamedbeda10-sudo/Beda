// ============================================================================
// An NCR (F-QHSE-03-01) or a customer complaint (F-Q-03-01) printed as its
// paper form — the factory's own Excel forms, cell for cell: the same head,
// the same rows in the same order with their English and Arabic labels, the
// same tick boxes, and the form's code, issue and issue date in the foot (the
// snapshot the record was saved with). What was left empty prints as an empty
// box, to be filled by hand if need be. What the app adds to the paper (an
// NCR's type and status, a complaint's NCR) sits in the blank row the forms
// leave under their head.
// ============================================================================

import { Fragment, type ReactNode } from 'react'
import { COMPLAINT_ISSUES, NCR_DISPOSITIONS, NCR_SOURCES, NCR_TYPE_LABELS, QUALITY_SECTIONS, QUALITY_STATUS_LABELS, type ComplaintIssue, type NcrSource, type QualityRecord } from '@qc/shared/qualityRecords'
import { cn } from '@/lib/utils'

/** The form is a grid of 12 columns, as the sheets are laid out; a cell spans some of them. */
const COLS = 12
const line = 'border border-black'
const cell = cn(line, 'px-1.5 py-[3px] align-middle text-[10.5px] leading-snug text-black')
const bold = 'font-bold'
const band = cn(cell, 'bg-[#d9d9d9] text-center font-bold')

function C({ span, className, children, rowSpan, dir }: { span: number; className?: string; children?: ReactNode; rowSpan?: number; dir?: 'rtl' | 'ltr' | 'auto' }) {
  return <td colSpan={span} rowSpan={rowSpan} dir={dir} className={cn(cell, className)}>{children ?? ' '}</td>
}
/** An answer as written: kept on its lines, the language finding its own direction. */
const V = ({ children }: { children?: string }) => <span dir="auto" className="whitespace-pre-wrap break-words">{children || ' '}</span>
/** A tick box as the form draws it. */
const Box = ({ on }: { on: boolean }) => <span aria-label={on ? 'ticked' : 'not ticked'} className="inline-block text-[13px] leading-none">{on ? '☒' : '☐'}</span>
const Ar = ({ children }: { children: ReactNode }) => <span dir="rtl" lang="ar">{children}</span>

/** A day as the forms write it: 17/11/2022 (the NCR), 1-Apr-16 (the complaint). */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function day(iso: string | undefined, style: 'dmy' | 'short'): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '')
  if (!m) return iso ?? ''
  return style === 'dmy' ? `${m[3]}/${m[2]}/${m[1]}` : `${Number(m[3])}-${MONTHS[Number(m[2]) - 1]}-${m[1].slice(2)}`
}

function photos(r: QualityRecord): number {
  return r.imageIds.length + QUALITY_SECTIONS[r.kind].reduce((sum, s) => sum + (r.sectionImageIds[s]?.length ?? 0), 0)
}

function Sheet({ children }: { children: ReactNode }) {
  return <div className="print-sheet quality-form bg-white text-black" style={{ fontFamily: "Calibri, Carlito, Arial, 'IBM Plex Sans Arabic', sans-serif" }}>
    <table className="w-full table-fixed border-collapse">
      <colgroup>{Array.from({ length: COLS }, (_, i) => <col key={i} style={{ width: `${100 / COLS}%` }} />)}</colgroup>
      <tbody>{children}</tbody>
    </table>
  </div>
}

// ---- The NCR: "Non-Conformity Report & Corrective Action Follow up" ----------------------------

/** The source boxes, three to a row, as the form places them (English, Arabic). */
const SOURCE_GRID: [NcrSource, string, string][][] = [
  [['Product non-conformity', 'Product non-conformity', 'منتج غير مطابق'], ['Incident', 'Incident', 'حادثة أثناء العملية'], ['Customer complaint', 'Customer Complain', 'شكوي عميل']],
  [['Environmental incident', 'Environmental Incident', 'حادثة بيئية'], ['Suggestion for improvement', 'Suggestion for Improvement', 'أقتراح للتحسين'], ['Other', 'Other', 'أخري']],
  [['Internal audit', 'Internal Audit', 'مراجعة داخلية'], ['External audit', 'External Audit', 'مراجعة خارجية']],
]
const DISPOSITION_WORDS: Record<typeof NCR_DISPOSITIONS[number], [string, string]> = {
  Scrap: ['Scrap', 'تكهين'], Replacement: ['replacement', 'إستبدال'], Repair: ['Repair', 'اصلاح'], Concession: ['Concession', 'يقبل بتجاوز'],
}

function NcrForm({ r }: { r: QualityRecord }) {
  const d = r.data
  if (d.kind !== 'ncr') return null
  const actions = d.correctiveActions.length >= 4 ? d.correctiveActions : [...d.correctiveActions, ...Array.from({ length: 4 - d.correctiveActions.length }, () => null)]
  const n = photos(r)
  return <Sheet>
    {/* The head: logo, title, department. */}
    <tr className="h-14">
      <C span={3} className="text-center"><img src="/brand/logo.svg" alt="LinkMisr — Advanced Storage Solutions" className="mx-auto h-9 w-auto max-w-full" /></C>
      <C span={6} className="text-center text-[13px] font-bold">Non-Conformity Report &amp; Corrective Action Follow up</C>
      <C span={3} className="text-center text-[12px] font-bold">Quality Department</C>
    </tr>
    <tr>
      <C span={1} className={bold}>Date:</C><C span={3}><V>{day(r.date, 'dmy')}</V></C><C span={1} dir="rtl" className={bold}>التاريخ:</C>
      <C span={2} className={bold}>Report NO.</C><C span={3}><V>{r.reference}</V></C><C span={2} dir="rtl" className={bold}>رقم التقرير:</C>
    </tr>
    <tr>
      <C span={1} className={bold}>Factory:</C><C span={2}><V>{d.factories.join(', ')}</V></C><C span={1} dir="rtl" className={bold}>المصنع:</C>
      <C span={3}><V>{d.machines.map((m) => m.displayName || m.code).join(', ')}</V></C><C span={1} dir="rtl" className={bold}>الماكينة:</C>
      <C span={1} className={bold}>CUS :</C><C span={2}><V>{[d.customer, d.orderNumber].filter(Boolean).join(' — ')}</V></C><C span={1} dir="rtl" className={bold}>العملية:</C>
    </tr>
    <tr>
      <C span={1} className={bold}>Raised By:</C><C span={3}><V>{d.raisedBy}</V></C><C span={1} dir="rtl" className={bold}>من:</C>
      <C span={2} className={bold}>Assigned to:</C><C span={3}><V>{d.assignedTo}</V></C><C span={2} dir="rtl" className={bold}>الي:</C>
    </tr>
    {/* The form's blank row: what the app adds. */}
    <tr>
      <C span={12} className="text-[9.5px]">
        {(['internal', 'external'] as const).map((t) => <span key={t} className="me-3"><Box on={(d.ncrType ?? 'internal') === t} /> {NCR_TYPE_LABELS[t]}</span>)}
        <span className="me-3">· Status: {QUALITY_STATUS_LABELS[r.status]}</span>
        {r.linkedRecord && <span>· Customer complaint {r.linkedRecord.reference}</span>}
        {d.process && <span> · Process: {d.process}</span>}
      </C>
    </tr>

    <tr><td colSpan={COLS} className={band}><Ar>مصدر عدم المطابقة</Ar>&nbsp;&nbsp; Source of Non-Conformity</td></tr>
    {SOURCE_GRID.map((row, i) => <tr key={i}>
      {row.map(([key, en, ar]) => <C key={key} span={4}><span className="flex items-center justify-between gap-1"><span>{en} <Ar>{ar}</Ar></span><Box on={d.sources.includes(key)} /></span></C>)}
      {row.length < 3 && <C span={4}>{d.sources.includes('Other') && d.sourceOther ? <V>{`Other: ${d.sourceOther}`}</V> : null}</C>}
    </tr>)}
    <tr><C span={12} className="text-center font-bold">In case of selecting product non-conformity, state the total &amp; rejected quantity <Ar>في حالة اختيار منتج غير مطابق , حدد الكمية الكلية و الكمية المرفوضة</Ar></C></tr>
    <tr>
      <C span={1} className={bold}>Total QTY:</C><C span={3}><V>{d.totalQuantity}</V></C><C span={2} dir="rtl" className={bold}>الكمية الكلية :</C>
      <C span={2} className={bold}>Rejected QTY:</C><C span={2}><V>{d.rejectedQuantity}</V></C><C span={2} dir="rtl" className={bold}>الكمية المرفوضة:</C>
    </tr>

    <tr><td colSpan={COLS} className={band}>Description of Non - Conformity <Ar>وصف حالة عدم المطابقة</Ar></td></tr>
    <tr className="h-20"><C span={12} className="align-top"><V>{d.description}</V></C></tr>

    <tr><td colSpan={COLS} className={band}>Proposed Immediate actions (Correction) <Ar>اجراء سريع لازالة حالة عدم المطابقة</Ar></td></tr>
    <tr className="h-12"><C span={12} className="align-top"><V>{d.immediateAction}</V></C></tr>
    <tr>
      <C span={3} className={bold}>Responsible Person <Ar>الشخص المسوؤل</Ar> :</C><C span={5}><V>{d.responsiblePerson}</V></C>
      <C span={2} className={bold}>Date <Ar>التاريخ</Ar>:</C><C span={2}><V>{day(d.correctionDate, 'dmy')}</V></C>
    </tr>
    <tr>
      {NCR_DISPOSITIONS.map((k) => <C key={k} span={3} className="text-center"><span className="flex items-center justify-around"><span>{DISPOSITION_WORDS[k][0]}<br /><Ar>{DISPOSITION_WORDS[k][1]}</Ar></span><Box on={d.dispositions.includes(k)} /></span></C>)}
    </tr>
    <tr>
      <C span={5} className="text-center font-bold">Corrective Action Required</C>
      <C span={4} className="text-center font-bold">Yes <Box on={d.correctiveActionRequired === true} /></C>
      <C span={3} className="text-center font-bold">NO <Box on={d.correctiveActionRequired === false} /></C>
    </tr>

    <tr><td colSpan={COLS} className={band}>Root Cause <Ar>السبب الجذري</Ar></td></tr>
    <tr className="h-20"><C span={12} className="align-top"><V>{d.rootCause}</V></C></tr>
    <tr>
      <C span={2} className={bold}>Completed By:</C><C span={6}><V>{d.completedBy}</V></C><C span={4} dir="rtl" className={bold}>مسئول التنفيذ:</C>
    </tr>

    <tr><td colSpan={COLS} className={band}>Corrective Actions <Ar>الاجراءات التصحيحية</Ar></td></tr>
    <tr>
      <C span={1} className="text-center font-bold">No.</C><C span={6} className="text-center font-bold">Action</C>
      <C span={3} className="text-center font-bold">Responsibility</C><C span={2} className="text-center font-bold">Completion Date</C>
    </tr>
    {actions.map((a, i) => <tr key={i} className="break-inside-avoid">
      <C span={1} className="text-center">{i + 1}</C><C span={6}><V>{a?.description}</V></C>
      <C span={3}><V>{a?.responsibility}</V></C><C span={2} className="text-center"><V>{day(a?.completionDate, 'dmy')}</V></C>
    </tr>)}

    <tr><td colSpan={COLS} className={band}>Effectiveness of Actions <Ar>فاعلية الاجراءات المنفذة</Ar></td></tr>
    <tr className="h-14"><C span={12} className="align-top"><V>{d.effectivenessDetails}</V></C></tr>
    <tr>
      <C span={4}><span className="flex items-center justify-between">Effective <Ar>فعال</Ar><Box on={d.effectiveness === 'Effective'} /></span></C>
      <C span={4}><span className="flex items-center justify-between">Not Effective <Ar>غير فعال</Ar><Box on={d.effectiveness === 'Not Effective'} /></span></C>
      <C span={1} className={bold}>Date:</C><C span={2}><V>{day(d.effectivenessDate, 'dmy')}</V></C><C span={1} dir="rtl" className={bold}>التاريخ:</C>
    </tr>

    <tr>
      <C span={3} className="text-center font-bold">Form Code</C><C span={2} className="text-center font-bold">{r.form.code}</C>
      <C span={2} className="text-center font-bold">Issue NO. {r.form.issue}</C><C span={2} className="text-center font-bold">Issue Date</C>
      <C span={3} className="text-center font-bold">{day(r.form.issueDate, 'dmy')}</C>
    </tr>
    {n > 0 && <tr><td colSpan={COLS} className="pt-1 text-[9px] text-black">{n} photo{n === 1 ? '' : 's'} attached in the application ({r.reference}).</td></tr>}
  </Sheet>
}

// ---- The customer complaint: "Customer complaint handling — Complaint form" --------------------

/** The product issues, four to a row, as the form heads them (English | Arabic). */
const ISSUE_GRID: [ComplaintIssue, string, string][][] = [
  [['Deflection defects', 'Deflection  defects', 'عيوب تقوس'], ['Inclusions / punctual', 'Inclusions / punctual', 'شوائب'], ['Surface defects', 'Surface defects', 'عيوب فى السطح'], ['Installation', 'Installation', 'تركيب']],
  [['Dimensions', 'Dimensions', 'ابعاد'], ['Packaging', 'Packaging', 'تغليف وتعبئة'], ['Loading damage', 'Breakaging /Loading', 'عيوب ناتجة من التحميل'], ['Other', 'Other', 'اخرى']],
]

function ComplaintForm({ r }: { r: QualityRecord }) {
  const d = r.data
  if (d.kind !== 'customer-complaint') return null
  const n = photos(r)
  const pair = (label: ReactNode, value: string | undefined, labelSpan = 3) => <><C span={labelSpan} className={bold}>{label}</C><C span={6 - labelSpan}><V>{value}</V></C></>
  return <Sheet>
    <tr>
      <C span={3} className="text-center text-[11.5px] font-bold"><span className="text-[#1f4fb5]">Link</span><span className="text-[#e11d2a]">Misr</span> International</C>
      <C span={6} className="text-center text-[11.5px] font-bold">Customer complaint handling</C>
      <C span={3} rowSpan={2} className="text-center"><img src="/brand/logo.svg" alt="LinkMisr — Advanced Storage Solutions" className="mx-auto h-10 w-auto max-w-full" /></C>
    </tr>
    <tr>
      <C span={3} className="text-center text-[11.5px] font-bold">Quality Department</C>
      <C span={6} className="text-center text-[11.5px] font-bold">Complaint form (<Ar>نموذج شكوى عميل</Ar>)</C>
    </tr>
    {/* The form's blank row: what the app adds. */}
    <tr><C span={12} className="text-[9.5px]">Status: {QUALITY_STATUS_LABELS[r.status]}{r.linkedRecord ? ` · External NCR ${r.linkedRecord.reference}` : ''}</C></tr>
    <tr>{pair(<>Customer Name (<Ar>اسم العميل</Ar>):</>, d.customer)}{pair(<>Customer complain serial number:</>, r.reference, 4)}</tr>
    <tr>{pair(<>Contact person (<Ar>الشخص المسئول</Ar>):</>, d.contactPerson)}{pair(<>E-mail (<Ar>البريد الالكترونى</Ar>):</>, d.email)}</tr>
    <tr>{pair(<>Tel: No (<Ar>رقم الهاتف</Ar>):</>, d.telephone)}<C span={6} /></tr>
    <tr><C span={12} className="py-1.5 text-[11.5px] font-bold">Product Details (<Ar>بيانات المنتج</Ar>)</C></tr>
    <tr>{pair(<>Product Name (<Ar>اسم المنتج</Ar>):</>, [d.productName, d.itemCode].filter(Boolean).join(' — '))}{pair(<>Order No (<Ar>رقم العملية</Ar>):</>, d.orderNumber)}</tr>
    <tr>{pair(<>Dimensions (<Ar>الابعاد</Ar>):</>, (d.dimensions ?? []).join(', '))}{pair(<>Invoice No (<Ar>رقم الفاتورة</Ar>):</>, d.invoiceNumber)}</tr>
    <tr>{pair(<>Colour (<Ar>اللون</Ar>):</>, (d.colour ?? []).join(', '))}{pair(<>Invoice date (<Ar>تاريخ الفاتورة</Ar>):</>, day(d.invoiceDate, 'dmy'))}</tr>
    <tr>{pair(<>Quantity (<Ar>الكمية</Ar>):</>, d.quantity)}{pair(<>Date of complaint (<Ar>تاريخ المشكلة</Ar>):</>, day(r.date, 'dmy'), 4)}</tr>

    <tr className="h-16"><C span={12} className="align-top"><div className="font-bold">Non-compliance details (<Ar>تفاصيل الشكوى</Ar>)</div><V>{d.nonComplianceDetails}</V></C></tr>
    <tr className="h-12"><C span={12} className="align-top"><div className="font-bold">Product issue (<Ar>مشكلة منتج</Ar>)</div>{d.issueOther ? <V>{`Other: ${d.issueOther}`}</V> : null}</C></tr>
    {ISSUE_GRID.map((row, i) => <Fragment key={i}>
      <tr>{row.map(([, en, ar]) => <C key={en} span={3} className="text-center font-bold" ><span style={{ fontFamily: "'Times New Roman', Times, serif" }}>{en}<br /><Ar>{ar}</Ar></span></C>)}</tr>
      <tr className="h-6">{row.map(([key]) => <C key={key} span={3} className="text-center text-[13px] font-bold">{d.issues.includes(key) ? '✔' : null}</C>)}</tr>
    </Fragment>)}

    <tr className="h-24"><C span={12} className="align-top">
      <div className="font-bold">Observations / Description(<Ar>ملاحظات / وصف للمشكلة</Ar>):</div>
      <div className="text-[9px] italic text-[#555]">The detailed deccription / observation, the processed quanitities &amp; the lost/replaced quantities to be filled-up here below</div>
      <V>{d.description}</V>
    </C></tr>
    <tr><C span={4} className={bold}>Quantity processed (<Ar>الكمية المنتجة</Ar>):</C><C span={8}><V>{d.processedQuantity}</V></C></tr>
    <tr><C span={4} className={bold}>Quantity lost/replaced (<Ar>الكمية المعيبة</Ar>):</C><C span={8}><V>{d.lostQuantity}</V></C></tr>
    <tr>
      <C span={4} className="text-center"><b>Date(<Ar>التاريخ</Ar>):</b> <V>{day(d.reportDate, 'dmy')}</V></C>
      <C span={4}><b>Name(<Ar>الاسم</Ar>):</b> <V>{d.reportName}</V></C>
      <C span={4}><b>Signature(<Ar>التوقيع</Ar>):</b> <V>{d.signature}</V></C>
    </tr>
    <tr><C span={12} className={bold}>Necessary Documents / Info(<Ar>المستندات والبيانات الهامة</Ar>).</C></tr>
    <tr><C span={6}>Invoice copy OR invoice number (<Ar>صورة الفاتورة - رقم الفاتورة</Ar>):</C><C span={6}><V>{d.invoiceNumber}</V></C></tr>
    <tr><C span={6}>Photos – if available (<Ar>امكانية اتاحة صور للمشكلة</Ar>):</C><C span={6}>{n ? `${n} photo${n === 1 ? '' : 's'} in the application (${r.reference})` : null}</C></tr>
    <tr>
      <C span={2} className="text-center font-bold">Form Code:</C><C span={2} className="text-center font-bold">{r.form.code}</C>
      <C span={3} className="text-center font-bold">ISSUE NO.: {r.form.issue}</C><C span={3} className="text-center font-bold">Issue date:</C>
      <C span={2} className="text-center font-bold">{day(r.form.issueDate, 'short')}</C>
    </tr>
  </Sheet>
}

export function QualityFormPaper({ record }: { record: QualityRecord }) {
  return record.kind === 'ncr' ? <NcrForm r={record} /> : <ComplaintForm r={record} />
}

/** The labels the forms print, for a check that every option the app offers has its box on paper. */
export const PRINTED_OPTIONS = {
  sources: SOURCE_GRID.flat().map(([k]) => k),
  issues: ISSUE_GRID.flat().map(([k]) => k),
  all: { sources: NCR_SOURCES, issues: COMPLAINT_ISSUES },
}
