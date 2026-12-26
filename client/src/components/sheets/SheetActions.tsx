// Forms: Print / PDF and Excel for the pages on the screen, and the blank form.

import { useState, type ReactNode } from 'react'
import { FileSpreadsheet, FileText, Loader2, Printer } from 'lucide-react'
import { BUILTIN_RESOLVED_STYLE, type ResolvedReportStyle } from '@qc/shared/reportStyles'
import { Button } from '@/components/ui'
import { usePrint } from '@/components/print/usePrint'
import { saveBlob } from '@/lib/utils'
import { loadFormMedia, writeFormWorkbook } from '@/lib/xlsxForm'
import { useApp } from '@/store/AppContext'
import { useAuth } from '@/store/AuthContext'
import { PaperSheets } from './GridSheet'
import type { GPage } from './grid'

/** The forms lie on the page. */
const LANDSCAPE: ResolvedReportStyle = { ...BUILTIN_RESOLVED_STYLE, spec: { ...BUILTIN_RESOLVED_STYLE.spec, orientation: 'landscape' } }

/** Prints forms: `print(pages, title)`, and the `node` that has to be on the page. */
export function useSheetPrint() {
  const printer = usePrint()
  return {
    print: (pages: GPage[], title: string, day?: string) => printer.print(<PaperSheets pages={pages} />, { title, day, style: LANDSCAPE, bare: true }),
    node: printer.node,
  }
}

/** `first`: another button leads, and Print steps back. `blankOnly`: the form was changed by hand, so it is printed by issuing it alone. */
export function SheetActions({ pages, title, day, blank, first, blankOnly = false }: { pages: GPage[] | null; title: string; day?: string; blank?: () => GPage[]; first?: ReactNode; blankOnly?: boolean }) {
  const { can } = useAuth()
  const { toast } = useApp()
  const printer = useSheetPrint()
  const [busy, setBusy] = useState(false)
  const excel = async () => {
    if (!pages || busy) return
    setBusy(true)
    try {
      const bytes = writeFormWorkbook(pages, await loadFormMedia(pages))
      saveBlob(`${title}${day ? ` ${day}` : ''}.xlsx`.replace(/[\\/:*?"<>|]/g, ' '), new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The workbook could not be made.', 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {first}
      {!blankOnly && (
        <Button variant={first ? 'secondary' : 'primary'} disabled={!pages} onClick={() => pages && printer.print(pages, title, day)}>
          <Printer className="h-4 w-4" /> Print / PDF
        </Button>
      )}
      {!blankOnly && can('export-records') && (
        <Button disabled={!pages || busy} onClick={() => void excel()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />} Excel
        </Button>
      )}
      {blank && (
        <Button variant="ghost" onClick={() => printer.print(blank(), `${title} (blank)`)}>
          <FileText className="h-4 w-4" /> Blank form
        </Button>
      )}
      {printer.node}
    </div>
  )
}
