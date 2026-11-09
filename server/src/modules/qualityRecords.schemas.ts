import { z } from 'zod'
import { COMPLAINT_ISSUES, EFFECTIVENESS, NCR_DISPOSITIONS, NCR_SOURCES, NCR_TYPES, QUALITY_IMAGES_PER_SECTION, QUALITY_SECTIONS, QUALITY_STATUSES } from '@qc/shared/qualityRecords'

export const qualityDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const d = new Date(`${s}T00:00:00Z`)
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s && s >= '0001-01-01'
}, 'Choose a valid date.')
const optionalDay = z.union([z.literal(''), qualityDay]).default('')
const text = (max = 4000) => z.string().trim().max(max).default('')
const required = (max = 4000) => z.string().trim().min(1).max(max)
const unique = <T>(v: T[]) => Array.from(new Set(v))
/** A list picked from options (or added): a value written as text before is a list of one. */
const picked = (max = 200) => z.preprocess(
  (v) => (typeof v === 'string' ? v.split(/[,،\n]/) : v),
  z.array(z.string().trim().max(max)).max(50).default([]).transform((v) => unique(v.filter(Boolean))),
)
const choices = <T extends readonly [string, ...string[]]>(values: T) => z.array(z.enum(values)).max(values.length).default([]).transform(unique)

export const ncrDataSchema = z.object({
  kind: z.literal('ncr'), ncrType: z.enum(NCR_TYPES).default('internal'), orderNumber: text(500), customer: text(500),
  factories: z.array(required(120)).max(100).default([]).transform((v) => unique(v).sort()),
  machineIds: z.array(z.string().uuid()).max(500).default([]).transform((v) => unique(v).sort()),
  process: text(200), raisedBy: required(200), assignedTo: text(200),
  sources: choices(NCR_SOURCES).refine((v) => v.length > 0, 'Select a source.'), sourceOther: text(500),
  totalQuantity: text(200), rejectedQuantity: text(200), description: required(),
  immediateAction: text(), responsiblePerson: text(200), dispositions: choices(NCR_DISPOSITIONS),
  correctiveActionRequired: z.boolean().nullable().default(null), correctionDate: optionalDay, rootCause: text(), completedBy: text(200),
  correctiveActions: z.array(z.object({ description: required(2000), responsibility: text(200), completionDate: optionalDay })).max(50).default([]),
  effectivenessDetails: text(), effectiveness: z.enum(EFFECTIVENESS).default('Pending'), effectivenessDate: optionalDay,
}).superRefine((v, ctx) => {
  if (v.sources.includes('Product non-conformity')) {
    if (!v.totalQuantity) ctx.addIssue({ code: 'custom', path: ['totalQuantity'], message: 'Enter the total quantity.' })
    if (!v.rejectedQuantity) ctx.addIssue({ code: 'custom', path: ['rejectedQuantity'], message: 'Enter the rejected quantity.' })
    if (/^-?\d+(\.\d+)?$/.test(v.totalQuantity) && /^-?\d+(\.\d+)?$/.test(v.rejectedQuantity)) {
      const total = Number(v.totalQuantity), rejected = Number(v.rejectedQuantity)
      if (total < 0 || rejected < 0 || rejected > total) ctx.addIssue({ code: 'custom', path: ['rejectedQuantity'], message: 'Rejected quantity must be between zero and the total quantity.' })
    }
  }
  if (v.effectiveness !== 'Pending' && !v.effectivenessDate) ctx.addIssue({ code: 'custom', path: ['effectivenessDate'], message: 'Enter the effectiveness check date.' })
})

export const complaintDataSchema = z.object({
  kind: z.literal('customer-complaint'), orderNumber: required(500), customer: text(500), productName: required(1000), itemCode: text(500),
  contactPerson: text(200), email: z.union([z.literal(''), z.string().trim().email().max(320)]).default(''), telephone: text(80),
  dimensions: picked(), colour: picked(), invoiceNumber: text(200), invoiceDate: optionalDay, quantity: text(200), nonComplianceDetails: text(),
  issues: choices(COMPLAINT_ISSUES).refine((v) => v.length > 0, 'Select a product issue.'), issueOther: text(500), description: required(),
  processedQuantity: text(200), lostQuantity: text(200), reportDate: optionalDay, reportName: text(200), signature: text(500),
})
const imageList = z.array(z.string().uuid()).max(QUALITY_IMAGES_PER_SECTION).default([]).transform(unique)
const allSections = [...QUALITY_SECTIONS.ncr, ...QUALITY_SECTIONS['customer-complaint']] as [string, ...string[]]
export const qualitySaveSchema = z.object({
  reference: text(120), date: qualityDay, data: z.unknown(), status: z.enum(QUALITY_STATUSES).default('open'),
  imageIds: imageList,
  sectionImageIds: z.record(z.enum(allSections), imageList).default({}),
})

/** §29 — what an NCR's response link writes: the correction, the corrective action, and who wrote them. */
export const ncrResponseSchema = z.object({
  respondentName: required(200),
  immediateAction: required(),
  responsiblePerson: text(200),
  correctionDate: optionalDay,
  rootCause: text(),
  correctiveActions: z.array(z.object({ description: required(2000), responsibility: text(200), completionDate: optionalDay })).max(50).default([]),
  // Optional: a page opened before these were asked sends neither, and the NCR keeps what it holds.
  dispositions: z.array(z.enum(NCR_DISPOSITIONS)).max(NCR_DISPOSITIONS.length).transform(unique).optional(),
  correctiveActionRequired: z.boolean().nullable().optional(),
})
