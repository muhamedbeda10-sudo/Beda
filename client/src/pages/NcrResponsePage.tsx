// ============================================================================
// §29 — An NCR answered through its link: the page the person responsible
// opens without an account, in English or Arabic. The non-conformity as it
// was reported, then what they write — the immediate correction, its date,
// the root cause and the corrective actions — and their name. Sent once; the
// link then reads only.
// ============================================================================

import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { CheckCircle2, FileWarning, Languages, Loader2, Plus, Send, Trash2 } from 'lucide-react'
import { NCR_DISPOSITIONS, NCR_TYPE_LABELS, type CorrectiveAction, type NcrResponse, type NcrResponseView } from '@qc/shared/qualityRecords'
import { Brand } from '@/components/brand/Brand'
import { Button } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { sendNcrResponse, useNcrResponse } from '@/services/qualityRecords'

type Lang = 'en' | 'ar'
const DISPOSITION_LABELS: Record<typeof NCR_DISPOSITIONS[number], Record<Lang, string>> = {
  Scrap: { en: 'Scrap', ar: 'خردة' },
  Replacement: { en: 'Replacement', ar: 'استبدال' },
  Repair: { en: 'Repair', ar: 'إصلاح' },
  Concession: { en: 'Concession', ar: 'قبول بانحراف' },
}
const T = {
  title: { en: 'Non-conformity report — your response', ar: 'تقرير عدم مطابقة — الرد المطلوب' },
  intro: { en: 'The quality team asks you to answer this non-conformity: the correction made, its root cause and the corrective actions, each with its date.', ar: 'يطلب منك فريق الجودة الرد على حالة عدم المطابقة هذه: الإجراء الفوري الذي تم، والسبب الجذري، والإجراءات التصحيحية بتواريخها.' },
  open: { en: 'Open until', ar: 'متاح حتى' },
  issue: { en: 'The non-conformity', ar: 'عدم المطابقة' },
  order: { en: 'Order no.', ar: 'رقم الأمر' },
  customer: { en: 'Customer', ar: 'العميل' },
  machines: { en: 'Machine', ar: 'الماكينة' },
  source: { en: 'Source', ar: 'المصدر' },
  qty: { en: 'Total / rejected qty', ar: 'الكمية الكلية / المرفوضة' },
  description: { en: 'Description', ar: 'الوصف' },
  answer: { en: 'Your response', ar: 'الرد' },
  name: { en: 'Your name', ar: 'اسمك' },
  immediate: { en: 'Immediate action taken (correction)', ar: 'الإجراء الفوري (التصحيح)' },
  responsible: { en: 'Responsible person', ar: 'المسؤول' },
  date: { en: 'Correction date', ar: 'تاريخ التصحيح' },
  disposition: { en: 'Disposition', ar: 'التصرف في المنتج' },
  required: { en: 'Corrective action required', ar: 'هل يلزم إجراء تصحيحي؟' },
  yes: { en: 'Yes', ar: 'نعم' },
  no: { en: 'No', ar: 'لا' },
  root: { en: 'Root cause', ar: 'السبب الجذري' },
  actions: { en: 'Corrective actions', ar: 'الإجراءات التصحيحية' },
  action: { en: 'Action', ar: 'الإجراء' },
  by: { en: 'Responsibility', ar: 'المسؤولية' },
  due: { en: 'Completion date', ar: 'تاريخ التنفيذ' },
  add: { en: 'Add an action', ar: 'إضافة إجراء' },
  send: { en: 'Send the response', ar: 'إرسال الرد' },
  confirm: { en: 'Send your response? It cannot be changed afterwards.', ar: 'هل تريد إرسال الرد؟ لا يمكن تعديله بعد الإرسال.' },
  needs: { en: 'Your name and the immediate action are required.', ar: 'الاسم والإجراء الفوري مطلوبان.' },
  thanks: { en: 'Thank you — your response was sent.', ar: 'شكراً — تم إرسال الرد.' },
  thanksMore: { en: 'The quality team will follow it up. This page now reads only.', ar: 'سيتابع فريق الجودة الرد. هذه الصفحة الآن للعرض فقط.' },
  gone: { en: 'This link has expired, was replaced or the NCR is closed.', ar: 'انتهت صلاحية هذا الرابط أو تم استبداله أو تم إغلاق التقرير.' },
  invalid: { en: 'This link is not valid.', ar: 'هذا الرابط غير صالح.' },
  askNew: { en: 'Please ask the quality team for a new link.', ar: 'برجاء طلب رابط جديد من فريق الجودة.' },
} as const

