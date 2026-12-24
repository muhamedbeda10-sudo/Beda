// ============================================================================
// §7.7.2 — Changes: what each upload of the order sheet and each Access sync
// run changed in the order lines. The uploads, newest first, with who made
// them and how many lines each added, changed and removed; open one to see
// its changes field by field, old → new. Or every change at once, filtered
// by order, field, machine, kind and dates; or one line's whole history.
// Times are the factory's (its time zone), whatever the device's.
// ============================================================================

import { useMemo, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Download, History, X } from 'lucide-react'
import { ORDER_CHANGE_TYPES, ORDER_HISTORY_FIELDS, ORDER_QUANTITY_FIELDS, orderFieldLabel, type OrderChangeType } from '@qc/shared/orderChanges'
import type { OrderChangeBatch, OrderChangeRow, OrderImportSource } from '@qc/shared/orderChangesApi'
import { Badge, Button, EmptyState, Input, Select, type BadgeTone } from '@/components/ui'
import { Segmented } from '@/components/ui/PageShell'
import { cn } from '@/lib/utils'
import { downloadWorkbook } from '@/lib/xlsxWrite'
import { useOrderChangeBatches, useOrderChanges } from '@/services/planning'
import { useAuth } from '@/store/AuthContext'
import { DataGrid, ErrorNote, Loading, PartFrame, SearchBox, useGrid, type GridColumn } from './common'

/** Rows a page of the server's list holds. */
const PAGE = 200

const TYPE_NAME: Record<OrderChangeType, string> = { added: 'Added', changed: 'Changed', removed: 'Removed', missing: 'Not in file' }
const TYPE_TONE: Record<OrderChangeType, BadgeTone> = { added: 'green', changed: 'blue', removed: 'red', missing: 'amber' }
const SOURCE_NAME: Record<OrderImportSource, string> = { file: 'Upload', sync: 'Access sync', clear: 'Remove all' }
const KIND_OF = new Map(ORDER_HISTORY_FIELDS.map((f) => [f.key, f.kind]))

