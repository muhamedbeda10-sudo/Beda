// ============================================================================
// §28 — The periodic ratings' workbook: read here, checked in a preview, sent
// in chunks (from the Periodic rating tab).
// ============================================================================

import { useState } from 'react'
import { FileUp, Loader2 } from 'lucide-react'
import { RATING_IMPORT_CHUNK, parseRatingSheet, type RatingImportResult, type RatingImportRow } from '@qc/shared/suppliers'
import { Button, Modal } from '@/components/ui'
import { readWorkbook, WorkbookReadError } from '@/lib/xlsx'
import { importRatings, useInvalidateSuppliers } from '@/services/suppliers'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'

/** The periodic ratings' workbook: read here, checked in a preview, sent in chunks. */
export function ImportRatings({ today, onClose }: { today: string; onClose: () => void }) {
  const { toast } = useApp()
  const { profile } = useAuth()
  const invalidate = useInvalidateSuppliers()
  const [period, setPeriod] = useState(today.slice(0, 4))
  const [ratedOn, setRatedOn] = useState(today)
  const [ratedBy, setRatedBy] = useState(profile?.name ?? '')
  const [sheetRows, setSheetRows] = useState<string[][] | null>(null)
  const [fileName, setFileName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const parsed = sheetRows ? parseRatingSheet(sheetRows, { period: period.trim() || today.slice(0, 4), ratedOn, ratedBy: ratedBy.trim() }) : null
  async function read(file: File | undefined) {
    if (!file) return
    setError('')
    try {
      const book = readWorkbook(new Uint8Array(await file.arrayBuffer()))
      // The first sheet with a supplier column and a criterion.
      const sheet = book.sheets.find((s) => parseRatingSheet(s.rows, { period: 'x', ratedOn: today, ratedBy: '' }).rows.length) ?? book.sheets[0]
      setSheetRows(sheet?.rows ?? [])
      setFileName(`${file.name}${sheet ? ` — ${sheet.name}` : ''}`)
    } catch (e) { setError(e instanceof WorkbookReadError ? e.message : 'That file could not be read as an Excel workbook (.xlsx).') }
  }
  async function send(rows: RatingImportRow[]) {
    setBusy(true)
    const total: RatingImportResult = { created: 0, updated: 0, newSuppliers: 0 }
    try {
      for (let i = 0; i < rows.length; i += RATING_IMPORT_CHUNK) {
        const r = await importRatings(rows.slice(i, i + RATING_IMPORT_CHUNK))
        total.created += r.created; total.updated += r.updated; total.newSuppliers += r.newSuppliers
      }
      toast(`${total.created} ratings added, ${total.updated} corrected${total.newSuppliers ? `, ${total.newSuppliers} new suppliers` : ''}.`, 'success')
      await invalidate()
      onClose()
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not import.', 'error') }
    finally { setBusy(false) }
  }
  const scaleWords = { 1: 'percentages (fractions of 1)', 5: 'marks out of 5', 10: 'marks out of 10', 100: 'marks out of 100' } as const
  return <Modal open size="lg" title="Import the periodic ratings" icon={<FileUp className="h-5 w-5" />} onClose={onClose} footer={<>
    <Button variant="ghost" onClick={onClose}>Cancel</Button>
    <Button variant="primary" disabled={!parsed?.rows.length || busy || !ratedOn} onClick={() => parsed && void send(parsed.rows)}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Import {parsed?.rows.length ?? 0} ratings</Button>
  </>}>
    <div className="space-y-3 text-sm">
      <p className="text-muted">The sheet needs a header row naming the supplier (Supplier / المورد) and the criteria it rates: Quality / الجودة, Price / السعر, Delivery / التسليم, Terms / الشروط. Each mark becomes 0–100; the score is their average. A supplier not on the list is added; one already rated for the period has that rating corrected.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block"><span className="label">Period (when the sheet has none)</span><input className="input" maxLength={40} value={period} onChange={(e) => setPeriod(e.target.value)} /></label>
        <label className="block"><span className="label">Rated on</span><input type="date" className="input" value={ratedOn} max={today} onChange={(e) => setRatedOn(e.target.value)} /></label>
        <label className="block"><span className="label">Rated by</span><input dir="auto" className="input" value={ratedBy} onChange={(e) => setRatedBy(e.target.value)} /></label>
      </div>
      <label className="block"><span className="label">The workbook (.xlsx)</span><input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="block text-sm" onChange={(e) => void read(e.target.files?.[0])} /></label>
      {error && <p role="alert" className="text-danger-600 dark:text-danger-400">{error}</p>}
      {parsed && (parsed.rows.length === 0 ? <p className="text-warning-800 dark:text-warning-300">No ratings found in {fileName}: check its header row.</p> : <>
        <p>{fileName}: <b>{parsed.rows.length}</b> suppliers, read as {scaleWords[parsed.scale]}.</p>
        <div className="max-h-64 overflow-auto rounded-xl ring-1 ring-slate-200 dark:ring-slate-800"><table className="w-full text-xs">
          <thead className="sticky top-0 bg-slate-50 text-muted dark:bg-slate-800"><tr>{['Supplier', 'Period', 'Quality', 'Price', 'Delivery', 'Terms'].map((h) => <th key={h} scope="col" className="px-2 py-1 text-start">{h}</th>)}</tr></thead>
          <tbody>{parsed.rows.slice(0, 200).map((r, i) => <tr key={i} className="border-t border-slate-100 dark:border-slate-800"><td dir="auto" className="px-2 py-1">{r.supplier}</td><td className="px-2">{r.period}</td>
            {[r.quality, r.price, r.delivery, r.terms].map((v, j) => <td key={j} className="px-2 tabular-nums">{v ?? '—'}</td>)}</tr>)}</tbody>
        </table></div>
      </>)}
    </div>
  </Modal>
}

