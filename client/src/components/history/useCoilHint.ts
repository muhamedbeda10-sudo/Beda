import { useCoilSearch, useCoilUsage } from '@/services/queries'

/**
 * A coil number that finds no session is not always a wrong number: the coil may be registered and not used yet, or
 * used outside the other filters. This says which; it stays quiet when no registered coil starts with what was typed.
 */
export function useCoilHint(term: string, enabled: boolean): string | null {
  const typed = term.trim().toLowerCase()
  // The usage call lists its coils separated by commas: a number holding one cannot be asked about.
  const on = enabled && typed !== '' && !typed.includes(',')
  const search = useCoilSearch(term, 100, on)
  // The search also matches a grade or a supplier: only a coil's own number counts here.
  const found = on && !search.isPlaceholderData ? (search.data ?? []).filter((c) => c.coilNumber.toLowerCase().startsWith(typed) && !c.coilNumber.includes(',')) : []
  const exact = found.find((c) => c.coilNumber.toLowerCase() === typed)
  const named = (exact ? [exact] : found.slice(0, 3)).map((c) => c.coilNumber)
  const usage = useCoilUsage(named)
  if (named.length === 0 || !usage.isSuccess) return null
  const used = new Set(usage.data.map((u) => u.coilNumber.toLowerCase()))
  const usedNames = named.filter((n) => used.has(n.toLowerCase()))
  if (usedNames.length > 0) return `${usedNames.length === 1 ? 'Coil' : 'Coils'} ${usedNames.join(', ')}: recorded in samples, but none within the other filters. Clear them to see the sessions.`
  return `${named.length === 1 ? 'Coil' : 'Coils'} ${named.join(', ')}: registered, but not recorded in any sample yet.`
}
