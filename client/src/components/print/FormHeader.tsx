// ============================================================================
// The head of a controlled form as the factory's paper forms carry it: the
// company's logo, the form's title (English and Arabic), and its document
// control — the form's code, its issue and the issue's date — boxed, so a
// printed NCR, complaint or calibration certificate reads as its paper form.
// Light on paper whatever the theme (usePrint takes the dark theme off).
// ============================================================================

import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export const FORM_BORDER = 'border border-slate-500'
/** A label cell of a form: shaded, bold. */
export const formLabel = cn(FORM_BORDER, 'bg-slate-100 px-2 py-1 align-top text-[11px] font-bold text-slate-900')
/** A value cell of a form. */
export const formValue = cn(FORM_BORDER, 'px-2 py-1 align-top text-[12px] text-slate-900')
/** A section's band across the form. */
export const formBand = cn(FORM_BORDER, 'bg-slate-200 px-2 py-1 text-[12px] font-bold uppercase tracking-wide text-slate-900')

export interface FormControl {
  code: string
  issue?: string
  issueDate?: string
}

export function FormHeader({ title, titleAr, control, extra }: { title: string; titleAr?: string; control: FormControl; extra?: ReactNode }) {
  return <table className="w-full table-fixed border-collapse text-slate-900">
    <colgroup><col className="w-[24%]" /><col className="w-[48%]" /><col className="w-[28%]" /></colgroup>
    <tbody>
      <tr>
        <td rowSpan={3} className={cn(FORM_BORDER, 'p-2 text-center align-middle')}><img src="/brand/logo.svg" alt="Link Misr" className="mx-auto h-10 w-auto max-w-full" /></td>
        <td rowSpan={3} className={cn(FORM_BORDER, 'px-2 py-1 text-center align-middle')}>
          <div className="text-[16px] font-bold leading-tight">{title}</div>
          {titleAr && <div dir="rtl" lang="ar" className="text-[14px] font-bold leading-tight">{titleAr}</div>}
          {extra}
        </td>
        <td className={cn(FORM_BORDER, 'px-2 py-0.5 text-[11px]')}><b>Code:</b> <span dir="ltr">{control.code}</span></td>
      </tr>
      <tr><td className={cn(FORM_BORDER, 'px-2 py-0.5 text-[11px]')}><b>Issue No.:</b> {control.issue || '—'}</td></tr>
      <tr><td className={cn(FORM_BORDER, 'px-2 py-0.5 text-[11px]')}><b>Issue Date:</b> {control.issueDate || '—'}</td></tr>
    </tbody>
  </table>
}

/** A tick box as the paper prints it: ☒ ticked, ☐ not. */
export function Tick({ on, children }: { on: boolean; children: ReactNode }) {
  return <span className="me-3 inline-flex items-center gap-1 whitespace-nowrap"><span aria-hidden className="text-[13px] leading-none">{on ? '☒' : '☐'}</span><span className="sr-only">{on ? 'Ticked: ' : 'Not ticked: '}</span>{children}</span>
}