/** An instant as the factory's clock reads it. */
function useFactoryTime(): (iso: string | null | undefined) => string {
  const { factoryTimeZone } = useAuth()
  return useMemo(() => {
    const f = new Intl.DateTimeFormat('en-GB', { timeZone: factoryTimeZone, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    return (iso) => (iso ? f.format(new Date(iso)) : '—')
  }, [factoryTimeZone])
}

/** A stored value as people read it: a moment in the factory's time, the rest as kept. */
function useValueLabel(): (field: string | null, v: string | null) => string {
  const time = useFactoryTime()
  return useMemo(
    () => (field: string | null, v: string | null) => {
      if (v === null) return ''
      return field && KIND_OF.get(field) === 'date' && !Number.isNaN(new Date(v).getTime()) ? time(v) : v
    },
    [time],
  )
}

const count = (n: number) => n.toLocaleString()

/** A batch's counts in a few words: "3 added · 2 changed (5 fields) · 1 removed". */
function batchSummary(b: OrderChangeBatch): string {
  const parts: string[] = []
  if (b.added) parts.push(`${count(b.added)} added`)
  if (b.changed) parts.push(`${count(b.changed)} changed (${count(b.fieldChanges)} ${b.fieldChanges === 1 ? 'field' : 'fields'})`)
  if (b.removed) parts.push(`${count(b.removed)} removed`)
  if (b.missing) parts.push(`${count(b.missing)} not in the file`)
  if (b.missingNotListed) parts.push(`${count(b.missingNotListed)} not in the file (not listed)`)
  if (b.rowsAfterFinish) parts.push(`${count(b.rowsAfterFinish)} ${b.rowsAfterFinish === 1 ? 'row' : 'rows'} arrived after its end`)
  const said = parts.length ? parts.join(' · ') : 'No change'
  // A history step was skipped (it could not wait for its lock): the lines were written, their record is not whole.
  return b.historyGaps ? `${said} · record incomplete (${count(b.historyGaps)} ${b.historyGaps === 1 ? 'step' : 'steps'} not recorded)` : said
}

export function ChangesSection() {
  const [params, setParams] = useSearchParams()
  const get = (k: string) => params.get(k) ?? ''
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '') next.delete(k)
      else next.set(k, v)
    }
    // A new filter starts at the first page.
    if (!('page' in patch)) next.delete('page')
    setParams(next, { replace: true })
  }
  const batchId = get('batch')
  const lineKey = get('line')
  const orderNumber = get('order')
  const mode: 'uploads' | 'changes' = batchId || lineKey || orderNumber || get('view') === 'changes' ? 'changes' : 'uploads'
  const from = get('from')
  const to = get('to')
  const page = Math.max(0, Number(get('page')) || 0)

  return (
    <PartFrame
      toolbar={
        <>
          <Segmented
            label="Show"
            value={mode}
            onChange={(v) => set({ view: v === 'changes' ? 'changes' : null, batch: null, line: null, order: null })}
            options={[
              { value: 'uploads', label: 'Uploads & syncs' },
              { value: 'changes', label: 'All changes' },
            ]}
          />
          <Input type="date" value={from} max={to || undefined} onChange={(e) => set({ from: e.target.value })} aria-label="From" className="h-10 w-auto py-0 text-sm touch:h-11" />
          <span className="text-13 text-muted">to</span>
          <Input type="date" value={to} min={from || undefined} onChange={(e) => set({ to: e.target.value })} aria-label="To" className="h-10 w-auto py-0 text-sm touch:h-11" />
          {mode === 'changes' ? (
            <ChangeFilters get={get} set={set} />
          ) : (
            <label className="flex items-center gap-2 text-13 text-muted">
              <input type="checkbox" checked={get('all') === '1'} onChange={(e) => set({ all: e.target.checked ? '1' : null })} className="h-4 w-4" />
              Show syncs that changed nothing
            </label>
          )}
        </>
      }
    >
      {mode === 'uploads' ? (
        <BatchList from={from} to={to} all={get('all') === '1'} page={page} setPage={(p) => set({ page: p ? String(p) : null })} open={(id) => set({ batch: id, view: null })} />
      ) : (
        <ChangeList
          query={{
            batchId: batchId || undefined,
            lineKey: lineKey || undefined,
            orderNumber: orderNumber || undefined,
            search: get('q') || undefined,
            field: get('field') || undefined,
            hideQuantities: get('noqty') === '1' ? 'true' : undefined,
            workCenter: get('wc') || undefined,
            type: (ORDER_CHANGE_TYPES as readonly string[]).includes(get('type')) ? (get('type') as OrderChangeType) : undefined,
            from: from || undefined,
            to: to || undefined,
          }}
          page={page}
          setPage={(p) => set({ page: p ? String(p) : null })}
          openLine={(key) => set({ line: key, order: null, batch: null })}
          openOrder={(order) => set({ order, line: null, batch: null })}
          closeBatch={() => set({ batch: null })}
          closeLine={() => set({ line: null, order: null })}
        />
      )}
    </PartFrame>
  )
}

function ChangeFilters({ get, set }: { get: (k: string) => string; set: (patch: Record<string, string | null>) => void }) {
  // The question asked most: which lines' raw material changed. One tap, the same as Field → Material.
  const material = get('field') === 'material'
  const noQuantities = get('noqty') === '1'
  // Quantities hidden and one of them picked would always be empty: the latest of the two wins.
  const pickField = (field: string) => set({ field, ...(ORDER_QUANTITY_FIELDS.includes(field) ? { noqty: null } : {}) })
  const toggle = (on: boolean) =>
    cn(
      'inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-lg px-3 text-13 font-semibold ring-1 transition-colors touch:h-11',
      on ? 'bg-action text-white ring-brand-600' : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700 dark:hover:bg-slate-800',
    )
  return (
    <>
      <button
        type="button"
        aria-pressed={material}
        onClick={() => set({ field: material ? null : 'material' })}
        title="Only the changes of raw material"
        className={toggle(material)}
      >
        Raw material
      </button>
      <button
        type="button"
        aria-pressed={noQuantities}
        onClick={() => set({ noqty: noQuantities ? null : '1', ...(ORDER_QUANTITY_FIELDS.includes(get('field')) ? { field: null } : {}) })}
        title="Leave out the changes of quantities: required, finished, remaining, stock, hold and the like"
        className={toggle(noQuantities)}
      >
        Hide quantities
      </button>
      <SearchBox value={get('q')} onChange={(v) => set({ q: v })} placeholder="Order number or Order ID" label="Find an order number or Order ID (its start)" />
      <Select value={get('field')} onChange={(e) => pickField(e.target.value)} aria-label="Field" className="h-10 w-auto py-0 text-sm touch:h-11">
        <option value="">Every field</option>
        {ORDER_HISTORY_FIELDS.map((f) => (
          <option key={f.key} value={f.key}>
            {f.label}
          </option>
        ))}
      </Select>
      <Input value={get('wc')} onChange={(e) => set({ wc: e.target.value })} placeholder="Line (machine code)" aria-label="Line (machine code)" className="h-10 w-40 py-0 text-sm touch:h-11" />
      <Select value={get('type')} onChange={(e) => set({ type: e.target.value })} aria-label="Kind of change" className="h-10 w-auto py-0 text-sm touch:h-11">
        <option value="">Every kind</option>
        {ORDER_CHANGE_TYPES.map((t) => (
          <option key={t} value={t}>
            {TYPE_NAME[t]}
          </option>
        ))}
      </Select>
    </>
  )
}

