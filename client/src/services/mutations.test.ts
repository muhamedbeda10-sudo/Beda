import { describe, expect, it, vi, beforeEach } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { EXISTING_KEYS_MAX } from '@qc/shared/api'
import { ORDER_IMPORT_KEYS_CHUNK, ORDER_LINE_KEY_MAX } from '@qc/shared/orderChangesApi'

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: apiMock }))

const { existingKeys } = await import('./mutations')

describe('existingKeys', () => {
  beforeEach(() => apiMock.mockClear())

  it('asks the API in slices no larger than it accepts and merges the answers', async () => {
    const keys = Array.from({ length: EXISTING_KEYS_MAX * 2 + 7 }, (_, i) => `C${i}`)
    // Pretend every 1000th coil already exists. (vitest also probes the mocked
    // export with argument-less calls that are not recorded, hence the guard.)
    apiMock.mockImplementation(async (_path?: string, init?: { body: { keys: string[] } }) => ({
      existing: (init?.body.keys ?? []).filter((k) => Number(k.slice(1)) % 1000 === 0).map((k) => k.toLowerCase()),
    }))

    const found = await existingKeys('coils', keys)

    expect(apiMock.mock.calls).toHaveLength(3)
    const sizes = apiMock.mock.calls.map(([, init]) => (init as { body: { keys: string[] } }).body.keys.length)
    expect(sizes).toEqual([EXISTING_KEYS_MAX, EXISTING_KEYS_MAX, 7])
    for (const [path] of apiMock.mock.calls) expect(path).toBe('/coils/existing-keys')
    expect([...found].sort()).toEqual(['c0', 'c1000', 'c10000', 'c2000', 'c3000', 'c4000', 'c5000', 'c6000', 'c7000', 'c8000', 'c9000'])
  })

  it('makes no request when the file has no keys', async () => {
    expect((await existingKeys('orders', [])).size).toBe(0)
    expect(apiMock.mock.calls).toHaveLength(0)
  })

  it('asks the production record (§24) about its composite keys at its own address, as the API answers them', async () => {
    apiMock.mockResolvedValueOnce({ existing: ['490226||113290'] })
    const found = await existingKeys('production-records', ['490226||113290', '490226||113291'])
    expect(apiMock.mock.calls).toHaveLength(1)
    expect(apiMock.mock.calls[0][0]).toBe('/production-records/existing-keys')
    expect([...found]).toEqual(['490226||113290'])
  })
})

describe('the production record (§24)', () => {
  beforeEach(() => apiMock.mockClear())

  it('removes every record with one request and refreshes what the import page says about it', async () => {
    const { clearProductionRecords } = await import('./mutations')
    const qc = new QueryClient()
    const invalidate = vi.fn().mockResolvedValue(undefined)
    qc.invalidateQueries = invalidate as unknown as QueryClient['invalidateQueries']
    apiMock.mockResolvedValueOnce({ removed: 42_143 })

    const result = await clearProductionRecords(qc)

    expect(result).toEqual({ removed: 42_143 })
    expect(apiMock.mock.calls).toEqual([['/production-records', { method: 'DELETE' }]])
    expect(invalidate.mock.calls.map(([arg]) => (arg as { queryKey: unknown[] }).queryKey)).toEqual([['production-records']])
  })
})

describe('the end of an order sheet upload (§7.7.2)', () => {
  beforeEach(() => apiMock.mockReset())

  const qc = () => {
    const q = new QueryClient()
    q.invalidateQueries = vi.fn().mockResolvedValue(undefined) as unknown as QueryClient['invalidateQueries']
    return q
  }
  const done = { batch: { id: 'b-1' }, changes: [], more: false, materialChanges: 0 }

  it('sends the Order IDs once each, as the server compares them, with their count', async () => {
    const { finishOrderImport } = await import('./mutations')
    apiMock.mockResolvedValueOnce(done)
    await finishOrderImport(qc(), { id: 'b-1', fileName: 'Orders.xlsx', fileRows: 4 }, [' L-1 ', 'l-1', 'L-2', '', 'X'.repeat(ORDER_LINE_KEY_MAX + 1)])
    expect(apiMock.mock.calls).toEqual([
      ['/orders/import/batches/b-1/finish', { method: 'POST', body: { keys: ['l-1', 'l-2'], keyCount: 2, fileRows: 4, fileName: 'Orders.xlsx' }, gzip: true }],
    ])
  })

  it("sends a big sheet's Order IDs in bounded chunks before the end, which says how many", async () => {
    const { finishOrderImport } = await import('./mutations')
    apiMock.mockImplementation(async (path?: string) => (path?.endsWith('/finish') ? done : undefined))
    const keys = Array.from({ length: ORDER_IMPORT_KEYS_CHUNK * 2 + 3 }, (_, i) => `L-${i}`)
    await finishOrderImport(qc(), { id: 'b-1', fileRows: keys.length }, [...keys, ...keys])
    const calls = apiMock.mock.calls as [string, { body: { keys?: string[]; keyCount?: number } }][]
    expect(calls.map(([path]) => path)).toEqual([
      '/orders/import/batches/b-1/keys',
      '/orders/import/batches/b-1/keys',
      '/orders/import/batches/b-1/keys',
      '/orders/import/batches/b-1/finish',
    ])
    expect(calls.slice(0, 3).map(([, init]) => init.body.keys!.length)).toEqual([ORDER_IMPORT_KEYS_CHUNK, ORDER_IMPORT_KEYS_CHUNK, 3])
    expect(calls[3][1].body).toEqual({ keyCount: keys.length, fileRows: keys.length })
  })

  it('lets a failed end be seen (the importer shows it and offers to try again)', async () => {
    const { finishOrderImport } = await import('./mutations')
    apiMock.mockRejectedValueOnce(new Error('Only 3 of the file\'s 5 Order IDs arrived. Try again.'))
    await expect(finishOrderImport(qc(), { id: 'b-1', fileRows: 5 }, ['a', 'b', 'c', 'd', 'e'])).rejects.toThrow('Try again')
  })
})
