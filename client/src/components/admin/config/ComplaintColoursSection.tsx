// ============================================================================
// The colours a customer complaint is picked from. While the list is empty
// the complaint still offers the colours the production orders carry.
// ============================================================================

import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button, Card } from '@/components/ui'
import { useAddQualityListValue, useDeleteQualityListValue, useQualityLists } from '@/services/qualityRecords'
import { useApp } from '@/store/AppContext'

export function ComplaintColoursSection() {
  const { toast } = useApp()
  const lists = useQualityLists()
  const add = useAddQualityListValue()
  const remove = useDeleteQualityListValue()
  const [typed, setTyped] = useState('')
  const colours = (lists.data ?? []).filter((l) => l.list === 'colour')
  async function addColour() {
    const value = typed.trim()
    if (!value) return
    try { await add.mutateAsync({ list: 'colour', value }); setTyped('') } catch (error) { toast(error instanceof Error ? error.message : 'Could not add.', 'error') }
  }
  return <Card className="space-y-3 p-4">
    <div>
      <h2 className="text-base font-semibold">Complaint colours</h2>
      <p className="text-sm text-muted">The colours a customer complaint picks from. {colours.length ? '' : 'While this list is empty, complaints offer the colours on the production orders.'}</p>
    </div>
    {lists.isError && <p role="alert" className="text-sm text-danger-600">{lists.error.message}</p>}
    <div className="flex flex-wrap gap-1.5">{colours.map((l) => <span key={l.id} className="inline-flex items-center gap-1 rounded-md bg-slate-100 py-0.5 pl-2 pr-0.5 text-sm dark:bg-slate-800">
      <span dir="auto">{l.value}</span><button type="button" className="rounded p-1.5 hover:bg-slate-200 disabled:opacity-50 dark:hover:bg-slate-700 touch:p-2.5" aria-label={`Remove ${l.value}`} disabled={remove.isPending} onClick={() => void remove.mutateAsync(l.id).catch((e: Error) => toast(e.message, 'error'))}><X className="h-3.5 w-3.5" /></button>
    </span>)}</div>
    <form className="flex max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); void addColour() }}>
      <input dir="auto" className="input h-10 py-1" aria-label="Add a colour" placeholder="Add a colour…" maxLength={120} value={typed} onChange={(e) => setTyped(e.target.value)} />
      <Button type="submit" disabled={!typed.trim() || add.isPending}><Plus className="h-4 w-4" />Add</Button>
    </form>
  </Card>
}
