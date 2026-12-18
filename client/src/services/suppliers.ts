import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  Assessment, PortalSaveRequest, PortalView, RatingImportResult, RatingImportRow, SaveAssessmentRequest, SaveRatingRequest, SaveSupplierRequest,
  StartAssessmentRequest, StartAssessmentResponse, Supplier, SupplierDetail, SupplierFile, SupplierList, SupplierListQuery, SupplierRating, SupplierRatingList,
} from '@qc/shared/suppliers'
import { BUILTIN_AUDIT, BUILTIN_PRE, type AuditQuestionnaire, type CurrentQuestionnaires, type PreQuestionnaire, type Questionnaire, type SaveQuestionnaireRequest } from '@qc/shared/suppliers'
import type { ColumnValuesResponse } from '@qc/shared/api'
import { api, ApiError, qs } from '@/lib/api'
import { ImageRejected, prepareImage } from '@/services/imageStore'

const KEY = ['suppliers'] as const

export function useSuppliers(query: SupplierListQuery) {
  return useQuery({ queryKey: [...KEY, 'list', query], queryFn: () => api<SupplierList>(`/suppliers${qs({ ...query })}`) })
}
/** The questions an evaluation asks: its saved version (fetched once — a version never changes), or the built-in form. */
export function useQuestionnaire<K extends 'pre' | 'audit'>(kind: K, id: string | null): (K extends 'pre' ? PreQuestionnaire : AuditQuestionnaire) | undefined {
  const q = useQuery({ queryKey: [...KEY, 'questionnaire', id], queryFn: () => api<Questionnaire>(`/suppliers/questionnaires/${id}`), enabled: !!id, staleTime: Infinity })
  return (id ? q.data : kind === 'pre' ? BUILTIN_PRE : BUILTIN_AUDIT) as (K extends 'pre' ? PreQuestionnaire : AuditQuestionnaire) | undefined
}
/** What a new evaluation asks, and the versions saved. */
export function useCurrentQuestionnaires() {
  return useQuery({ queryKey: [...KEY, 'questionnaires', 'current'], queryFn: () => api<CurrentQuestionnaires>('/suppliers/questionnaires/current') })
}
export function useSaveQuestionnaire() {
  const invalidate = useInvalidate()
  return useMutation({ mutationFn: (body: SaveQuestionnaireRequest & { source: 'edited' | 'excel' }) => api<Questionnaire>('/suppliers/questionnaires', { method: 'POST', body }), onSuccess: invalidate })
}

/** §28 — the Periodic rating tab: every supplier's ratings. */
/** The periodic ratings' list query; `cf` and `sort` are Excel's column filters (JSON) and sort ("column:asc|desc"). */
export interface RatingListQuery { q?: string; period?: string; grade?: 'A' | 'B' | 'C'; cf?: string; sort?: string; offset?: number; limit?: number }
/** One column's values for its Excel menu, under the ratings' other filters. */
export const loadRatingValues = (query: RatingListQuery, column: string, search: string) =>
  api<ColumnValuesResponse>(`/suppliers/ratings/values${qs({ ...query, offset: undefined, limit: undefined, column, search: search || undefined })}`)
export function useRatings(query: RatingListQuery) {
  return useQuery({ queryKey: [...KEY, 'ratings', query], queryFn: () => api<SupplierRatingList>(`/suppliers/ratings${qs({ ...query })}`) })
}
export const fetchAllRatings = (query: RatingListQuery) => api<SupplierRatingList>(`/suppliers/ratings${qs({ ...query, offset: 0, limit: 5000 })}`)
/** One column's values for its Excel menu, under the suppliers' other filters. */
export const loadSupplierValues = (query: SupplierListQuery, column: string, search: string) =>
  api<ColumnValuesResponse>(`/suppliers/values${qs({ ...query, offset: undefined, limit: undefined, column, search: search || undefined })}`)
/** Every supplier the filters find, for the Excel file. */
export const fetchAllSuppliers = (query: SupplierListQuery) => api<SupplierList>(`/suppliers${qs({ ...query, offset: 0, limit: 5000 })}`)

export function useSupplier(id: string | null) {
  return useQuery({ queryKey: [...KEY, 'one', id], queryFn: () => api<SupplierDetail>(`/suppliers/${id}`), enabled: !!id, staleTime: 0 })
}

function useInvalidate() {
  const client = useQueryClient()
  return () => Promise.all([client.invalidateQueries({ queryKey: KEY }), client.invalidateQueries({ queryKey: ['audit'] })])
}