/** The grid's footer: where this page sits in the whole list, and the way to the next. Kept at the left, clear of the assistant's button. */
function Pager({ page, more, setPage, shown, children }: { page: number; more: boolean; setPage: (p: number) => void; shown: number; children?: ReactNode }) {
  if (page === 0 && !more && !children) return null
  return (
    <span className="flex flex-wrap items-center gap-2">
      {(page > 0 || more) && (
        <>
          <span>
            {shown === 0 ? `none on page ${page + 1}` : `${count(page * PAGE + 1)}–${count(page * PAGE + shown)}`}
            {more ? ', more on the next page' : ''}
          </span>
          <Button className="min-h-[30px] px-2 py-0.5 text-xs" disabled={page === 0} onClick={() => setPage(page - 1)}>
            <ArrowLeft className="h-3.5 w-3.5" /> Newer
          </Button>
          <Button className="min-h-[30px] px-2 py-0.5 text-xs" disabled={!more} onClick={() => setPage(page + 1)}>
            Older <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </>
      )}
      {children}
    </span>
  )
}

function BatchList({ from, to, all, page, setPage, open }: { from: string; to: string; all: boolean; page: number; setPage: (p: number) => void; open: (id: string) => void }) {
  const time = useFactoryTime()
  const { data, error, isLoading, refetch } = useOrderChangeBatches({ from: from || undefined, to: to || undefined, all, limit: PAGE, offset: page * PAGE })
  const rows = useMemo(() => data?.batches ?? [], [data])
  const columns = useMemo<GridColumn<OrderChangeBatch>[]>(
    () => [
      {
        key: 'at',
        label: 'When',
        value: (b) => time(b.startedAt),
        sortValue: (b) => b.startedAt,
        noValues: true,
        className: 'whitespace-nowrap',
        cell: (b) => (
          <button type="button" className="font-semibold text-brand-700 hover:underline dark:text-brand-300" onClick={() => open(b.id)}>
            {time(b.startedAt)}
          </button>
        ),
      },
      { key: 'source', label: 'Source', value: (b) => SOURCE_NAME[b.source], cell: (b) => SOURCE_NAME[b.source] },
      { key: 'user', label: 'By', value: (b) => b.userName, cell: (b) => b.userName },
      {
        key: 'file',
        label: 'File',
        value: (b) => b.fileName ?? '',
        noValues: true,
        cell: (b) => (
          <span className="block max-w-[240px] truncate text-muted" title={b.fileName ?? ''}>
            {b.fileName || '—'}
          </span>
        ),
      },
      { key: 'rows', label: 'Rows', numeric: true, right: true, value: (b) => String(b.rowsInFile ?? ''), sortValue: (b) => b.rowsInFile, cell: (b) => (b.rowsInFile === null ? '—' : count(b.rowsInFile)) },
      { key: 'added', label: 'Added', numeric: true, right: true, value: (b) => String(b.added), sortValue: (b) => b.added, cell: (b) => <Num n={b.added} tone="green" /> },
      {
        key: 'changed',
        label: 'Changed',
        numeric: true,
        right: true,
        value: (b) => String(b.changed),
        sortValue: (b) => b.changed,
        cell: (b) => (
          <span title={`${count(b.fieldChanges)} ${b.fieldChanges === 1 ? 'field' : 'fields'}`}>
            <Num n={b.changed} tone="blue" />
          </span>
        ),
      },
      { key: 'removed', label: 'Removed', numeric: true, right: true, value: (b) => String(b.removed), sortValue: (b) => b.removed, cell: (b) => <Num n={b.removed} tone="red" /> },
      {
        key: 'missing',
        label: 'Not in file',
        numeric: true,
        right: true,
        value: (b) => String(b.missing + b.missingNotListed),
        sortValue: (b) => b.missing + b.missingNotListed,
        cell: (b) => <Num n={b.missing + b.missingNotListed} tone="amber" />,
      },
      {
        key: 'state',
        label: 'Note',
        value: (b) => b.note ?? '',
        noValues: true,
        cell: (b) => (
          <span className="block max-w-[320px] truncate text-xs text-muted" title={b.note ?? ''}>
            {b.finishedAt ? b.note : b.source === 'file' ? 'Not finished (stopped part way, or still running)' : b.note}
          </span>
        ),
      },
    ],
    [time, open],
  )
  const view = useGrid(rows, columns)
  if (isLoading) return <Loading what="Reading the uploads" />
  if (error || !data)
    return (
      <div className="p-4">
        <ErrorNote error={error} retry={() => void refetch()} />
      </div>
    )
  return (
    <>
      <DataGrid
        view={view}
        columns={columns}
        rowKey={(b) => b.id}
        total={rows.length}
        noun="uploads"
        caption="The uploads of the order sheet and the Access sync runs, newest first"
        empty={
          <EmptyState
            icon={<History className="h-10 w-10" />}
            title="No upload with changes"
            hint={from || to ? 'None in these dates.' : 'Each upload of the order sheet (Data import → Orders) and each Access sync shows here with what it changed.'}
          />
        }
        footer={<Pager page={page} more={data.more} setPage={setPage} shown={rows.length} />}
      />
    </>
  )
}

