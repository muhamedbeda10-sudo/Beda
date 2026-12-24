import { useEffect, useState, type FormEvent } from 'react'
import { Loader2 } from 'lucide-react'
import { calendarDay } from '@qc/shared/rules'
import { emptyQualityData, QUALITY_FORMS, QUALITY_IMAGES_PER_SECTION, QUALITY_SECTIONS, QUALITY_SECTION_LABELS, QUALITY_STATUSES, QUALITY_STATUS_LABELS, type QualityKind, type QualityRecord, type QualityRecordData, type QualitySection, type QualityStatus } from '@qc/shared/qualityRecords'
import { Button, Field, Modal, Select } from '@/components/ui'
import { Segmented } from '@/components/ui/PageShell'
import { ImagePicker } from '@/components/inspection/ImagePicker'
import { editListIn, useUploadsInFlight } from '@/components/inspection/imageUploads'
import { useHoldUpdates } from '@/lib/appUpdate'
import { useQualityOptions, useSaveQualityRecord } from '@/services/qualityRecords'
import { useAuth } from '@/store/AuthContext'
import { useApp } from '@/store/AppContext'
import { missingText, missingToSave } from './missingToSave'
import { ComplaintFields, NcrFields, TextField } from './RecordFields'

export function QualityRecordDialog({ kind, record, onClose, onSaved }: { kind: QualityKind; record?: QualityRecord; onClose: () => void; onSaved: (record: QualityRecord) => void }) {
  const { factoryTimeZone } = useAuth()
  const { toast } = useApp()
  const config = QUALITY_FORMS[kind]
  const options = useQualityOptions(kind)
  const save = useSaveQualityRecord(kind, record?.id)
  const [initial] = useState(() => ({ reference: record?.reference ?? '', date: record?.date ?? calendarDay(new Date(), factoryTimeZone), status: record?.status ?? ('open' as QualityStatus), data: record?.data ?? emptyQualityData(kind, calendarDay(new Date(), factoryTimeZone)), imageIds: record?.imageIds ?? [], sectionImageIds: record?.sectionImageIds ?? {} }))
  const [submissionId] = useState(() => crypto.randomUUID())
  const [reference, setReference] = useState(initial.reference)
  const [date, setDate] = useState(initial.date)
  const [data, setData] = useState<QualityRecordData>(initial.data)
  const [status, setStatus] = useState<QualityStatus>(initial.status)
  const [imageIds, setImageIds] = useState(initial.imageIds)
  /** Each tab's photos: the issue's, the correction's, the follow-up's… */
  const [sectionImageIds, setSectionImageIds] = useState<Partial<Record<QualitySection, string[]>>>(initial.sectionImageIds)
  const [tab, setTab] = useState(kind === 'ncr' ? 'report' : 'details')
  const [discard, setDiscard] = useState(false)
  const [uploading, onUploading] = useUploadsInFlight()
  const busy = save.isPending || uploading > 0
  const dirty = JSON.stringify({ reference, date, status, data, imageIds, sectionImageIds }) !== JSON.stringify(initial)
  const tooMany = imageIds.length > QUALITY_IMAGES_PER_SECTION || Object.values(sectionImageIds).some((ids) => (ids?.length ?? 0) > QUALITY_IMAGES_PER_SECTION)
  useHoldUpdates(dirty || busy)
  useEffect(() => {
    if (!dirty && !busy) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy])
  function close() { if (!busy) { if (dirty) setDiscard(true); else onClose() } }
  const missing = missingToSave(date, data, tooMany)
  const valid = missing.length === 0
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!valid || busy) return
    const cleaned = data.kind === 'ncr' ? { ...data, correctiveActions: data.correctiveActions.filter((a) => a.description.trim() || a.responsibility.trim() || a.completionDate) } : data
    try {
      const result = await save.mutateAsync({ submissionId, version: record?.version, reference, date, status, data: cleaned, imageIds, sectionImageIds })
      toast(!record && result.kind === 'customer-complaint' && result.linkedRecord ? `Saved. External ${result.linkedRecord.reference} raised.` : 'Saved.', 'success')
      onSaved(result)
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not save.', 'error') }
  }
  const lastTab = kind === 'ncr' ? 'follow-up' : 'complaint'
  return <>
    <Modal open title={`${record ? 'Edit' : 'New'} ${config.singular}`} size="xl" onClose={close} footer={<>
      <Button type="button" variant="ghost" disabled={busy} onClick={close}>Cancel</Button>
      <Button type="submit" form="quality-record" variant="primary" disabled={!valid || busy || !options.data}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{uploading ? 'Uploading…' : save.isPending ? 'Saving…' : 'Save'}</Button>
      {/* Save stays off until these are filled, some of them on another tab: name them, or it looks broken. Last here, first on
          screen: a phone's footer gives a third child the whole row, and leaves the two buttons side by side. */}
      {!!options.data && !valid && <p role="status" className="order-first !min-h-0 self-center !text-start text-xs text-muted sm:min-w-0 sm:flex-1">Needed to save: {missingText(missing)}</p>}
    </>}>
      {options.isError ? <p role="alert" className="text-sm text-danger-600">Could not load choices. <button type="button" className="underline" onClick={() => void options.refetch()}>Retry</button></p> : !options.data ? <p className="text-sm text-muted">Loading…</p> : <form id="quality-record" onSubmit={(event) => void submit(event)} className="space-y-4">
        <fieldset disabled={save.isPending} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3"><TextField label={kind === 'ncr' ? 'Date' : 'Date of complaint'} type="date" value={date} onChange={setDate} required /><TextField label={kind === 'ncr' ? 'Report no.' : 'Complaint serial no.'} maxLength={120} value={reference} onChange={setReference} /><Field label="Status"><Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as QualityStatus)}>{QUALITY_STATUSES.map((v) => <option key={v} value={v}>{QUALITY_STATUS_LABELS[v]}</option>)}</Select></Field></div>
          <Segmented value={tab} onChange={setTab} label="Form sections" options={kind === 'ncr' ? [{ value: 'report', label: 'Issue' }, { value: 'correction', label: 'Corrective action' }, { value: 'follow-up', label: 'Follow-up' }] : [{ value: 'details', label: 'Details' }, { value: 'complaint', label: 'Complaint' }]} />
          {data.kind === 'ncr' ? <NcrFields data={data} update={(patch) => setData((old) => old.kind === 'ncr' ? { ...old, ...patch } : old)} options={options.data} tab={tab} /> : <ComplaintFields data={data} update={(patch) => setData((old) => old.kind === 'customer-complaint' ? { ...old, ...patch } : old)} options={options.data} tab={tab} />}
          {/* Every section's photos stay mounted (an upload carries on while another tab is open); only the open tab's show. */}
          {QUALITY_SECTIONS[kind].map((section: QualitySection) => <div key={section} hidden={tab !== section}><span className="label">{QUALITY_SECTION_LABELS[section]} — images</span><ImagePicker imageIds={sectionImageIds[section] ?? []} onChange={(edit) => setSectionImageIds(editListIn(section, edit))} onUploading={onUploading} lockedReason={save.isPending ? 'Saving…' : undefined} />{(sectionImageIds[section]?.length ?? 0) > QUALITY_IMAGES_PER_SECTION && <p role="alert" className="text-xs text-danger-600">Maximum {QUALITY_IMAGES_PER_SECTION} images.</p>}</div>)}
          {tab === lastTab && imageIds.length > 0 && <div><span className="label">Earlier images</span><ImagePicker imageIds={imageIds} onChange={setImageIds} onUploading={onUploading} lockedReason={save.isPending ? 'Saving…' : undefined} />{imageIds.length > QUALITY_IMAGES_PER_SECTION && <p role="alert" className="text-xs text-danger-600">Maximum {QUALITY_IMAGES_PER_SECTION} images.</p>}</div>}
        </fieldset>
      </form>}
    </Modal>
    {discard && <Modal open title="Discard changes?" size="sm" onClose={() => setDiscard(false)} footer={<><Button onClick={() => setDiscard(false)}>Keep editing</Button><Button variant="danger" onClick={onClose}>Discard</Button></>}><p className="text-sm">Unsaved changes will be lost.</p></Modal>}
  </>
}
