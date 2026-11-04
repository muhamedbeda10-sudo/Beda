// ============================================================================
// §28 — The supplier portal: the page a supplier opens from the link quality
// sent it, without an account, in English or Arabic. Its details (the
// "Supplier Information" sheet), then the 35 questions, Yes / No / Not
// applicable, with the details and the evidence each answer asks for — it
// cannot send until they are there. Kept as it goes (a pause after each
// change), sent once; the link then reads only.
// ============================================================================

import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, FileWarning, Languages, Loader2, Save, Send } from 'lucide-react'
import {
  PRE_RESPONSES, PRE_RESPONSE_LABELS, SUPPLIER_INFO_FIELDS, SUPPLIER_INFO_SECTIONS, preMissing,
  type PortalView, type PreAnswer, type PreAnswers, type SupplierFile, type SupplierInfo,
} from '@qc/shared/suppliers'
import { Brand } from '@/components/brand/Brand'
import { Button } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Choice, EvidenceBox } from '@/components/suppliers/common'
import { deletePortalFile, portalFileUrl, savePortal, submitPortal, uploadPortalFile, usePortal } from '@/services/suppliers'

type Lang = 'en' | 'ar'
const T = {
  title: { en: 'Supplier pre-assessment questionnaire', ar: 'استبيان التقييم المبدئي للموردين' },
  intro: {
    en: 'Please give your company’s details, answer every question and attach the documents an answer asks for (certificates, procedures, policies). Your answers are kept as you go; you can come back to this link until it closes.',
    ar: 'برجاء إدخال بيانات الشركة والإجابة على جميع الأسئلة وإرفاق المستندات المطلوبة (الشهادات، الإجراءات، السياسات). يتم حفظ إجاباتك أولاً بأول، ويمكنك العودة لهذا الرابط حتى موعد إغلاقه.',
  },
  open: { en: 'Open until', ar: 'متاح حتى' },
  info: { en: 'Supplier information', ar: 'بيانات المورد' },
  questions: { en: 'Questions', ar: 'الأسئلة' },
  details: { en: 'Details (optional)', ar: 'تفاصيل (اختياري)' },
  required: { en: 'Required', ar: 'مطلوب' },
  evidence: { en: 'Evidence', ar: 'المستندات' },
  other: { en: 'Other documents (optional)', ar: 'مستندات أخرى (اختياري)' },
  answered: { en: 'answered', ar: 'تمت الإجابة' },
  owed: { en: 'still needed before sending', ar: 'مطلوب قبل الإرسال' },
  save: { en: 'Save', ar: 'حفظ' },
  saved: { en: 'Saved', ar: 'تم الحفظ' },
  saving: { en: 'Saving…', ar: 'جارٍ الحفظ…' },
  unsaved: { en: 'Not saved yet', ar: 'لم يُحفظ بعد' },
  send: { en: 'Send the answers', ar: 'إرسال الإجابات' },
  confirm: { en: 'Send your answers? They cannot be changed afterwards.', ar: 'هل تريد إرسال الإجابات؟ لا يمكن تعديلها بعد الإرسال.' },
  thanks: { en: 'Thank you — your answers were sent.', ar: 'شكراً لكم — تم إرسال الإجابات.' },
  thanksMore: { en: 'The quality team will review them and contact you. This page now reads only.', ar: 'سيقوم فريق الجودة بمراجعتها والتواصل معكم. هذه الصفحة الآن للعرض فقط.' },
  gone: { en: 'This link has expired or was replaced.', ar: 'انتهت صلاحية هذا الرابط أو تم استبداله.' },
  invalid: { en: 'This link is not valid.', ar: 'هذا الرابط غير صالح.' },
  askNew: { en: 'Please ask the quality team for a new link.', ar: 'برجاء طلب رابط جديد من فريق الجودة.' },
  missResponse: { en: 'an answer', ar: 'إجابة' },
  missDetails: { en: 'the details', ar: 'التفاصيل' },
  missFile: { en: 'the document', ar: 'المستند' },
  section: { en: 'Section', ar: 'القسم' },
  attach: { en: 'Attach a file', ar: 'إرفاق ملف' },
  photo: { en: 'Take a photo', ar: 'التقاط صورة' },
} as const

const EMPTY: PreAnswer = { response: null, details: '', evaluation: null, remarks: '' }
const AUTOSAVE_MS = 2000

/** The language a supplier reads first: its browser's, Arabic or English. */
function firstLang(): Lang {
  try {
    const kept = localStorage.getItem('qc-portal-lang')
    if (kept === 'ar' || kept === 'en') return kept
  } catch { /* storage closed: the browser's */ }
  return navigator.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en'
}

