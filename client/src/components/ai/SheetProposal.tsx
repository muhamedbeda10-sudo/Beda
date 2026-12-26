import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { NON_STANDARD, type SavedCustomSheet } from '@qc/shared/inspectionSheets'
import { Button } from '@/components/ui'
import { api } from '@/lib/api'
import { useApp } from '@/store/AppContext'
import { useAi } from './AiAssistantProvider'

export function SheetProposal() {
  const { sheetPreview: sheet, setSheetPreview } = useAi()
  const qc = useQueryClient()
  const { toast } = useApp()
  const [busy, setBusy] = useState(false)
  if (!sheet) return null
  async function save() {
    setBusy(true)
    try {
      const saved = await api<SavedCustomSheet>('/sessions/custom-sheets', { method: 'POST', body: sheet })
      void qc.invalidateQueries({ queryKey: ['custom-sheets'] })
      toast(`Saved ${saved.name} v${saved.version} in Forms → Customized forms.`, 'success')
      setSheetPreview(null)
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not save sheet.', 'error')
    } finally { setBusy(false) }
  }
  return <section className="m-2 max-h-[40vh] shrink-0 space-y-2 overflow-auto rounded-xl border border-amber-400 p-3 text-sm">
    <strong>{sheet.name} · {sheet.label}</strong>
    <p>{NON_STANDARD}</p>
    <div className="flex overflow-x-auto">{sheet.definition.columns.map(c =>
      <div key={c.field} className="shrink-0 border p-2">{c.label}<div className="text-xs text-muted">{c.field}</div></div>)}</div>
    <p>Save a personal version. Choose the coil and day when opening it.</p>
    <Button variant="primary" disabled={busy} onClick={() => void save()}>Save</Button>
    <Button disabled={busy} onClick={() => setSheetPreview(null)}>Discard</Button>
  </section>
}
