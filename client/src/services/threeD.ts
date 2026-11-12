// §30 — 3D through the API (/api/3d): the parts, the items a part may take its dimension names from, and the
// pieces measured. A reading is saved as it is typed and the piece that comes back replaces the one on screen.

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  SaveThreeDPartRequest, StartThreeDMeasurementRequest, ThreeDItem, ThreeDItemDimension, ThreeDMeasurement, ThreeDMeasurementListQuery,
  ThreeDMeasurementListResponse, ThreeDPart,
} from '@qc/shared/threeD'
import type {
  AddThreeDSiteNoteRequest, CloseThreeDSiteNoteRequest, EditThreeDSiteNoteRequest, ThreeDSiteNote, ThreeDSiteNotesResponse, ThreeDSiteSummary,
} from '@qc/shared/threeDSites'
import { api, qs } from '@/lib/api'

export const threeDKeys = {
  all: ['3d'] as const,
  parts: ['3d', 'parts'] as const,
  part: (id: string) => ['3d', 'parts', id] as const,
  measurements: (query: ThreeDMeasurementListQuery) => ['3d', 'measurements', 'list', query] as const,
  measurement: (id: string) => ['3d', 'measurements', 'one', id] as const,
  sites: ['3d', 'sites'] as const,
  siteNotes: (site: string) => ['3d', 'sites', site, 'notes'] as const,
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

// ---- Sites: each site's racking in 3D, and the inspection notes pinned on it ----------------------------

export const useThreeDSites = () => useQuery({ queryKey: threeDKeys.sites, queryFn: () => api<ThreeDSiteSummary[]>('/3d/sites') })

/** A site's notes; read again every minute while its model is open, so what a colleague pins shows up. */
export const useThreeDSiteNotes = (site: string) =>
  useQuery({ queryKey: threeDKeys.siteNotes(site), queryFn: () => api<ThreeDSiteNotesResponse>(`/3d/sites/${site}/notes`), refetchInterval: 60_000 })

/** Every change to a note answers with the note: it takes its place in the list on screen, and the sites' counts are read again. */
export function useThreeDSiteNoteActions(site: string) {
  const client = useQueryClient()
  const path = `/3d/sites/${site}/notes`
  const took = (note: ThreeDSiteNote) => {
    client.setQueryData<ThreeDSiteNotesResponse>(threeDKeys.siteNotes(site), (old) => {
      if (!old) return old
      const known = old.notes.some((n) => n.id === note.id)
      return known ? { ...old, notes: old.notes.map((n) => (n.id === note.id ? note : n)) } : { notes: [note, ...old.notes], total: old.total + 1 }
    })
    void client.invalidateQueries({ queryKey: threeDKeys.sites, exact: true })
    void client.invalidateQueries({ queryKey: ['audit'] })
  }
  // A change refused (someone else changed the note first, or deleted it): the list is read again.
  const failed = () => void client.invalidateQueries({ queryKey: threeDKeys.siteNotes(site) })
  const add = useMutation({ mutationFn: (body: AddThreeDSiteNoteRequest) => api<ThreeDSiteNote>(path, { method: 'POST', body }), onSuccess: took, onError: failed })
  const edit = useMutation({
    mutationFn: ({ id, ...body }: EditThreeDSiteNoteRequest & { id: string }) => api<ThreeDSiteNote>(`${path}/${id}`, { method: 'PUT', body }),
    onSuccess: took,
    onError: failed,
  })
  const close = useMutation({
    mutationFn: ({ id, ...body }: CloseThreeDSiteNoteRequest & { id: string }) => api<ThreeDSiteNote>(`${path}/${id}/close`, { method: 'POST', body }),
    onSuccess: took,
    onError: failed,
  })
  const reopen = useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) => api<ThreeDSiteNote>(`${path}/${id}/reopen`, { method: 'POST', body: { version } }),
    onSuccess: took,
    onError: failed,
  })
  const remove = useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) => api<{ deleted: string[] }>(`${path}/${id}${qs({ version })}`, { method: 'DELETE' }),
    onSuccess: (_done, { id }) => {
      client.setQueryData<ThreeDSiteNotesResponse>(threeDKeys.siteNotes(site), (old) => (old ? { notes: old.notes.filter((n) => n.id !== id), total: Math.max(0, old.total - 1) } : old))
      void client.invalidateQueries({ queryKey: threeDKeys.sites, exact: true })
      void client.invalidateQueries({ queryKey: ['audit'] })
    },
    onError: failed,
  })
  return { add, edit, close, reopen, remove }
}