export function SupplierPortalPage({ token }: { token: string }) {
  const portal = usePortal(token)
  const [lang, setLang] = useState<Lang>(firstLang)
  const t = (k: keyof typeof T) => T[k][lang]
  useEffect(() => {
    try { localStorage.setItem('qc-portal-lang', lang) } catch { /* not kept */ }
    document.title = T.title[lang]
  }, [lang])

  const shell = (children: React.ReactNode) => <div dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} className="min-h-screen bg-slate-100 dark:bg-slate-950">
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
      <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-2">
        <Brand size="sm" />
        <button type="button" className="btn-secondary h-9 px-3 text-sm" onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}><Languages className="h-4 w-4" />{lang === 'en' ? 'عربي' : 'English'}</button>
      </div>
    </header>
    <main className="mx-auto max-w-4xl space-y-4 px-4 py-4">{children}</main>
  </div>

  if (portal.isPending) return shell(<p className="flex items-center justify-center gap-2 py-20 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /></p>)
  if (portal.isError) {
    const status = portal.error instanceof ApiError ? portal.error.status : 0
    return shell(<div className="rounded-2xl bg-white p-6 text-center ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
      <FileWarning className="mx-auto h-10 w-10 text-warning-600" aria-hidden />
      <p className="mt-2 font-semibold">{status === 410 ? t('gone') : status === 404 ? t('invalid') : portal.error.message}</p>
      <p className="mt-1 text-sm text-muted">{t('askNew')}</p>
    </div>)
  }
  return shell(<Questionnaire token={token} view={portal.data} lang={lang} t={t} />)
}