function firstLang(): Lang {
  try {
    const kept = localStorage.getItem('qc-portal-lang')
    if (kept === 'ar' || kept === 'en') return kept
  } catch { /* storage closed: the browser's */ }
  return navigator.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en'
}

export function NcrResponsePage({ token }: { token: string }) {
  const link = useNcrResponse(token)
  const [lang, setLang] = useState<Lang>(firstLang)
  const t = (k: keyof typeof T) => T[k][lang]
  useEffect(() => {
    try { localStorage.setItem('qc-portal-lang', lang) } catch { /* not kept */ }
    document.title = T.title[lang]
  }, [lang])

  const shell = (children: ReactNode) => <div dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} className="min-h-screen bg-slate-100 dark:bg-slate-950">
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-2">
        <Brand size="sm" />
        <button type="button" className="btn-secondary h-9 px-3 text-sm" onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}><Languages className="h-4 w-4" />{lang === 'en' ? 'عربي' : 'English'}</button>
      </div>
    </header>
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-4">{children}</main>
  </div>

  if (link.isPending) return shell(<p className="flex items-center justify-center gap-2 py-20 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /></p>)
  if (link.isError) {
    const status = link.error instanceof ApiError ? link.error.status : 0
    return shell(<div className="rounded-2xl bg-white p-6 text-center ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
      <FileWarning className="mx-auto h-10 w-10 text-warning-600" aria-hidden />
      <p className="mt-2 font-semibold">{status === 410 ? t('gone') : status === 404 ? t('invalid') : link.error.message}</p>
      <p className="mt-1 text-sm text-muted">{t('askNew')}</p>
    </div>)
  }
  return shell(<ResponseForm token={token} view={link.data} lang={lang} t={t} />)
}

const card = 'rounded-2xl bg-white p-4 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800'

