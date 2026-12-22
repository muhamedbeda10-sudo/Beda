import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { RecordProposal } from '@qc/shared/ai'
import { RecordProposals } from './RecordProposals'
import { parseStreamEvent } from './liveTurn'

let recordProposals: RecordProposal[] = []
vi.mock('./AiAssistantProvider', () => ({ useAi: () => ({ recordProposals, settleProposal: () => undefined }) }))
vi.mock('@/store/AppContext', () => ({ useApp: () => ({ toast: () => undefined }) }))

const proposal: RecordProposal = {
  id: 'toolu_1', kind: 'receiving-decision', title: 'DN-26-0001 · BRK-100', link: '/qa/receiving/notes/x', method: 'POST', path: '/receiving/notes/x/lines/y/decision', body: { version: 1 },
  rows: [{ label: 'Decision', before: 'Hold', after: 'Accepted' }],
}
const draw = () => renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><MemoryRouter><RecordProposals /></MemoryRouter></QueryClientProvider>)

it('shows each drafted change, before and after, waiting for Apply; nothing when there is none', () => {
  expect(draw()).toBe('')
  recordProposals = [proposal]
  const one = draw()
  for (const words of ['DN-26-0001 · BRK-100', 'Receiving decision', 'Hold', 'Accepted', 'Apply', 'Discard', 'nothing is saved until you apply it']) expect(one).toContain(words)
  expect(one).not.toContain('Apply all')
  recordProposals = [proposal, { ...proposal, id: 'toolu_2' }]
  expect(draw()).toContain('Apply all 2')
})

it('reads the draft from the answer’s stream', () => {
  expect(parseStreamEvent('record_preview', JSON.stringify({ type: 'record_preview', proposal }))).toMatchObject({ type: 'record_preview', proposal: { id: 'toolu_1' } })
})
