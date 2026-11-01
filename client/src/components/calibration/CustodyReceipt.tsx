// ============================================================================
// §27 — The custody receipt of measuring instruments (نموذج استلام عهدة أدوات
// قياس): the paper a holder signs when instruments are handed to them, drawn
// as the factory's sheet — in Arabic, right to left, the logo beside the
// title, one row per instrument (name, device code, factory / department,
// holder, calibration code, last and next calibration, status) and at least
// ten rows, as the sheet has. Opened from an instrument: it lists that
// instrument and, to tick, the holder's other instruments in use; printed
// alone on an A4 page.
// ============================================================================

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2, Printer } from 'lucide-react'
import { CALIBRATION_STATUS_NAMES, type CalibrationItem } from '@qc/shared/calibration'
import { Button, Modal } from '@/components/ui'
import { usePrint } from '@/components/print/usePrint'
import { cn } from '@/lib/utils'
import { fetchAllCalibrationItems } from '@/services/calibration'
import { calDay } from './common'

/** The sheet's rows: at least as many as the paper form has. */
export const CUSTODY_ROWS = 10

const border = 'border border-slate-400 dark:border-slate-600'
const headCell = cn(border, 'bg-slate-100 px-1.5 py-1.5 text-center text-[12px] font-bold text-slate-900 dark:bg-slate-800/70 dark:text-slate-100')
const bodyCell = cn(border, 'h-9 px-1.5 py-1 text-center text-[12px] text-slate-900 dark:text-slate-100')

const COLUMNS: { label: string; value: (i: CalibrationItem) => string; ltr?: boolean }[] = [
  { label: 'اسم الجهاز', value: (i) => i.name },
  { label: 'كود الجهاز', value: (i) => i.deviceCode, ltr: true },
  { label: 'مصنع', value: (i) => i.departmentName },
  { label: 'مستلم الجهاز', value: (i) => i.holder },
  { label: 'كود المعايرة', value: (i) => i.calibrationCode, ltr: true },
  { label: 'تاريخ اخر معايرة', value: (i) => (i.lastCalibratedOn ? calDay(i.lastCalibratedOn) : '') },
  { label: 'تاريخ المعايرة القادمة', value: (i) => (i.nextDueOn ? calDay(i.nextDueOn) : '') },
  { label: 'status', value: (i) => CALIBRATION_STATUS_NAMES[i.status] },
]

export function CustodySheet({ items }: { items: CalibrationItem[] }) {
  const blanks = Math.max(0, CUSTODY_ROWS - items.length)
  return <div dir="rtl" lang="ar" className="custody-sheet w-full text-slate-900 dark:text-slate-100">
    <div className="grid grid-cols-[2fr_1fr] items-stretch">
      <div className={cn(border, 'flex items-center justify-center px-2 py-4 text-center')}>
        <h2 className="text-lg font-bold leading-snug sm:text-xl">نموذج استلام عهدة<br />ادوات قياس</h2>
      </div>
      <div className={cn(border, 'flex items-center justify-center p-2')}><span className="rounded bg-white p-1"><img src="/brand/logo.svg" alt="Link Misr" className="h-10 w-auto max-w-full sm:h-12" /></span></div>
    </div>
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse">
        <thead><tr>
          <th scope="col" className={cn(headCell, 'w-8')}>م</th>
          {COLUMNS.map((c) => <th key={c.label} scope="col" className={headCell} lang={c.label === 'status' ? 'en' : undefined}>{c.label}</th>)}
        </tr></thead>
        <tbody>
          {items.map((item, n) => <tr key={item.id}>
            <td className={cn(bodyCell, 'font-semibold tabular-nums')}>{n + 1}</td>
            {COLUMNS.map((c) => <td key={c.label} className={cn(bodyCell, 'tabular-nums')} dir={c.ltr ? 'ltr' : 'auto'}>{c.value(item)}</td>)}
          </tr>)}
          {Array.from({ length: blanks }, (_, n) => <tr key={`blank-${n}`} aria-hidden="true">
            <td className={cn(bodyCell, 'tabular-nums text-muted')}>{items.length + n + 1}</td>
            {COLUMNS.map((c) => <td key={c.label} className={bodyCell} />)}
          </tr>)}
        </tbody>
      </table>
    </div>
    <div className="mt-8 grid grid-cols-2 gap-6 text-sm">
      <p>توقيع المستلم: <span className="inline-block w-40 border-b border-slate-500 align-bottom" /></p>
      <p>التاريخ: <span className="inline-block w-32 border-b border-slate-500 align-bottom" /></p>
    </div>
  </div>
}

export function CustodyPaper({ items }: { items: CalibrationItem[] }) {
  return <div className="print-sheet"><CustodySheet items={items} /></div>
}

const sameHolder = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase()

/** The receipt of an instrument opened from the plan: it, and the holder's other instruments in use to tick. */
export function CustodyDialog({ item, onClose }: { item: CalibrationItem; onClose: () => void }) {
  const printer = usePrint()
  const holder = item.holder.trim()
  // The holder's instruments in use: searched by name, then kept to this exact holder.
  const others = useQuery({
    queryKey: ['calibration', 'custody', holder.toLocaleLowerCase()],
    queryFn: async () => (await fetchAllCalibrationItems({ q: holder, view: 'plan' })).items
      .filter((i) => i.id !== item.id && !i.scrap && sameHolder(i.holder, holder)),
    enabled: !!holder,
    staleTime: 0,
  })
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const items = useMemo(() => [item, ...(others.data ?? []).filter((i) => picked.has(i.id))], [item, others.data, picked])
  const toggle = (id: string) => setPicked((s) => { const next = new Set(s); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const title = `استلام عهدة ${holder || item.calibrationCode || item.name}`.trim()

  return <>
    <Modal open size="xl" title="Custody receipt (استلام عهدة)" onClose={onClose} footer={<>
      <Button variant="ghost" onClick={onClose}>Close</Button>
      <Button variant="primary" onClick={() => printer.print(<CustodyPaper items={items} />, { title, bare: true })}><Printer className="h-4 w-4" />Print</Button>
    </>}>
      <div className="space-y-4">
        {!holder ? <p role="note" className="text-sm text-muted">This instrument has no holder yet: set “Held by” with Edit to print the receiver’s name.</p>
          : others.isPending ? <p className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" />Looking for {holder}’s other instruments…</p>
          : others.isError ? <p role="alert" className="text-sm text-danger-600">Could not load {holder}’s other instruments. <button type="button" className="underline" onClick={() => void others.refetch()}>Retry</button></p>
          : others.data.length > 0 && <fieldset className="space-y-1">
            <legend className="label">Add <span dir="auto">{holder}</span>’s other instruments in use</legend>
            <div className="grid gap-1 sm:grid-cols-2">{others.data.map((o) => <label key={o.id} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-sm dark:border-slate-700">
              <input type="checkbox" checked={picked.has(o.id)} onChange={() => toggle(o.id)} />
              <span dir="auto" className="min-w-0 truncate">{o.name}</span>
              <span dir="ltr" className="ms-auto shrink-0 text-xs text-muted">{o.calibrationCode}</span>
            </label>)}</div>
          </fieldset>}
        <CustodySheet items={items} />
      </div>
    </Modal>
    {printer.node}
  </>
}
