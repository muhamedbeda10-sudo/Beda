// Where Planning's addresses lead while the module is closed (shared/planningSwitch.ts): old alerts in the bell, links
// in the assistant's earlier answers and bookmarks still name them.

import { Link } from 'react-router-dom'
import { ChartGantt, FileClock } from 'lucide-react'
import { Card, EmptyState } from '@/components/ui'
import { useAuth } from '@/store/AuthContext'

export function PlanningClosedPage() {
  const { can } = useAuth()
  return (
    <Card className="mx-auto mt-6 max-w-xl">
      <EmptyState
        icon={<ChartGantt className="h-10 w-10" />}
        title="Planning is closed"
        hint="It is no longer part of the application. What was recorded in it is kept."
        action={
          can('view-planning') ? (
            <Link to="/admin/order-changes" className="btn-secondary min-h-[44px]">
              <FileClock className="h-4 w-4" /> Open Order changes
            </Link>
          ) : undefined
        }
      />
    </Card>
  )
}
