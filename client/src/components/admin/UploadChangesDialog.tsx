// §7.7.2 — shown as soon as an upload of the order sheet ends, when it changed anything: what it changed, the
// material changes first (order / line, old → new), then the other fields, then the lines added, removed and left
// out, with the counts. The list scrolls; the full history is one click away (Administration → Order changes, on this upload).

import type { ReactNode } from 'react'
import { ArrowRight, History } from 'lucide-react'
import { orderFieldLabel } from '@qc/shared/orderChanges'
import type { OrderChangeRow } from '@qc/shared/orderChangesApi'
import { Button, Modal } from '@/components/ui'
import { changeValueText, lineName, uploadCountsText, type UploadChangeSummary } from './uploadChanges'

export function UploadChangesDialog({
  summary,
  timeZone,
  canOpenHistory,
  onOpenHistory,
  onClose,
}: {
  summary: UploadChangeSummary | null
  timeZone: string
  /** Whether this person may open Order changes (view-planning); the button says why it cannot when not. */
  canOpenHistory: boolean
  onOpenHistory: (batchId: string) => void
  onClose: () => void
}) {
  if (!summary) return null
  const s = summary
  const value = (r: OrderChangeRow, v: string | null) => changeValueText(r.field, v, timeZone)
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      icon={<History className="h-5 w-5" />}
      title={
        <>
          What this upload changed
          {s.fileName && <span className="block truncate text-sm font-normal text-muted">{s.fileName}</span>}
        </>
      }
      footer={
        <>
          <Button className="min-h-[44px]" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            className="min-h-[44px]"
            disabled={!canOpenHistory}
            title={canOpenHistory ? undefined : 'Needs access to Order changes'}
            onClick={() => onOpenHistory(s.batchId)}
          >
            <History className="h-4 w-4" /> Open full history
          </Button>
        </>
      }
    >
      <p data-testid="upload-counts" className="text-sm font-semibold text-slate-800 dark:text-slate-100">
        {uploadCountsText(s)}
      </p>
      {s.historyGaps > 0 && (
        <p data-testid="upload-incomplete" role="alert" className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          The change history of this upload is incomplete: {s.historyGaps === 1 ? 'one step was' : `${s.historyGaps} steps were`} not recorded
          (the order sheet was busy). The lines themselves were written.
        </p>
      )}
      {s.notInFile > 0 && !s.notInFileListed && (
        <p className="mt-1 text-xs text-muted">More than half the current lines were not in the file, so it was taken as part of the sheet: they are counted, not listed. No line was removed.</p>
      )}

      <Section title="Material changes" count={s.materialCount} tone="material" testId="upload-material">
        {s.material.length === 0 ? (
          <p className="text-sm text-muted">No material changed.</p>
        ) : (
          s.material.map((r) => (
            <Row key={r.id} name={lineName(r)}>
              <OldNew was={value(r, r.oldValue)} now={value(r, r.newValue)} />
            </Row>
          ))
        )}
      </Section>

      {s.otherFields.length > 0 && (
        <Section title="Other changes" count={s.otherFields.length} testId="upload-other">
          {s.otherFields.map((r) => (
            <Row key={r.id} name={lineName(r)}>
              <span className="text-muted">{orderFieldLabel(r.field)}:</span> <OldNew was={value(r, r.oldValue)} now={value(r, r.newValue)} />
            </Row>
          ))}
        </Section>
      )}

      {s.addedLines.length > 0 && (
        <Section title="Lines added" count={s.addedLines.length} testId="upload-added">
          {s.addedLines.map((r) => (
            <Row key={r.id} name={lineName(r)}>
              {r.note && <span className="text-xs text-muted">{r.note}</span>}
            </Row>
          ))}
        </Section>
      )}

      {s.removedLines.length > 0 && (
        <Section title="Lines removed" count={s.removedLines.length} testId="upload-removed">
          {s.removedLines.map((r) => (
            <Row key={r.id} name={lineName(r)} />
          ))}
        </Section>
      )}

      {s.missingLines.length > 0 && (
        <Section title="Not in the file (kept)" count={s.missingLines.length} testId="upload-missing">
          {s.missingLines.map((r) => (
            <Row key={r.id} name={lineName(r)} />
          ))}
        </Section>
      )}

      {s.more && <p className="mt-3 text-xs text-muted">Only the first changes are listed here; the full history has them all.</p>}
    </Modal>
  )
}

function Section({ title, count, tone, testId, children }: { title: string; count: number; tone?: 'material'; testId: string; children: ReactNode }) {
  return (
    <section
      data-testid={testId}
      className={
        tone === 'material'
          ? 'mt-4 rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200 dark:bg-amber-500/10 dark:ring-amber-500/30'
          : 'mt-4'
      }
    >
      <h3 className="mb-1.5 text-sm font-bold">
        {title} <span className="font-semibold text-muted">({count.toLocaleString()})</span>
      </h3>
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">{children}</ul>
    </section>
  )
}

function Row({ name, children }: { name: string; children?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm">
      <span className="font-semibold">{name}</span>
      {children && <span className="flex flex-wrap items-center gap-1.5">{children}</span>}
    </li>
  )
}

function OldNew({ was, now }: { was: string; now: string }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5" data-change={`${was} → ${now}`}>
      <span className="rounded bg-danger-50 px-1.5 py-0.5 text-danger-800 dark:bg-danger-500/10 dark:text-danger-300">{was}</span>
      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted" aria-label="to" />
      <span className="rounded bg-success-50 px-1.5 py-0.5 font-semibold text-success-800 dark:bg-success-500/10 dark:text-success-300">{now}</span>
    </span>
  )
}
