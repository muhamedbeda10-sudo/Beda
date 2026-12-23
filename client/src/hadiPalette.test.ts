// Hadi's look on this application's colour names (hadi.palette.js): the identity's shades are the library's own for
// LinkMisr's blue, and the words the shared components write read on the grounds they stand on (WCAG AA) — so a new
// version of the library that would break either is caught here, not on the floor.

import { describe, expect, it } from 'vitest'
import { brandVars as libraryBrandVars } from 'hadi-ui'

const palette = await import(/* @vite-ignore */ new URL('../hadi.palette.js', import.meta.url).href)
const { default: config } = await import(/* @vite-ignore */ new URL('../tailwind.config.js', import.meta.url).href)

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('Hadi’s look on the application’s colours', () => {
  it('takes the brand’s shades as the library works them out', () => {
    for (const theme of ['light', 'dark'] as const) {
      expect(palette.brandVars[theme], theme).toEqual(libraryBrandVars({ color: palette.BRAND_COLOR, colorButtons: true }, palette[theme], theme === 'dark'))
    }
  })

  it('writes words that read on their ground, in both themes', () => {
    const { slate, brand, success, warning, danger, info, violet, row, 'row-dark': rowDark } = config.theme.extend.colors
    const pairs: [string, string, string][] = [
      ['white on the action, light', '#ffffff', palette.brandVars.light['--hd-action']],
      ['white on the action, dark', '#ffffff', palette.brandVars.dark['--hd-action']],
      ['white on a danger button', '#ffffff', danger[600]],
      ['neutral badge, light', slate[600], slate[200]],
      ['neutral badge, dark', slate[300], slate[700]],
    ]
    for (const [name, tone] of Object.entries({ success, warning, danger, info, violet }) as [string, Record<number, string>][]) {
      pairs.push([`${name} badge, light`, tone[700], tone[50]], [`${name} badge, dark`, tone[400], tone[950]])
      pairs.push([`${name} on a card, light`, tone[600], '#ffffff'], [`${name} on a card, dark`, tone[400], slate[900]])
    }
    // A list's rows, tinted by the session's state: the muted words and the links on them.
    for (const [name, ground] of Object.entries(row as Record<string, string>)) pairs.push([`muted on row ${name}, light`, slate[500], ground], [`a link on row ${name}, light`, brand[600], ground])
    for (const [name, ground] of Object.entries(rowDark as Record<string, string>)) pairs.push([`muted on row ${name}, dark`, slate[400], ground], [`a link on row ${name}, dark`, brand[400], ground])
    for (const [name, words, ground] of pairs) expect(contrast(words, ground), name).toBeGreaterThanOrEqual(4.5)
  })
})
