import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

let coils: { coilNumber: string }[] = []
let used: { coilNumber: string }[] = []
vi.mock('@/services/queries', () => ({
  useCoilSearch: (_t: string, _l: number, enabled: boolean) => ({ data: enabled ? coils : undefined, isPlaceholderData: false }),
  useCoilUsage: (names: string[]) => ({ isSuccess: names.length > 0, data: used }),
}))
const { useCoilHint } = await import('./useCoilHint')

function Hint({ term, on = true }: { term: string; on?: boolean }) {
  return <>{useCoilHint(term, on) ?? 'none'}</>
}
const hint = (term: string, on?: boolean) => renderToStaticMarkup(<Hint term={term} on={on} />)
beforeEach(() => {
  coils = []
  used = []
})

it('says a registered coil is not used yet', () => {
  coils = [{ coilNumber: 'C-10' }, { coilNumber: 'C-101' }]
  expect(hint('c-10')).toBe('Coil C-10: registered, but not recorded in any sample yet.')
  expect(hint('C-1')).toBe('Coils C-10, C-101: registered, but not recorded in any sample yet.')
})

it('says a used coil is outside the other filters', () => {
  coils = [{ coilNumber: 'C-10' }]
  used = [{ coilNumber: 'c-10' }]
  expect(hint('C-10')).toContain('none within the other filters')
})

it('asks about every coil that starts with it, not only those it names', () => {
  coils = ['C-1', 'C-2', 'C-3', 'C-4', 'C-5'].map((coilNumber) => ({ coilNumber }))
  expect(hint('C-')).toBe('Coils C-1, C-2, C-3 and 2 more: registered, but not recorded in any sample yet.')
  used = [{ coilNumber: 'C-5' }]
  expect(hint('C-')).toContain('Coil C-5: recorded in samples')
})

it('stays quiet for a coil found only by its grade, for no coil, and when it is off', () => {
  coils = [{ coilNumber: 'C-10' }]
  expect(hint('S355')).toBe('none')
  expect(hint('')).toBe('none')
  expect(hint('C-10', false)).toBe('none')
  expect(hint('C-10,C-11')).toBe('none')
})
