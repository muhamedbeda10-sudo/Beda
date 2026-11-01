// ============================================================================
// §20 — one conversation: what was asked and answered, then the answer being
// written — streamed here, or written by the server while this device follows
// it (the conversation asks again every few seconds while it runs). It keeps
// to the bottom while text streams — unless the reader has scrolled up to
// read, when it stays put and offers a way back down. While a conversation
// loads, the shape of one stands in for it. On the full page (`wide`) the
// thread is a centred column, wide enough for tables and charts.
// ============================================================================

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, MessageSquarePlus } from 'lucide-react'
import type { AiMessage } from '@qc/shared/ai'
import { Button } from '@/components/ui'
import { cn } from '@/lib/utils'
import { aiConversationGone, useAiMessages } from '@/services/queries'
import { useAi, useAiLive } from './AiAssistantProvider'
import { AiCapabilityGrid } from './AiCapabilities'
import { Answer, BotMark, UserBubble } from './AiMessages'
import { Notice } from './AiNotice'
import { answerText, latestAnswerKey, letGoOf, liveView, threadAnnouncement, threadItems } from './liveTurn'
import { noticeCardsWait } from './noticeProposal'
import { taskCardsWait } from './taskProposal'
import { AI_STARTER_QUESTIONS, withPicked } from './suggestions'
import type { AiOpenReportOptions } from './workspace'
import { BackdropWash } from '@/components/ui/BackdropWash'

const NONE: AiMessage[] = []

