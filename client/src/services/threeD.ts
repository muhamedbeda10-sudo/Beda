// §30 — 3D through the API (/api/3d): the parts, the items a part may take its dimension names from, and the
// pieces measured. A reading is saved as it is typed and the piece that comes back replaces the one on screen.

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  SaveThreeDPartRequest, StartThreeDMeasurementRequest, ThreeDItem, ThreeDItemDimension, ThreeDMeasurement, ThreeDMeasurementListQuery,
  ThreeDMeasurementListResponse, ThreeDPart,
} from '@qc/shared/threeD'
import { api, qs } from '@/lib/api'

export const threeDKeys = {
  all: ['3d'] as const,
  parts: ['3d', 'parts'] as const,
  part: (id: string) => ['3d', 'parts', id] as const,
  measurements: (query: ThreeDMeasurementListQuery) => ['3d', 'measurements', 'list', query] as const,
  measurement: (id: string) => ['3d', 'measurements', 'one', id] as const,
}

export const useThreeDParts = () => useQuery({ queryKey: threeDKeys.parts, queryFn: () => api<ThreeDPart[]>('/3d/parts') })

export const useThreeDPart = (id: string | undefined) =>
  useQuery({ queryKey: threeDKeys.part(id ?? ''), queryFn: () => api<ThreeDPart>(`/3d/parts/${id}`), enabled: !!id })

export const useThreeDItems = (q: string, enabled: boolean) =>
  useQuery({ queryKey: ['3d', 'items', q], queryFn: () => api<ThreeDItem[]>(`/3d/items${qs({ q })}`), enabled, placeholderData: keepPreviousData })

export const fetchItemDimensions = (itemCode: string) => api<ThreeDItemDimension[]>(`/3d/items/dimensions${qs({ itemCode })}`)

export function useSaveThreeDPart(id: string | undefined) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: SaveThreeDPartRequest) => api<ThreeDPart>(id ? `/3d/parts/${id}` : '/3d/parts', { method: id ? 'PUT' : 'POST', body }),
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: threeDKeys.parts }), client.invalidateQueries({ queryKey: ['audit'] })]),
  })
}

export function useDeleteThreeDPart() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) => api<{ deleted: string[] }>(`/3d/parts/${id}${qs({ version })}`, { method: 'DELETE' }),
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: threeDKeys.parts }), client.invalidateQueries({ queryKey: ['audit'] })]),
  })
}

export const useThreeDMeasurements = (query: ThreeDMeasurementListQuery) =>
  useQuery({ queryKey: threeDKeys.measurements(query), queryFn: () => api<ThreeDMeasurementListResponse>(`/3d/measurements${qs({ ...query })}`), placeholderData: keepPreviousData })

export const useThreeDMeasurement = (id: string | undefined) =>
  useQuery({ queryKey: threeDKeys.measurement(id ?? ''), queryFn: () => api<ThreeDMeasurement>(`/3d/measurements/${id}`), enabled: !!id })

export function useStartThreeDMeasurement() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: StartThreeDMeasurementRequest) => api<ThreeDMeasurement>('/3d/measurements', { method: 'POST', body }),
    onSuccess: (m) => {
      client.setQueryData(threeDKeys.measurement(m.id), m)
      void client.invalidateQueries({ queryKey: ['3d', 'measurements', 'list'] })
      void client.invalidateQueries({ queryKey: threeDKeys.parts })
    },
  })
}

/** Every change to a piece answers with the piece: it replaces the one on screen, and the lists are read again. */
export function useThreeDMeasurementActions(id: string) {
  const client = useQueryClient()
  const took = (m: ThreeDMeasurement) => {
    client.setQueryData(threeDKeys.measurement(id), m)
    void client.invalidateQueries({ queryKey: ['3d', 'measurements', 'list'] })
    void client.invalidateQueries({ queryKey: ['audit'] })
  }
  const failed = () => void client.invalidateQueries({ queryKey: threeDKeys.measurement(id) })
  const reading = useMutation({
    mutationFn: ({ readingId, actual }: { readingId: string; actual: number | null }) => api<ThreeDMeasurement>(`/3d/measurements/${id}/readings/${readingId}`, { method: 'PUT', body: { actual } }),
    onSuccess: took,
    onError: failed,
  })
  const details = useMutation({
    mutationFn: (body: { orderNumber: string; pieceLabel: string; notes: string; version: number }) => api<ThreeDMeasurement>(`/3d/measurements/${id}`, { method: 'PUT', body }),
    onSuccess: took,
    onError: failed,
  })
  const complete = useMutation({
    mutationFn: (version: number) => api<ThreeDMeasurement>(`/3d/measurements/${id}/complete`, { method: 'POST', body: { version } }),
    onSuccess: took,
    onError: failed,
  })
  const reopen = useMutation({
    mutationFn: (version: number) => api<ThreeDMeasurement>(`/3d/measurements/${id}/reopen`, { method: 'POST', body: { version } }),
    onSuccess: took,
    onError: failed,
  })
  const remove = useMutation({
    mutationFn: (version: number) => api<{ deleted: string[] }>(`/3d/measurements/${id}${qs({ version })}`, { method: 'DELETE' }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['3d'] })
      void client.invalidateQueries({ queryKey: ['audit'] })
    },
  })
  return { reading, details, complete, reopen, remove }
}
