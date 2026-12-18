// §31 — Outsource inspection: the projects at outside suppliers, their items and the visits on each.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  OutsourceFile, OutsourceInspection, OutsourceItem, OutsourceItemDetail, OutsourcePerson, OutsourceProject, OutsourceProjectDetail,
  OutsourceProjectList, OutsourceProjectListQuery, SaveOutsourceInspectionRequest, SaveOutsourceItemRequest, SaveOutsourceProjectRequest,
} from '@qc/shared/outsource'
import { api, qs } from '@/lib/api'
import { prepareEvidence } from '@/services/suppliers'

const KEY = ['outsource'] as const

export function useOutsourceProjects(query: OutsourceProjectListQuery) {
  return useQuery({ queryKey: [...KEY, 'projects', query], queryFn: () => api<OutsourceProjectList>(`/outsource/projects${qs({ ...query })}`) })
}
export function useOutsourceProject(id: string | null) {
  return useQuery({ queryKey: [...KEY, 'project', id], queryFn: () => api<OutsourceProjectDetail>(`/outsource/projects/${id}`), enabled: !!id })
}
export function useOutsourceItem(id: string | null) {
  return useQuery({ queryKey: [...KEY, 'item', id], queryFn: () => api<OutsourceItemDetail>(`/outsource/items/${id}`), enabled: !!id })
}
/** The people a project's inspector is picked from. */
export function useOutsourcePeople() {
  return useQuery({ queryKey: [...KEY, 'people'], queryFn: () => api<OutsourcePerson[]>('/outsource/people'), staleTime: 5 * 60_000 })
}

function useInvalidate() {
  const client = useQueryClient()
  return () => Promise.all([client.invalidateQueries({ queryKey: KEY }), client.invalidateQueries({ queryKey: ['audit'] })])
}

export function useSaveOutsourceProject(id?: string) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (body: SaveOutsourceProjectRequest) => api<OutsourceProject>(`/outsource/projects${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body }),
    onSuccess: invalidate,
  })
}
export function useSaveOutsourceItem(projectId: string, id?: string) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (body: SaveOutsourceItemRequest) => api<OutsourceItem>(id ? `/outsource/items/${id}` : `/outsource/projects/${projectId}/items`, { method: id ? 'PUT' : 'POST', body }),
    onSuccess: invalidate,
  })
}
export function useSaveOutsourceInspection(itemId: string, id?: string) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (body: SaveOutsourceInspectionRequest) => api<OutsourceInspection>(id ? `/outsource/inspections/${id}` : `/outsource/items/${itemId}/inspections`, { method: id ? 'PUT' : 'POST', body }),
    onSuccess: invalidate,
  })
}
export function useDeleteOutsource() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: ({ kind, id }: { kind: 'projects' | 'items' | 'inspections'; id: string }) => api<void>(`/outsource/${kind}/${id}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  })
}

/** A photo is brought down to size on the device first; a PDF goes as it is. */
export async function uploadOutsourceFile(inspectionId: string, file: File) {
  const ready = await prepareEvidence(file)
  const form = new FormData()
  form.append('file', ready, ready.name ?? file.name)
  return api<OutsourceFile>(`/outsource/inspections/${inspectionId}/files`, { method: 'POST', form })
}
export const deleteOutsourceFile = (id: string) => api<void>(`/outsource/files/${id}`, { method: 'DELETE' })
export const outsourceFilePath = (id: string) => `/outsource/files/${id}/content`

export function useInvalidateOutsource() {
  return useInvalidate()
}
