// ============================================================================
// Energy (a trial): the factory's electricity from its meters in TedEn CP —
// this month's consumption and cost, every meter, the two production lines,
// cost, trends and today live. Read-only, through the n8n proxy
// (lib/tedEnergy.ts); it changes nothing anywhere. Arabic and right to left,
// for the factory staff who read it, mostly on phones.
// ============================================================================

import '@/components/ai/fonts'
import { Navigate, useParams } from 'react-router-dom'
import { Activity, Coins, Cpu, Factory, LayoutDashboard, LineChart } from 'lucide-react'
import { SectionTabs, type SectionTab } from '@/components/layout/SectionTabs'
import { OverviewTab } from '@/components/energy/OverviewTab'
import { MachinesTab } from '@/components/energy/MachinesTab'
import { LinesTab } from '@/components/energy/LinesTab'
import { CostTab } from '@/components/energy/CostTab'
import { TrendsTab } from '@/components/energy/TrendsTab'
import { LiveTab } from '@/components/energy/LiveTab'
import { CHARTS_LTR } from '@/components/energy/common'
import { cn } from '@/lib/utils'

interface Part extends SectionTab {
  render: () => JSX.Element
}

export const ENERGY_PARTS: readonly Part[] = [
  { key: 'overview', label: 'نظرة عامة', icon: LayoutDashboard, hint: 'استهلاك وتكلفة الشهر، آخر 30 يوم، ونصيب كل خط', render: () => <OverviewTab /> },
  { key: 'machines', label: 'العدادات', icon: Cpu, hint: 'استهلاك كل عداد النهارده وآخر 7 أيام، ومنحنى كل واحد', render: () => <MachinesTab /> },
  { key: 'lines', label: 'الخطوط', icon: Factory, hint: 'LinkMisr2 مقابل FreeCool: اليوم، الأسبوع، الشهور، التكلفة والفئات', render: () => <LinesTab /> },
  { key: 'cost', label: 'التكلفة', icon: Coins, hint: 'التكلفة شهر بشهر، السنة دي مقابل اللي فاتت، وتقدير آخر الشهر', render: () => <CostTab /> },
  { key: 'trends', label: 'الاتجاهات', icon: LineChart, hint: 'آخر 12 شهر، آخر 30 يوم، أيام الأسبوع وساعات الذروة', render: () => <TrendsTab /> },
  { key: 'live', label: 'مباشر', icon: Activity, hint: 'النهارده كل 15 دقيقة، الحمل الحالي لكل عداد، والقراءات الشاذة', render: () => <LiveTab /> },
]

/** The overview is the tab opened bare; every other part has its own address. */
const pathOf = (key: string) => (key === 'overview' ? '/energy' : `/energy/${key}`)

export function EnergyPage() {
  const { section } = useParams()
  const current = ENERGY_PARTS.find((p) => p.key === (section ?? 'overview'))
  if (!current || section === 'overview') return <Navigate to="/energy" replace />
  return (
    <div dir="rtl" lang="ar" className={cn('ai-type mx-auto flex w-full max-w-7xl flex-col gap-4', CHARTS_LTR)}>
      <SectionTabs name="الطاقة" tabs={ENERGY_PARTS} current={current} pathOf={pathOf} />
      <div key={current.key} className="min-w-0 animate-page-in">
        {current.render()}
      </div>
    </div>
  )
}
