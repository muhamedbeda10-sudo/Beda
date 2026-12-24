import type { Config } from './config'
import type { Db } from './db/pool'
import type { ImageStorage } from './images/storage'
import type { AiModelClient } from './ai/model'
import type { AnswerRunner } from './ai/answerRunner'
import type { AiReader } from './ai/reader'
import { RateLimiter } from './lib/rateLimit'

/** Everything a route module needs, handed in once when the app is built. */
export interface AppContext {
  config: Config
  db: Db
  images: ImageStorage
  loginLimiter: RateLimiter
  version: string
  /** The build this process started from, when a release packaged it (scripts/package.mjs). */
  build?: string
  /** §20 — the model behind the AI assistant: Anthropic in production, a scripted stand-in in tests. */
  ai: AiModelClient
  /** §20 — the assistant's read-only way into the database, set up at start. */
  aiReader: AiReader
  /** §20 — questions per person, so one runaway client cannot spend the month's cap in minutes. */
  aiLimiter: RateLimiter
  /** §20 — saved reports run or exported per person: free, but every run reads the database. */
  aiReportLimiter: RateLimiter
  /** §20 — the assistant's answers, written on the server whatever happens to the request that asked (answerRunner.ts). */
  answers: AnswerRunner
}
