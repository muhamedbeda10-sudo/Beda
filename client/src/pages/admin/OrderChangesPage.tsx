import { AdminLayout } from '@/components/admin/AdminLayout'
import { ChangesSection } from '@/components/planning/ChangesSection'

/**
 * §7.7.2 — the order sheet's changes, a page of their own: what each upload and each Access sync changed. The list
 * takes the rest of the window and scrolls inside its card; on a phone, where the filters stand over it, the page
 * scrolls and the card keeps a height one can read.
 */
export function OrderChangesPage() {
  return (
    <AdminLayout title="Order changes" description="What each upload of the order sheet and each Access sync changed: who, when, field by field." needs="view-planning">
      <div className="flex h-[calc(100dvh-10.5rem)] min-h-[40rem] flex-col lg:min-h-[26rem]">
        <ChangesSection />
      </div>
    </AdminLayout>
  )
}