function ResponseForm({ token, view, lang, t }: { token: string; view: NcrResponseView; lang: Lang; t: (k: keyof typeof T) => string }) {
  const [r, setR] = useState<NcrResponse>({ ...view.response, dispositions: view.response.dispositions ?? [], correctiveActionRequired: view.response.correctiveActionRequired ?? null, respondentName: view.response.respondentName || view.recipient })
  const [sent, setSent] = useState<NcrResponseView | null>(view.submittedAt ? view : null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const set = (patch: Partial<NcrResponse>) => setR((x) => ({ ...x, ...patch }))
  const setAction = (i: number, patch: Partial<CorrectiveAction>) => set({ correctiveActions: r.correctiveActions.map((a, j) => (j === i ? { ...a, ...patch } : a)) })
  const ready = !!(r.respondentName.trim() && r.immediateAction.trim())
  const readOnly = !!sent

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!ready || sending || readOnly) { if (!ready) setError(t('needs')); return }
    if (!window.confirm(t('confirm'))) return
    setSending(true); setError('')
    try {
      const out = await sendNcrResponse(token, { ...r, correctiveActions: r.correctiveActions.filter((a) => a.description.trim()) })
      setSent(out)
      window.scrollTo({ top: 0 })
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setSending(false) }
  }

  const row = (label: string, value: ReactNode) => value ? <div><dt className="text-xs font-semibold text-muted">{label}</dt><dd dir="auto" className="whitespace-pre-wrap break-words text-sm">{value}</dd></div> : null
  const field = (label: string, input: ReactNode, required = false) => <label className="block"><span className="label">{label}{required && <span className="text-danger-600"> *</span>}</span>{input}</label>
  return <>
    <section className={card}>
      <h1 className="text-lg font-bold">{t('title')}</h1>
      <p className="mt-1 text-sm text-muted">{t('intro')}</p>
      <p className="mt-2 text-xs text-muted">{t('open')} {new Date(view.expiresAt).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB')}</p>
    </section>
    {sent && <section role="status" className="flex items-start gap-3 rounded-2xl bg-success-50 p-4 text-success-800 ring-1 ring-success-200 dark:bg-success-500/10 dark:text-success-300 dark:ring-success-500/30">
      <CheckCircle2 className="h-6 w-6 shrink-0" aria-hidden /><div><p className="font-semibold">{t('thanks')}</p><p className="text-sm">{t('thanksMore')}</p></div>
    </section>}
    <section className={card} aria-labelledby="ncr-issue">
      <h2 id="ncr-issue" className="mb-3 text-sm font-bold">{t('issue')} — <span dir="ltr">{view.reference}</span> · {view.date} · {NCR_TYPE_LABELS[view.ncrType]}</h2>
      <dl className="grid gap-3 sm:grid-cols-2">
        {row(t('order'), view.orderNumber)}{row(t('customer'), view.customer)}{row(t('machines'), view.machines.join(', '))}{row(t('source'), view.sources.join(', '))}
        {row(t('qty'), view.totalQuantity || view.rejectedQuantity ? `${view.totalQuantity || '—'} / ${view.rejectedQuantity || '—'}` : '')}
        <div className="sm:col-span-2">{row(t('description'), view.description)}</div>
      </dl>
    </section>
    <form className={card} onSubmit={(e) => void submit(e)} aria-labelledby="ncr-answer">
      <h2 id="ncr-answer" className="mb-3 text-sm font-bold">{t('answer')}</h2>
      <fieldset disabled={readOnly || sending} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {field(t('name'), <input className="input" dir="auto" maxLength={200} autoComplete="name" value={r.respondentName} onChange={(e) => set({ respondentName: e.target.value })} />, true)}
          {field(t('responsible'), <input className="input" dir="auto" maxLength={200} value={r.responsiblePerson} onChange={(e) => set({ responsiblePerson: e.target.value })} />)}
        </div>
        {field(t('immediate'), <textarea className="input min-h-24" dir="auto" maxLength={4000} value={r.immediateAction} onChange={(e) => set({ immediateAction: e.target.value })} />, true)}
        <div className="grid gap-3 sm:grid-cols-2">{field(t('date'), <input className="input" type="date" value={r.correctionDate} onChange={(e) => set({ correctionDate: e.target.value })} />)}</div>
        <fieldset>
          <legend className="label">{t('disposition')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {NCR_DISPOSITIONS.map((d) => <label key={d} className="flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm dark:border-slate-700">
              <input type="checkbox" className="h-4 w-4" checked={r.dispositions.includes(d)} onChange={(e) => set({ dispositions: e.target.checked ? NCR_DISPOSITIONS.filter((x) => x === d || r.dispositions.includes(x)) : r.dispositions.filter((x) => x !== d) })} />
              {DISPOSITION_LABELS[d][lang]}
            </label>)}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">{field(t('required'), <select className="input" value={r.correctiveActionRequired === null ? '' : String(r.correctiveActionRequired)} onChange={(e) => set({ correctiveActionRequired: e.target.value === '' ? null : e.target.value === 'true' })}>
          <option value="">—</option><option value="true">{t('yes')}</option><option value="false">{t('no')}</option>
        </select>)}</div>
        {field(t('root'), <textarea className="input min-h-20" dir="auto" maxLength={4000} value={r.rootCause} onChange={(e) => set({ rootCause: e.target.value })} />)}
        <div className="space-y-2">
          <span className="label">{t('actions')}</span>
          {r.correctiveActions.map((a, i) => <div key={i} className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
            <div className="flex items-center justify-between"><span className="text-xs font-semibold">{t('action')} {i + 1}</span>{!readOnly && <button type="button" className="icon-btn" aria-label={`${t('action')} ${i + 1} ×`} onClick={() => set({ correctiveActions: r.correctiveActions.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></button>}</div>
            <input className="input" dir="auto" maxLength={2000} aria-label={`${t('action')} ${i + 1}`} value={a.description} onChange={(e) => setAction(i, { description: e.target.value })} />
            <div className="grid gap-2 sm:grid-cols-2">
              <input className="input" dir="auto" maxLength={200} aria-label={`${t('by')} ${i + 1}`} placeholder={t('by')} value={a.responsibility} onChange={(e) => setAction(i, { responsibility: e.target.value })} />
              <input className="input" type="date" aria-label={`${t('due')} ${i + 1}`} value={a.completionDate} onChange={(e) => setAction(i, { completionDate: e.target.value })} />
            </div>
          </div>)}
          {!readOnly && r.correctiveActions.length < 50 && <Button type="button" onClick={() => set({ correctiveActions: [...r.correctiveActions, { description: '', responsibility: '', completionDate: '' }] })}><Plus className="h-4 w-4" />{t('add')}</Button>}
        </div>
      </fieldset>
      {error && <p role="alert" className="mt-3 text-sm text-danger-600">{error}</p>}
      {!readOnly && <div className="mt-4 flex justify-end"><Button type="submit" variant="primary" disabled={sending}>{sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{t('send')}</Button></div>}
    </form>
  </>
}
