import { useCoilSearch, useCoilUsage } from '@/services/queries'

/** The most coils one search gives and one usage call takes, and the most usages it answers (server, coils.routes.ts). */
const COILS_MAX = 100
const USAGE_MAX = 500

/** "Coil A", "Coils A, B, C and 4 more" */
const names = (coils: string[]) => `${coils.length === 1 ? 'Coil' : 'Coils'} ${coils.slice(0, 3).join(', ')}${coils.length > 3 ? ` and ${coils.length - 3} more` : ''}`

/**
 * A coil number that finds no session is not always a wrong number: the coil may be registered and not used yet, or
 * used outside the other filters. This says which; it stays quiet when no registered coil starts with what was typed.
 */
export function useCoilHint(term: string, enabled: boolean): string | null {
  const typed = term.trim().toLowerCase()
  // The usage call lists its coils separated by commas: a number holding one cannot be asked about.
  const on = enabled && typed !== '' && !typed.includes(',')
  const search = useCoilSearch(term, COILS_MAX, on)
  // The search also matches a grade or a supplier: only a coil's own number counts here.
  const found = on && !search.isPlaceholderData ? (search.data ?? []).filter((c) => c.coilNumber.toLowerCase().startsWith(typed) && !c.coilNumber.includes(',')) : []
  const exact = found.find((c) => c.coilNumber.toLowerCase() === typed)
  // Too many to ask about at once: a longer number is needed before anything is said.
  const coils = exact ? [exact.coilNumber] : found.length < COILS_MAX ? found.map((c) => c.coilNumber) : []
  const usage = useCoilUsage(coils)
  if (coils.length === 0 || !usage.isSuccess || usage.data.length >= USAGE_MAX) return null
  const used = new Set(usage.data.map((u) => u.coilNumber.toLowerCase()))
  const usedCoils = coils.filter((n) => used.has(n.toLowerCase()))
  if (usedCoils.length > 0) return `${names(usedCoils)}: recorded in samples, but none within the other filters. Clear them to see the sessions.`
  return `${names(coils)}: registered, but not recorded in any sample yet.`
}
