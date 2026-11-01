import { describe, expect, it } from 'vitest'
import { splashPlayed } from './AiSplash'

const store = (v: Record<string, string>) => ({ getItem: (k: string) => v[k] ?? null })

describe('splashPlayed', () => {
  const now = Date.UTC(2026, 10, 1, 12)

  it('plays on a first opening', () => {
    expect(splashPlayed(store({}), store({}), now)).toBe(false)
  })

  it('does not play twice in one tab', () => {
    expect(splashPlayed(store({ 'ai-splash': '1' }), store({}), now)).toBe(true)
  })

  it('does not play in a tab opened within ten minutes of another, and plays again after', () => {
    expect(splashPlayed(store({}), store({ 'ai-splash': String(now - 9 * 60_000) }), now)).toBe(true)
    expect(splashPlayed(store({}), store({ 'ai-splash': String(now - 11 * 60_000) }), now)).toBe(false)
  })

  it('reads a damaged record as never played', () => {
    expect(splashPlayed(store({}), store({ 'ai-splash': 'x' }), now)).toBe(false)
  })
})
