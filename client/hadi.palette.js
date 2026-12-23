// ============================================================================
// Hadi's colours under the names this application's screens use. The one
// source is the library (hadi-ui/tokens.json): the ramps below are worked out
// from it as the stylesheet is built, so a new version of the library recolours
// every screen, and no screen holds a colour of its own.
//
// Each ramp serves both themes, as the screens write them (`bg-white
// dark:bg-slate-900`): its light end holds the light look's grounds and lines
// and the dark look's words, its dark end the reverse.
//
// Plain #rrggbb rather than var(--hd-…): Tailwind's opacity (`bg-slate-200/70`)
// and the pictures made of the charts (components/ai/chartImage) need a colour
// that can be read. For what follows the theme by itself, use the --hd-* names.
// ============================================================================

import { createRequire } from 'node:module'

const { look, shared } = createRequire(import.meta.url)('hadi-ui/tokens.json')
const { light, dark } = look

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
/** A colour as `R G B`, for a custom property used with an opacity. */
export const channels = (hex) => rgb(hex).join(' ')
/** `a` moved toward `b` by `t` (0 to 1). */
export const mix = (a, b, t) => {
  const to = rgb(b)
  return `#${rgb(a).map((n, i) => Math.round(n + (to[i] - n) * t).toString(16).padStart(2, '0')).join('')}`
}

/** The page's ground and lines, and its words: `slate` and `neutral` on the screens. */
export const slate = {
  50: light.quiet,
  100: mix(light.quiet, light.border, 0.45),
  200: light.border,
  300: dark.soft,
  400: dark.muted,
  500: light.muted,
  600: light.soft,
  700: dark.rule,
  800: dark.quiet,
  900: dark.surface,
  950: dark.bg,
}

/** A state's ramp: 50 its tint, 500 its shape, 700 its words in the light; 400 its words and 950 its tint in the dark. */
const state = (name) => {
  const tint = light[`${name}-tint`]
  const fill = light[`${name}-fill`]
  const word = light[name]
  return {
    50: tint,
    100: mix(tint, fill, 0.1),
    200: mix(tint, fill, 0.3),
    300: mix(dark[name], '#ffffff', 0.25),
    400: dark[name],
    500: fill,
    600: mix(fill, word, 0.55),
    700: word,
    800: mix(word, '#000000', 0.15),
    900: mix(word, '#000000', 0.35),
    950: dark[`${name}-tint`],
  }
}
export const success = state('success')
export const warning = state('warning')
export const danger = state('danger')
export const info = state('info')
export const unknown = state('unknown')

/** A chart's hue as a ramp: 500 the hue itself, its light and dark ends for a tinted square and its sign. */
const hue = (n) => {
  const at = shared[`hue-${n}`]
  const out = { 500: at }
  for (const [step, t] of [[50, 0.9], [100, 0.82], [200, 0.65], [300, 0.45], [400, 0.22]]) out[step] = mix(at, '#ffffff', t)
  for (const [step, t] of [[600, 0.12], [700, 0.32], [800, 0.45], [900, 0.58], [950, 0.72]]) out[step] = mix(at, '#000000', t)
  return out
}
// Its 500 a step lighter than the hue: a chart's ninth slice, beside the amber of its fourth.
export const orange = { ...hue(2), 500: mix(shared['hue-2'], '#ffffff', 0.2) }
export const teal = hue(4)
export const pink = hue(5)

/**
 * The application's identity: LinkMisr's blue, as `brandVars` of the library works it out from #1e46a8 (the test beside
 * the stylesheet's holds the two together). The states keep Hadi's colours.
 */
export const BRAND_COLOR = '#1e46a8'
export const brandVars = {
  light: {
    '--hd-brand': '#1e46a8',
    '--hd-on-brand': '#ffffff',
    '--hd-brand-tint': '#e9edf6',
    '--hd-link': '#1e46a8',
    '--hd-action': '#1e46a8',
    '--hd-on-action': '#ffffff',
  },
  dark: {
    '--hd-brand': '#5472bd',
    '--hd-on-brand': '#ffffff',
    '--hd-brand-tint': '#172638',
    '--hd-link': '#7890cb',
    '--hd-action': '#5472bd',
    '--hd-on-action': '#ffffff',
  },
}

/** Rows that must be opaque, so a cell pinned over them can take the row's colour: a tint laid over the card. */
const row = (ground, over) => ({
  hover: over.hover,
  chosen: over.chosen,
  hold: mix(ground, over.warning, over.rest),
  'hold-hover': mix(ground, over.warning, over.on),
  defect: mix(ground, over.danger, over.rest),
  'defect-hover': mix(ground, over.danger, over.on),
  prior: over.prior,
  'prior-hover': over.priorHover,
})
export const rows = {
  light: row(light.surface, {
    hover: light.quiet, chosen: brandVars.light['--hd-brand-tint'], warning: light['warning-tint'], danger: light['danger-tint'], rest: 0.45, on: 1,
    prior: light.bg, priorHover: light.border,
  }),
  dark: row(dark.surface, {
    hover: mix(dark.surface, dark.quiet, 0.6), chosen: brandVars.dark['--hd-brand-tint'], warning: dark['warning-tint'], danger: dark['danger-tint'], rest: 0.6, on: 1,
    prior: mix(dark.surface, dark.quiet, 0.5), priorHover: dark.quiet,
  }),
}

export { light, dark }