function Questionnaire({ token, view, lang, t }: { token: string; view: PortalView; lang: Lang; t: (k: keyof typeof T) => string }) {
  const [info, setInfo] = useState<SupplierInfo>(view.info)
  const [answers, setAnswers] = useState<PreAnswers>(view.answers)
  const [files, setFiles] = useState<SupplierFile[]>(view.files)
  const [status, setStatus] = useState(view.status)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [showMissing, setShowMissing] = useState(false)
  const readOnly = status !== 'open'
  const counts = useMemo(() => Object.fromEntries(view.questionnaire.questions.map((q) => [q.id, files.filter((f) => f.questionId === q.id).length])), [files])
  const missing = useMemo(() => preMissing(answers, counts, view.questionnaire), [answers, counts, view.questionnaire])
  const answered = view.questionnaire.questions.filter((q) => answers[q.id]?.response).length
  const expires = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-GB', { dateStyle: 'long' }).format(new Date(view.expiresAt))

  async function save(): Promise<boolean> {
    if (!dirty) return true
    setSaving(true)
    setError('')
    try {
      await savePortal(token, { info, answers })
      setDirty(false)
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.')
      if (e instanceof ApiError && e.status === 409) setStatus('submitted')
      return false
    } finally { setSaving(false) }
  }
  const latest = useRef(save)
  latest.current = save
  useEffect(() => {
    if (!dirty || saving || readOnly || error) return
    const timer = window.setTimeout(() => void latest.current(), AUTOSAVE_MS)
    return () => window.clearTimeout(timer)
  }, [dirty, saving, readOnly, error, info, answers])
  // Leaving with changes unsaved: the browser asks first.
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const setAnswer = (id: string, patch: Partial<PreAnswer>) => { setAnswers((all) => ({ ...all, [id]: { ...EMPTY, ...all[id], ...patch } })); setDirty(true); setError('') }
  const addFile = (questionId: string) => async (file: File) => {
    const f = await uploadPortalFile(token, file, questionId)
    setFiles((all) => [...all, f])
  }
  const removeFile = async (f: SupplierFile) => {
    await deletePortalFile(token, f.id)
    setFiles((all) => all.filter((x) => x.id !== f.id))
  }
  const openFile = (f: SupplierFile) => { window.open(portalFileUrl(token, f.id), '_blank', 'noopener') }

  async function send() {
    if (missing.length) { setShowMissing(true); document.getElementById(`q-${missing[0].questionId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return }
    if (!window.confirm(t('confirm'))) return
    if (!(await save())) return
    setSending(true)
    try {
      const done = await submitPortal(token)
      setStatus(done.status)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not send.') }
    finally { setSending(false) }
  }
  const boxWords = { required: t('required'), attach: t('attach'), photo: t('photo') }
  const whatWords = { response: t('missResponse'), details: t('missDetails'), file: t('missFile') }

  return <>
    <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
      <h1 className="text-lg font-bold sm:text-xl">{t('title')}</h1>
      <p className="mt-1 text-sm"><b dir="auto">{view.supplierName}</b> · <span className="text-muted">{view.form}</span></p>
      {readOnly ? <div className="mt-3 flex items-start gap-2 rounded-xl bg-success-50 p-3 text-sm text-success-800 dark:bg-success-500/10 dark:text-success-300">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden /><div><p className="font-semibold">{t('thanks')}</p><p>{t('thanksMore')}</p></div>
      </div> : <>
        <p className="mt-2 text-sm text-muted">{t('intro')}</p>
        <p className="mt-2 text-sm">{t('open')} <b>{expires}</b></p>
      </>}
    </section>

    <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
      <h2 className="mb-3 text-base font-bold">{t('info')}</h2>
      <div className="space-y-4">
        {SUPPLIER_INFO_SECTIONS.map((s) => <fieldset key={s.id} className="space-y-2">
          <legend className="text-sm font-semibold">{s[lang]}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {SUPPLIER_INFO_FIELDS.filter((f) => f.section === s.id).map((f) => <label key={f.key} className="block">
              <span className="label">{f[lang]}</span>
              <input className="input" dir={f.type ? 'ltr' : 'auto'} type={f.type === 'email' ? 'email' : f.type === 'tel' ? 'tel' : f.type === 'url' ? 'url' : 'text'} maxLength={300}
                disabled={readOnly} value={info[f.key] ?? ''} onChange={(e) => { setInfo({ ...info, [f.key]: e.target.value }); setDirty(true); setError('') }} />
            </label>)}
          </div>
        </fieldset>)}
      </div>
    </section>

    {view.questionnaire.sections.map((s) => <section key={s.id} className="space-y-2">
      <h2 className="px-1 text-base font-bold">{t('section')} {s.id}: {s[lang]}</h2>
      {view.questionnaire.questions.filter((q) => q.section === s.id).map((q) => {
        const a = { ...EMPTY, ...answers[q.id] }
        const needs = q.need && a.response === q.need.when ? q.need : null
        const owed = showMissing ? missing.filter((m) => m.questionId === q.id) : []
        return <div key={q.id} id={`q-${q.id}`} className={cn('scroll-mt-20 rounded-2xl bg-white p-4 ring-1 dark:bg-slate-900', owed.length ? 'ring-2 ring-warning-400 dark:ring-warning-500/70' : 'ring-slate-200 dark:ring-slate-800')}>
          <p className="text-sm font-medium"><span className="me-1 text-muted">{s.id}.{q.no}</span>{q[lang]}</p>
          {lang === 'ar' ? <p dir="ltr" className="text-xs text-muted">{q.en}</p> : <p dir="rtl" className="text-xs text-muted">{q.ar}</p>}
          <div className="mt-3 space-y-2">
            <Choice label={`${s.id}.${q.no}`} value={a.response} disabled={readOnly} options={PRE_RESPONSES.map((r) => ({ value: r, label: PRE_RESPONSE_LABELS[r][lang] }))}
              tones={{ yes: 'green', no: 'red', na: 'neutral' }} onChange={(v) => setAnswer(q.id, { response: v })} />
            <label className="block"><span className={cn('label', needs?.details && !a.details.trim() && 'text-warning-800 dark:text-warning-300')}>{needs?.details ? `${t('required')}: ${needs.details[lang]}` : t('details')}</span>
              <textarea dir="auto" rows={needs?.details ? 3 : 1} maxLength={4000} disabled={readOnly} className="input" value={a.details} onChange={(e) => setAnswer(q.id, { details: e.target.value })} /></label>
            {(q.need?.file || counts[q.id] > 0) && <EvidenceBox files={files.filter((f) => f.questionId === q.id)} required={needs?.file?.[lang]} label={t('evidence')} disabled={readOnly}
              onOpen={openFile} onAdd={addFile(q.id)} onRemove={removeFile} canRemove={(f) => f.via === 'portal'} words={boxWords} />}
            {owed.length > 0 && <p role="alert" className="text-xs font-semibold text-warning-800 dark:text-warning-300">{t('required')}: {owed.map((m) => whatWords[m.what]).join('، ')}</p>}
          </div>
        </div>
      })}
    </section>)}

    <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800">
      <span className="label">{t('other')}</span>
      <EvidenceBox files={files.filter((f) => !f.questionId)} disabled={readOnly} onOpen={openFile} onAdd={addFile('')} onRemove={removeFile} canRemove={(f) => f.via === 'portal'} words={boxWords} />
    </section>

    {!readOnly && <div className="sticky bottom-0 z-10 -mx-4 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm"><b className="tabular-nums">{answered} / {view.questionnaire.questions.length}</b> {t('answered')}{missing.length > 0 && <span className="text-muted"> · {missing.length} {t('owed')}</span>}</span>
        <span className="text-xs text-muted" aria-live="polite">{saving ? t('saving') : dirty ? t('unsaved') : t('saved')}</span>
        <div className="ms-auto flex gap-2">
          <Button disabled={!dirty || saving} onClick={() => void save()}><Save className="h-4 w-4" />{t('save')}</Button>
          <Button variant="primary" disabled={sending || saving} onClick={() => void send()}>{sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{t('send')}</Button>
        </div>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-danger-600 dark:text-danger-400">{error}</p>}
    </div>}
  </>
}
