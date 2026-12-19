import { useLayoutEffect, useMemo, useState } from 'react'
import type { ScreenContext } from '@qc/shared/ai'
import { Button } from '@/components/ui'
import { useOptionalAi } from './AiAssistantProvider'

type Props = Omit<ScreenContext, 'token'> & {
  disabled: boolean
  apply: (changes: Record<string, unknown>) => Promise<void>
}

const display = (value: unknown) => typeof value === 'object' ? JSON.stringify(value) : String(value ?? '') || '—'

export function FormAssistant({ page, ids, values, disabled, apply }: Props) {
  const ai = useOptionalAi()
  const [attached, attach] = useState(false)
  const [proposal, setProposal] = useState<{ token: string; changes: Record<string, unknown> }>()
  // A new draft, even if the same dialog stays open, invalidates pending responses.
  const snapshot = JSON.stringify({ page, ids, values })
  const token = useMemo(() => crypto.randomUUID(), [snapshot])
  const ref = ai?.form
  useLayoutEffect(() => {
    if (!attached || !ref) return
    if (!ai?.enabled || !ai.open) {
      attach(false)
      return
    }
    ref.current = { screen: { page, ids, values, token }, preview: changes => setProposal({ token, changes }) }
    return () => { if (ref.current?.screen.token === token) ref.current = null }
  }, [ref, attached, token, ai?.enabled, ai?.open])
  if (!ai?.enabled) return null
  return <div className="qc-edit-form mb-3 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-700">
    <Button type="button" onClick={() => { attach(true); ai.openAt('/ai', 'compact') }}>Ask AI to edit</Button>
    <span className="ms-2 text-xs text-muted">{attached && ai.open ? 'Current form shared with this chat' : 'Shares the form values when you ask.'}</span>
    {attached && <Button type="button" variant="ghost" onClick={() => attach(false)}>Stop sharing</Button>}
    {proposal && (proposal.token !== token ? <p>Form changed. Ask for a fresh preview. <Button type="button" onClick={() => setProposal(undefined)}>Discard</Button></p> : <>
      <p className="mt-2 font-semibold">Review changes before saving</p>
      {Object.entries(proposal.changes).map(([key, value]) => <div key={key} className="grid grid-cols-3 gap-2 break-words py-1">
        <strong>{key}</strong><del>{display(values[key])}</del><ins>{display(value)}</ins>
      </div>)}
      <Button type="button" variant="primary" disabled={disabled || !Object.keys(proposal.changes).length}
        onClick={() => void apply(proposal.changes)}>Apply and save</Button>
      <Button type="button" onClick={() => setProposal(undefined)}>Discard</Button>
      {disabled && <p>Complete the required form fields before saving.</p>}
    </>)}
  </div>
}