export function useSaveSupplier(id?: string) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (body: SaveSupplierRequest) => api<Supplier>(`/suppliers${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body }),
    onSuccess: invalidate,
  })
}
export function useDeleteSupplier() {
  const invalidate = useInvalidate()
  return useMutation({ mutationFn: (id: string) => api<void>(`/suppliers/${id}`, { method: 'DELETE' }), onSuccess: invalidate })
}

export function useStartAssessment(supplierId: string) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (body: StartAssessmentRequest) => api<StartAssessmentResponse>(`/suppliers/${supplierId}/assessments`, { method: 'POST', body }),
    onSuccess: invalidate,
  })
}
export function useNewPortalLink() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: ({ id, version, portalDays }: { id: string; version: number; portalDays: number }) =>
      api<StartAssessmentResponse>(`/suppliers/assessments/${id}/link`, { method: 'POST', body: { version, portalDays } }),
    onSuccess: invalidate,
  })
}
export function useSaveAssessment(id: string) {
  const invalidate = useInvalidate()
  return useMutation({ mutationFn: (body: SaveAssessmentRequest) => api<Assessment>(`/suppliers/assessments/${id}`, { method: 'PUT', body }), onSuccess: invalidate })
}
/** submit (a paper questionnaire sent for the supplier), complete (graded), reopen (administrators). */
export function useAssessmentStep(id: string) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: ({ step, version }: { step: 'submit' | 'complete' | 'reopen'; version: number }) => api<Assessment>(`/suppliers/assessments/${id}/${step}`, { method: 'POST', body: { version } }),
    onSuccess: invalidate,
  })
}
export function useDeleteAssessment() {
  const invalidate = useInvalidate()
  return useMutation({ mutationFn: (id: string) => api<void>(`/suppliers/assessments/${id}`, { method: 'DELETE' }), onSuccess: invalidate })
}

/** A photo is brought down to size on the device (a phone's camera writes megabytes); a PDF goes as it is. */
export async function prepareEvidence(file: File): Promise<Blob & { name?: string }> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return file
  try {
    const prepared = await prepareImage(file, 0.8)
    return Object.assign(prepared.blob, { name: file.name.replace(/\.[^.]+$/, '') + '.jpg' })
  } catch (e) {
    if (e instanceof ImageRejected) throw new ApiError(400, 'validation', e.message)
    throw e
  }
}

async function evidenceForm(file: File, questionId: string): Promise<FormData> {
  const ready = await prepareEvidence(file)
  const form = new FormData()
  form.append('questionId', questionId)
  form.append('file', ready, ready.name ?? file.name)
  return form
}

export async function uploadAssessmentFile(assessmentId: string, file: File, questionId: string) {
  return api<SupplierFile>(`/suppliers/assessments/${assessmentId}/files`, { method: 'POST', form: await evidenceForm(file, questionId) })
}
export const deleteSupplierFile = (id: string) => api<void>(`/suppliers/files/${id}`, { method: 'DELETE' })
export const supplierFilePath = (id: string) => `/suppliers/files/${id}/content`

export function useSaveRating(supplierId: string, id?: string) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (body: SaveRatingRequest) => api<SupplierRating>(id ? `/suppliers/ratings/${id}` : `/suppliers/${supplierId}/ratings`, { method: id ? 'PUT' : 'POST', body }),
    onSuccess: invalidate,
  })
}
export function useDeleteRating() {
  const invalidate = useInvalidate()
  return useMutation({ mutationFn: (id: string) => api<void>(`/suppliers/ratings/${id}`, { method: 'DELETE' }), onSuccess: invalidate })
}
export const importRatings = (rows: RatingImportRow[]) => api<RatingImportResult>('/suppliers/ratings/import', { method: 'POST', body: { rows } })
export function useInvalidateSuppliers() {
  return useInvalidate()
}

// ---- The portal: no account, the link's token in every path ----------------------------------------

const portal = (token: string) => `/supplier-portal/${encodeURIComponent(token)}`
export function usePortal(token: string) {
  return useQuery({ queryKey: ['supplier-portal', token], queryFn: () => api<PortalView>(portal(token), { noRetry: true }), retry: false, refetchOnWindowFocus: false })
}
export const savePortal = (token: string, body: PortalSaveRequest) => api<PortalView>(portal(token), { method: 'PUT', body, noRetry: true })
export const submitPortal = (token: string) => api<PortalView>(`${portal(token)}/submit`, { method: 'POST', body: {}, noRetry: true })
export async function uploadPortalFile(token: string, file: File, questionId: string) {
  return api<SupplierFile>(`${portal(token)}/files`, { method: 'POST', form: await evidenceForm(file, questionId), noRetry: true })
}
export const deletePortalFile = (token: string, id: string) => api<void>(`${portal(token)}/files/${id}`, { method: 'DELETE', noRetry: true })
export const portalFileUrl = (token: string, id: string) => `/api${portal(token)}/files/${id}/content`
