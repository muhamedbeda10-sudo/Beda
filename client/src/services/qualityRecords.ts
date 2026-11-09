import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { NcrResponse, NcrResponseView, QualityKind, QualityRecord, QualityRecordList, QualityRecordListQuery, QualityRecordOptions, QualityOrder, QualityItem, QualityItemOptions, QualityList, QualityListValue, SaveQualityRecordRequest } from '@qc/shared/qualityRecords'
import type { ColumnValuesResponse } from '@qc/shared/api'
import { QUALITY_FORMS } from '@qc/shared/qualityRecords'
import { api, qs } from '@/lib/api'

const path = (kind: QualityKind) => QUALITY_FORMS[kind].path
export function useQualityRecords(kind: QualityKind, query: QualityRecordListQuery) {
  return useQuery({ queryKey: ['quality-records', kind, 'list', query], queryFn: () => api<QualityRecordList>(`${path(kind)}${qs({ ...query })}`) })
}
/** One column's values under the register's other filters, over every record, for its Excel menu. */
export function loadQualityValues(kind: QualityKind, query: Omit<QualityRecordListQuery, 'offset' | 'limit'>, column: string, search: string): Promise<ColumnValuesResponse> {
  return api<ColumnValuesResponse>(`${path(kind)}/values${qs({ ...query, column, search: search || undefined })}`)
}
export function useQualityRecord(kind: QualityKind, id: string | null) {
  return useQuery({ queryKey: ['quality-records', kind, 'record', id], queryFn: () => api<QualityRecord>(`${path(kind)}/${id}`), enabled: !!id, staleTime: 0 })
}
export function useQualityOptions(kind: QualityKind) {
  return useQuery({ queryKey: ['quality-records', kind, 'options'], queryFn: () => api<QualityRecordOptions>(`${path(kind)}/options`) })
}
export function useQualityOrders(kind: QualityKind, q: string) {
  return useQuery({ queryKey: ['quality-records', kind, 'orders', q], queryFn: () => api<QualityOrder[]>(`${path(kind)}/orders${qs({ q })}`) })
}
export function useQualityItems(kind: QualityKind, orderNumber: string, q: string) {
  return useQuery({ queryKey: ['quality-records', kind, 'items', orderNumber, q], queryFn: () => api<QualityItem[]>(`${path(kind)}/items${qs({ orderNumber, q })}`), enabled: !!orderNumber })
}
export function useSaveQualityRecord(kind: QualityKind, id?: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: SaveQualityRecordRequest) => api<QualityRecord>(`${path(kind)}${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body }),
    onSuccess: async () => { await Promise.all([client.invalidateQueries({ queryKey: ['quality-records'] }), client.invalidateQueries({ queryKey: ['audit'] })]) },
    onError: () => { if (id) void client.invalidateQueries({ queryKey: ['quality-records', kind, 'record', id] }) },
  })
}
/** What a complaint's dimensions (the item's) and colours (the orders') are picked from. */
export function useQualityItemOptions(kind: QualityKind, orderNumber: string, itemCode: string) {
  return useQuery({ queryKey: ['quality-records', kind, 'item-options', orderNumber, itemCode], queryFn: () => api<QualityItemOptions>(`${path(kind)}/item-options${qs({ orderNumber, itemCode })}`), enabled: kind === 'customer-complaint' })
}
/** Deletes a record (soft) and, with `withLinked`, the one tied to it: both registers refresh. */
export function useDeleteQualityRecord(kind: QualityKind) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, version, withLinked }: { id: string; version: number; withLinked: boolean }) => api<{ deleted: string[] }>(`${path(kind)}/${id}${qs({ version, withLinked: String(withLinked) })}`, { method: 'DELETE' }),
    onSuccess: async () => { await Promise.all([client.invalidateQueries({ queryKey: ['quality-records'] }), client.invalidateQueries({ queryKey: ['audit'] })]) },
  })
}

// ---- §29 — an NCR's response link ------------------------------------------------------------------

/** Makes (or replaces) an NCR's response link: the token comes back this once. */
export function useMakeNcrResponseLink(id: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { version: number; days: number; recipient: string }) => api<{ record: QualityRecord; token: string }>(`/ncr/${id}/response-link`, { method: 'POST', body }),
    onSuccess: async () => { await Promise.all([client.invalidateQueries({ queryKey: ['quality-records', 'ncr'] }), client.invalidateQueries({ queryKey: ['audit'] })]) },
  })
}
export function useWithdrawNcrResponseLink(id: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api<QualityRecord>(`/ncr/${id}/response-link`, { method: 'DELETE' }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ['quality-records', 'ncr'] }) },
  })
}
const ncrResponse = (token: string) => `/ncr-response/${encodeURIComponent(token)}`
/** What the link opens, read without an account. */
export function useNcrResponse(token: string) {
  return useQuery({ queryKey: ['ncr-response', token], queryFn: () => api<NcrResponseView>(ncrResponse(token), { noRetry: true }), retry: false, refetchOnWindowFocus: false })
}
export const sendNcrResponse = (token: string, body: NcrResponse) => api<NcrResponseView>(ncrResponse(token), { method: 'POST', body, noRetry: true })

/** The lists the quality forms pick from (Configuration → Complaint colours). */
export function useQualityLists() {
  return useQuery({ queryKey: ['quality-lists'], queryFn: () => api<QualityListValue[]>('/quality-lists'), staleTime: 60_000 })
}
/** A change to a list: the forms' options (item-options) read it too. */
function useListChanged() {
  const client = useQueryClient()
  return () => Promise.all([client.invalidateQueries({ queryKey: ['quality-lists'] }), client.invalidateQueries({ queryKey: ['quality-records'] })])
}
export function useAddQualityListValue() {
  const changed = useListChanged()
  return useMutation({ mutationFn: (body: { list: QualityList; value: string }) => api<QualityListValue>('/quality-lists', { method: 'POST', body }), onSuccess: changed })
}
export function useDeleteQualityListValue() {
  const changed = useListChanged()
  return useMutation({ mutationFn: (id: string) => api<void>(`/quality-lists/${id}`, { method: 'DELETE' }), onSuccess: changed })
}
