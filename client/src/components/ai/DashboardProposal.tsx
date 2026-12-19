import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/store/AuthContext'
import { useDashboardLayout } from '@/services/queries'
import { saveDashboardLayout } from '@/services/mutations'
import { Button } from '@/components/ui'
import { dashboardChanges } from './dashboardChanges'

export function DashboardProposal({ json }: { json: string }) {
  const { can } = useAuth()
  const allowed = can('view-dashboard') && can('manage-configuration')
  const query = useDashboardLayout(allowed)
  const qc = useQueryClient()
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  if (!allowed) return null
  if (status) return <p>{status}</p>
  if (!query.data) return <p>{query.isError ? 'Could not load your dashboard.' : 'Loading dashboard…'}</p>
  const base = query.data.layouts
  try {
    const { summary, layouts } = dashboardChanges(base, json)
    const apply = async () => {
      setSaving(true)
      try {
        const latest = await query.refetch({ throwOnError: true })
        if (JSON.stringify(latest.data?.layouts) !== JSON.stringify(base)) {
          setStatus('Dashboard changed. Ask for a new preview.')
          return
        }
        await saveDashboardLayout(qc, layouts)
        setStatus('Saved to your dashboard.')
      } catch { setStatus('Could not save. Check your dashboard and try again.') }
      finally { setSaving(false) }
    }
    return <section className="my-3 space-y-2 rounded-xl border p-3 text-sm">
      <strong>Your dashboard</strong>
      <ul>{summary.map((line,i) => <li key={i}>{line}</li>)}</ul>
      <Button variant="primary" disabled={saving} onClick={() => void apply()}>Apply</Button>
      <Button disabled={saving} onClick={() => setStatus('Discarded.')}>Discard</Button>
    </section>
  } catch (error) { return <p>{error instanceof Error ? error.message : 'Invalid dashboard change.'}</p> }
}
