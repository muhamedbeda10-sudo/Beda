// ============================================================================
// §28 — A supplier added or corrected: its name, what it supplies, its details
// as the questionnaire's "Supplier Information" sheet has them, and notes.
// ============================================================================

import { useState } from 'react'
import { Building2, Loader2 } from 'lucide-react'
import { SUPPLIER_INFO_FIELDS, SUPPLIER_INFO_SECTIONS, type Supplier, type SupplierInfo } from '@qc/shared/suppliers'
import { Button, Modal } from '@/components/ui'
import { useSaveSupplier } from '@/services/suppliers'
import { useApp } from '@/store/AppContext'

/** The details' fields by section, each with its English and Arabic name. */
export function SupplierInfoFields({ info, onChange, disabled, bilingual = false }: { info: SupplierInfo; onChange: (info: SupplierInfo) => void; disabled?: boolean; bilingual?: boolean }) {
  return <div className="space-y-4">
    {SUPPLIER_INFO_SECTIONS.map((s) => <fieldset key={s.id} className="space-y-2">
      <legend className="text-sm font-semibold">{s.en}{bilingual && <span dir="rtl" className="ms-2 font-normal text-muted">{s.ar}</span>}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {SUPPLIER_INFO_FIELDS.filter((f) => f.section === s.id).map((f) => <label key={f.key} className="block">
          <span className="label">{f.en}{bilingual && <span dir="rtl" className="ms-1 font-normal text-muted">/ {f.ar}</span>}</span>
          <input className="input" dir={f.type ? 'ltr' : 'auto'} type={f.type === 'email' ? 'email' : f.type === 'tel' ? 'tel' : f.type === 'url' ? 'url' : 'text'}
            maxLength={300} disabled={disabled} value={info[f.key] ?? ''} onChange={(e) => onChange({ ...info, [f.key]: e.target.value })} />
        </label>)}
      </div>
    </fieldset>)}
  </div>
}

export function SupplierDialog({ supplier, onClose, onSaved }: { supplier?: Supplier; onClose: () => void; onSaved: (s: Supplier) => void }) {
  const { toast } = useApp()
  const save = useSaveSupplier(supplier?.id)
  const [submissionId] = useState(() => crypto.randomUUID())
  const [name, setName] = useState(supplier?.name ?? '')
  const [supplies, setSupplies] = useState(supplier?.supplies ?? '')
  const [info, setInfo] = useState<SupplierInfo>(supplier?.info ?? {})
  const [notes, setNotes] = useState(supplier?.notes ?? '')
  async function submit() {
    try {
      const body = { name: name.trim(), supplies: supplies.trim(), info, notes: notes.trim() }
      const saved = await save.mutateAsync(supplier ? { ...body, version: supplier.version } : { ...body, submissionId })
      toast(supplier ? 'Supplier saved.' : `${saved.name} added.`, 'success')
      onSaved(saved)
    } catch (error) { toast(error instanceof Error ? error.message : 'Could not save.', 'error') }
  }
  return <Modal open size="lg" title={supplier ? `Edit ${supplier.name}` : 'Add a supplier'} icon={<Building2 className="h-5 w-5" />} onClose={onClose} footer={<>
    <Button variant="ghost" onClick={onClose}>Cancel</Button>
    <Button variant="primary" disabled={!name.trim() || save.isPending} onClick={() => void submit()}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Save</Button>
  </>}>
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">Company name</span><input dir="auto" className="input" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
        <label className="block"><span className="label">What it supplies</span><input dir="auto" className="input" maxLength={300} value={supplies} placeholder="Coils, bolts, paint…" onChange={(e) => setSupplies(e.target.value)} /></label>
      </div>
      <SupplierInfoFields info={info} onChange={setInfo} />
      <label className="block"><span className="label">Notes</span><textarea dir="auto" rows={2} maxLength={4000} className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
    </div>
  </Modal>
}
