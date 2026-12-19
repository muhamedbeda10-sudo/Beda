import { z } from 'zod'
import { CUSTOM_COLUMNS } from '@qc/shared/inspectionSheets'

const label = z.string().trim().min(1).max(40)
export const customSheetSchema = z.object({
  name: label.max(64),
  label: label.max(100),
  definition: z.object({
    columns: z.array(z.object({ field: z.enum(CUSTOM_COLUMNS), label }).strict()).min(1).max(11)
      .refine(cols => new Set(cols.map(c => c.field)).size === cols.length, 'Choose each column once.'),
  }).strict(),
}).strict()