function Num({ n, tone }: { n: number; tone: BadgeTone }) {
  return n ? <Badge tone={tone}>{count(n)}</Badge> : <span className="text-muted">0</span>
}

function ChangeList({
  query,
  page,
  setPage,
  openLine,
  openOrder,
  closeBatch,
  closeLine,
}: {
  query: Parameters<typeof useOrderChanges>[0]
  page: number
  setPage: (p: number) => void
  openLine: (key: string) => void
  openOrder: (orderNumber: string) => void
  closeBatch: () => void
  closeLine: () => void
}) {
  const time = useFactoryTime()
  const valueLabel = useValueLabel()
  const { data, error, isLoading, refetch } = useOrderChanges({ ...query, limit: PAGE, offset: page * PAGE })
  // The batch opened: its summary at the top.
  const batches = useOrderChangeBatches({ id: query.batchId, all: true, limit: 1 }, !!query.batchId)
  const batch = query.batchId ? batches.data?.batches.find((b) => b.id === query.batchId) : undefined
  const rows = useMemo(() => data?.changes ?? [], [data])
  const columns = useMemo<GridColumn<OrderChangeRow>[]>(
    () => [
      { key: 'at', label: 'When', value: (r) => time(r.at), sortValue: (r) => r.at, noValues: true, className: 'whitespace-nowrap', cell: (r) => time(r.at) },
      {
        key: 'order',
        label: 'Order',
        value: (r) => r.orderNumber ?? '',
        className: 'whitespace-nowrap',
        cell: (r) =>
          r.orderNumber ? (
            <button type="button" className="font-semibold text-brand-700 hover:underline dark:text-brand-300" title="This order’s whole history, every line" onClick={() => openOrder(r.orderNumber ?? '')}>
              {r.orderNumber}
            </button>
          ) : (
            '—'
          ),
      },
      {
        key: 'line',
        label: 'Order ID',
        value: (r) => r.lineKey,
        noValues: true,
        className: 'whitespace-nowrap',
        cell: (r) => (
          <button type="button" className="text-brand-700 hover:underline dark:text-brand-300" title="This line’s whole history" onClick={() => openLine(r.lineKey)}>
            {r.lineKey}
          </button>
        ),
      },
      { key: 'wc', label: 'Line', value: (r) => r.workCenterCode ?? '', cell: (r) => r.workCenterCode || '—' },
      { key: 'item', label: 'Item code', value: (r) => r.itemCode ?? '', noValues: true, cell: (r) => <span className="text-muted">{r.itemCode || '—'}</span> },
      { key: 'type', label: 'Change', value: (r) => TYPE_NAME[r.type], cell: (r) => <Badge tone={TYPE_TONE[r.type]}>{TYPE_NAME[r.type]}</Badge> },
      { key: 'field', label: 'Field', value: (r) => orderFieldLabel(r.field), cell: (r) => orderFieldLabel(r.field) || <span className="text-muted">Whole line</span> },
      {
        key: 'values',
        label: 'Old → new',
        value: (r) => `${valueLabel(r.field, r.oldValue)} → ${valueLabel(r.field, r.newValue)}`,
        noValues: true,
        cell: (r) => (r.type === 'changed' ? <OldNew was={valueLabel(r.field, r.oldValue)} now={valueLabel(r.field, r.newValue)} /> : <span className="text-xs text-muted">{r.note ?? ''}</span>),
      },
      { key: 'by', label: 'By', value: (r) => r.userName, cell: (r) => r.userName },
      {
        key: 'source',
        label: 'From',
        value: (r) => (r.fileName ? `${SOURCE_NAME[r.source]}: ${r.fileName}` : SOURCE_NAME[r.source]),
        noValues: true,
        cell: (r) => (
          <span className="block max-w-[220px] truncate text-xs text-muted" title={r.fileName ?? ''}>
            {SOURCE_NAME[r.source]}
            {r.fileName ? ` · ${r.fileName}` : ''}
          </span>
        ),
      },
    ],
    [time, valueLabel, openLine, openOrder],
  )
  const view = useGrid(rows, columns)
  const exportIt = () =>
    downloadWorkbook('Order changes.xlsx', [
      {
        name: 'Changes',
        header: ['When (factory time)', 'Order', 'Order ID', 'Line', 'Item code', 'Change', 'Field', 'Old value', 'New value', 'Note', 'By', 'Source', 'File'],
        rows: view.rows.map((r) => [
          time(r.at),
          r.orderNumber ?? '',
          r.lineKey,
          r.workCenterCode ?? '',
          r.itemCode ?? '',
          TYPE_NAME[r.type],
          orderFieldLabel(r.field),
          valueLabel(r.field, r.oldValue),
          valueLabel(r.field, r.newValue),
          r.note ?? '',
          r.userName,
          SOURCE_NAME[r.source],
          r.fileName ?? '',
        ]),
      },
    ])

  let heading: ReactNode = null
  if (query.lineKey)
    heading = (
      <Banner onClose={closeLine} closeLabel="Close this line’s history">
        <span className="font-semibold">History of Order ID {query.lineKey}</span>
        <span className="text-muted">every change to this line, newest first</span>
      </Banner>
    )
  else if (query.orderNumber)
    heading = (
      <Banner onClose={closeLine} closeLabel="Close this order’s history">
        <span className="font-semibold">History of order {query.orderNumber}</span>
        <span className="text-muted">every change to its lines, newest first</span>
      </Banner>
    )
  else if (query.batchId)
    heading = (
      <Banner onClose={closeBatch} closeLabel="Back to the uploads">
        <span className="font-semibold">
          {batch ? `${SOURCE_NAME[batch.source]} · ${time(batch.startedAt)} · ${batch.userName}` : 'One upload'}
          {batch?.fileName ? ` · ${batch.fileName}` : ''}
        </span>
        {batch && <span className="text-muted">{batchSummary(batch)}</span>}
        {batch?.note && <span className="text-xs text-muted">{batch.note}</span>}
      </Banner>
    )

  return (
    <>
      {heading}
      {isLoading ? (
        <Loading what="Reading the changes" />
      ) : error || !data ? (
        <div className="p-4">
          <ErrorNote error={error} retry={() => void refetch()} />
        </div>
      ) : (
        <>
          <DataGrid
            view={view}
            columns={columns}
            rowKey={(r) => String(r.id)}
            total={rows.length}
            noun="changes"
            caption="Changes to the order lines, newest first"
            empty={<EmptyState icon={<History className="h-10 w-10" />} title="No change" hint="Nothing matches these filters." />}
            footer={
              <Pager page={page} more={data.more} setPage={setPage} shown={rows.length}>
                <Button className="min-h-[30px] px-2 py-0.5 text-xs" onClick={exportIt} disabled={view.rows.length === 0}>
                  <Download className="h-3.5 w-3.5" /> Excel{data.more || page > 0 ? ' (this page)' : ''}
                </Button>
              </Pager>
            }
          />
        </>
      )}
    </>
  )
}

function Banner({ children, onClose, closeLabel }: { children: ReactNode; onClose: () => void; closeLabel: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800/50">
      {children}
      <span className="flex-1" />
      <Button className="min-h-[32px]" onClick={onClose}>
        <X className="h-4 w-4" /> {closeLabel}
      </Button>
    </div>
  )
}

function OldNew({ was, now }: { was: string; now: string }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className="rounded bg-danger-50 px-1.5 py-0.5 text-danger-800 line-through decoration-danger-400/60 dark:bg-danger-500/10 dark:text-danger-300">{was || <em className="not-italic text-muted">empty</em>}</span>
      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted" aria-label="to" />
      <span className="rounded bg-success-50 px-1.5 py-0.5 font-semibold text-success-800 dark:bg-success-500/10 dark:text-success-300">{now || <em className="not-italic text-muted">empty</em>}</span>
    </span>
  )
}