export function AiThread({
  onAskAgain,
  onExample,
  onSuggestion,
  onOpenReport,
  wide = false,
}: {
  onAskAgain: (question: string) => void
  onExample: (question: string) => void
  /** A follow-up question tapped under the latest answer: into the box, not sent. */
  onSuggestion: (question: string) => void
  onOpenReport: (reportId: string, opts?: AiOpenReportOptions) => void
  /** The full page: a centred column of at most 1100 px. */
  wide?: boolean
}) {
  const { conversationId, openConversation, enabled, draft } = useAi()
  const followed = useAiLive()
  // Asked again every few seconds while this device follows an answer whose stream it lost, until the conversation
  // holds it (or says it runs): a server restarting fails the first fetches.
  const { data, isLoading, isError, error, refetch } = useAiMessages(conversationId, enabled, (messages) => letGoOf(followed, conversationId, messages))
  // Deleted elsewhere (or the assistant taken away) while on screen: what was fetched before is not drawn as going on.
  const gone = conversationId !== null && aiConversationGone(error)
  const live = gone ? null : followed
  const saved = gone ? NONE : (data?.messages ?? NONE)
  const view = liveView(live, conversationId, saved)
  const items = threadItems(live, view)
  // Follow-up questions are offered under the conversation's last answer only: once something is asked after it, they go.
  const latestAnswer = latestAnswerKey(items)
  const empty = conversationId === null && !view.question
  // A card or a first question picked: into the box after what was typed there, so nothing typed is lost.
  const pickExample = (question: string) => onExample(withPicked(draft.current, question))
  // Read out when the answer on screen changes phase; the turn of another conversation says nothing here.
  const announcement = threadAnnouncement(live, conversationId, view, gone ? null : data?.running)
  // §23 — the answer being written here drafted a notice card: the saved answers' cards wait for it to end.
  const noticesWait = noticeCardsWait(live, conversationId, saved)
  // The same for a task card.
  const tasksWait = taskCardsWait(live, conversationId, saved)

  // The question each answer replies to: the user message before it.
  const questions = useMemo(() => {
    const out = new Map<string, string>()
    let asked: string | undefined
    for (const m of view.saved) {
      if (m.role === 'user') asked = answerText(m.parts)
      else if (asked) out.set(m.id, asked)
    }
    return out
  }, [view.saved])

  const scroller = useRef<HTMLDivElement>(null)
  // Kept to the bottom: a ref, read after every draw; the button below follows it as state.
  const stick = useRef(true)
  const [atBottom, setAtBottom] = useState(true)

  // Another conversation, or a new question, starts at the bottom.
  useLayoutEffect(() => {
    stick.current = true
    setAtBottom(true)
  }, [conversationId, live?.key])

  // A new chat's welcome reads from the top; a conversation from its end.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current && !empty) el.scrollTop = el.scrollHeight
  })

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    stick.current = near
    if (near !== atBottom) setAtBottom(near)
  }

  return (
    // The scroller sits in a frame of its own, so "Latest" floats over the thread's foot, centred above the question
    // box, clear of the lines' starts (an Arabic line starts at the right edge).
    // The conversation sits on the app's backdrop in moving colours, with the dot field that answers the mouse.
    <div className="app-backdrop backdrop-wash flex min-h-0 flex-1 flex-col">
      <BackdropWash />
      <div
        ref={scroller}
        onScroll={onScroll}
        className={cn(
          'relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-4',
          wide && 'sm:px-6 lg:px-8 lg:py-6',
        )}
      >
        <div className={cn(wide && 'mx-auto w-full max-w-[1100px]')}>
          {empty && (
            <div className={cn('mx-auto flex w-full flex-col items-center gap-4 py-4', wide ? 'max-w-5xl sm:py-8' : 'max-w-xl')}>
              <div className="flex flex-col items-center gap-2 text-center">
                <BotMark size="lg" />
                <h2 className="font-semibold text-slate-800 dark:text-slate-100">Ask about the factory's record</h2>
                <p className="max-w-2xl text-sm text-muted">
                  Whatever of the record you were given. Every figure comes from a query shown in the answer, which opens as a table and exports to Excel. The assistant only reads; it changes nothing.
                </p>
              </div>
              <AiCapabilityGrid onPick={pickExample} wide={wide} />
              <div className="flex w-full flex-wrap items-center justify-center gap-1.5">
                <span className="text-xs text-muted">Not sure where to start?</span>
                {AI_STARTER_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => pickExample(q)}
                    dir="auto"
                    className="max-w-full rounded-2xl bg-white px-3 py-1.5 text-start text-xs font-medium text-slate-700 shadow-sm ring-1 ring-slate-200 transition-colors hover:bg-emerald-50 hover:text-emerald-800 hover:ring-emerald-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700 dark:hover:bg-emerald-500/15 dark:hover:text-white touch:min-h-[44px]"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {conversationId !== null && isLoading && <ThreadSkeleton />}
          {conversationId !== null && isError && (!data || gone) && (
            <Notice
              tone="red"
              action={
                <>
                  <Button className="h-8 min-h-0 px-3 py-0 text-xs touch:h-11" onClick={() => void refetch()}>
                    Try again
                  </Button>
                  <Button className="h-8 min-h-0 px-3 py-0 text-xs touch:h-11" onClick={() => openConversation(null)}>
                    <MessageSquarePlus className="h-3.5 w-3.5" /> New chat
                  </Button>
                </>
              }
            >
              This conversation could not be loaded. It may have been deleted.
            </Notice>
          )}

          {/* One keyed list, saved and live alike: an answer keeps its key, and so its cards' state, as it is saved. */}
          <div className="space-y-4">
            {items.map((item) =>
              item.kind === 'saved' ? (
                item.message.role === 'user' ? (
                  <UserBubble key={item.key} text={answerText(item.message.parts)} at={item.message.createdAt} attachments={item.message.attachments} />
                ) : (
                  <Answer
                    key={item.key}
                    message={item.message}
                    running={item.message.running ? data?.running : undefined}
                    question={questions.get(item.message.id)}
                    onAskAgain={onAskAgain}
                    latest={item.key === latestAnswer}
                    onSuggestion={onSuggestion}
                    onOpenReport={onOpenReport}
                    noticesWait={noticesWait}
                    tasksWait={tasksWait}
                  />
                )
              ) : item.kind === 'question' ? (
                <UserBubble key={item.key} text={live!.question} attachments={live!.attachments} />
              ) : (
                <Answer
                  key={item.key}
                  turn={live!}
                  question={live!.question}
                  onAskAgain={onAskAgain}
                  latest={item.key === latestAnswer}
                  onSuggestion={onSuggestion}
                  onOpenReport={onOpenReport}
                />
              ),
            )}
          </div>
        </div>

        {/* Mounted with the thread, so a change is heard; remounted with the conversation, so opening one is not. */}
        <p key={conversationId ?? 'new'} role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </div>

      {!atBottom && (
        <button
          type="button"
          onClick={() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })}
          className="absolute inset-x-0 bottom-3 z-10 mx-auto inline-flex h-9 w-fit items-center gap-1 rounded-full bg-white pe-3.5 ps-2.5 text-xs font-semibold text-slate-600 shadow-lift ring-1 ring-slate-200 animate-fade-in hover:text-brand-700 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700 dark:hover:text-white touch:h-11 touch:pe-4 touch:ps-3"
          aria-label="Jump to the latest"
        >
          <ChevronDown className="h-4 w-4" aria-hidden /> Latest
        </button>
      )}
    </div>
  )
}

/** A conversation on its way: a question and an answer in outline. */
function ThreadSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true">
      <p className="sr-only" role="status">
        Loading the conversation…
      </p>
      {[0, 1].map((i) => (
        <div key={i} aria-hidden className="space-y-4">
          <div className="flex justify-end">
            <div className="skeleton h-9 w-2/5 rounded-2xl rounded-br-md" />
          </div>
          <div className="flex items-start gap-2">
            <span className="skeleton h-7 w-7 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2 pt-1">
              <div className="skeleton h-3.5 w-11/12" />
              <div className="skeleton h-3.5 w-4/5" />
              <div className="skeleton h-3.5 w-3/5" />
              {i === 0 && <div className="skeleton mt-3 h-24 w-full" />}
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

/** The open conversation's title (its first question, as the server shortened it). Its own component: it follows the answer being written, the header does not. */
export function AiConversationTitle() {
  const { conversationId, enabled } = useAi()
  const live = useAiLive()
  const { data } = useAiMessages(conversationId, enabled)
  if (conversationId === null) return <>New conversation</>
  return <>{data?.conversation.title ?? (live?.conversationId === conversationId ? live.conversation?.title : undefined) ?? 'Conversation'}</>
}
