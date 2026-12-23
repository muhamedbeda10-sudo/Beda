import plugin from 'tailwindcss/plugin'
import { BRAND_COLOR, brandVars, channels, danger, dark, info, light, orange, pink, rows, slate, success, teal, unknown, warning } from './hadi.palette.js'

// ============================================================================
// Design tokens. The look is Hadi's, the design system all of the company's
// applications share (hadi-ui, kept in client/vendor): its colours come through
// ./hadi.palette.js, its corners and shadows through the --hd-* names. Spacing
// is Tailwind's 4 px scale. Type runs 12/13/14/16/20/24 (xs, 13, sm, base, xl,
// 2xl). Corners: 10 for a control (lg, xl), 16 for a card (2xl), 20 for a
// dialog (3xl), 7 for what sits inside a control (md). Colour is named by
// meaning — success, warning, danger, info, neutral — and the families the
// screens name by colour (emerald, amber, rose, violet…) are the same states.
// ============================================================================

// The LinkMisr blue of the logo: the application's identity on Hadi's look.
const brand = {
  50: brandVars.light['--hd-brand-tint'],
  100: '#d9e4f9',
  200: '#b4c8f2',
  300: '#85a4e8',
  400: '#7694e6',
  500: '#3357c2',
  600: BRAND_COLOR,
  700: '#193a8a',
  800: '#162f6d',
  900: '#12275a',
  950: '#0b1839',
}

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontSize: {
        13: ['13px', { lineHeight: '18px' }],
      },
      borderRadius: {
        md: '7px',
        lg: 'var(--hd-radius-control)',
        xl: 'var(--hd-radius-control)',
        '2xl': 'var(--hd-radius-block)',
        '3xl': 'var(--hd-radius-dialog)',
      },
      colors: {
        // Secondary text, by theme (index.css).
        muted: 'rgb(var(--c-muted) / <alpha-value>)',
        // The one main action and what is chosen: the brand, a shade lighter in the dark (white on it reads in both).
        action: 'var(--hd-action)',
        // The page behind the cards, and the line around a control (a button, a text box).
        ground: { DEFAULT: light.bg, dark: dark.bg },
        edge: { DEFAULT: light.edge, dark: dark.edge },
        // A table's rows, opaque (hadi.palette.js).
        row: rows.light,
        'row-dark': rows.dark,
        slate,
        neutral: slate,
        success,
        emerald: success,
        green: success,
        warning,
        amber: warning,
        danger,
        rose: danger,
        red: danger,
        info,
        blue: info,
        violet: unknown,
        // The charts' further hues, after the brand's and the states'.
        orange,
        teal,
        pink,
        // Brand palette, taken from the LinkMisr logo: the royal blue of
        // "LINK" and the red of "MISR". Every tone is defined here once.
        brand,
        accent: {
          50: '#fdecec',
          100: '#fbd5d6',
          200: '#f6a9ab',
          300: '#ef7276',
          400: '#e84a50',
          500: '#e3202a',
          600: '#c4161f',
          700: '#a2131a',
          800: '#841418',
          900: '#6e1418',
        },
      },
      fontFamily: {
        // Hadi's: Archivo for Latin letters and figures, IBM Plex Sans Arabic for Arabic (hadi-ui/fonts.css).
        sans: ['"Archivo Variable"', '"IBM Plex Sans Arabic"', 'system-ui', '-apple-system', '"Segoe UI"', 'Roboto', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      boxShadow: {
        // Hadi's three depths: a control, a card, what floats over the page.
        sm: 'var(--m-low)',
        card: 'var(--m-card)',
        hover: 'var(--m-card), 0 10px 24px -14px rgb(15 26 21 / 0.3)',
        lift: 'var(--m-high)',
        glow: 'inset 0 1px 0 rgb(255 255 255 / 0.18), 0 1px 2px rgb(15 26 21 / 0.2)',
      },
      keyframes: {
        wiggle: { '0%, 100%': { transform: 'rotate(0deg)' }, '20%, 60%': { transform: 'rotate(-14deg)' }, '40%, 80%': { transform: 'rotate(14deg)' } },
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'scale-in': {
          from: { opacity: '0', transform: 'scale(.96) translateY(6px)' },
          to: { opacity: '1', transform: 'scale(1) translateY(0)' },
        },
        'slide-up': {
          from: { transform: 'translateY(100%)' },
          to: { transform: 'translateY(0)' },
        },
        'slide-in-right': {
          from: { opacity: '.4', transform: 'translateX(48px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        'grow-x': {
          from: { transform: 'scaleX(0)' },
          to: { transform: 'scaleX(1)' },
        },
        'page-in': {
          from: { opacity: '0', transform: 'translateY(10px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'drop-in': {
          from: { opacity: '0', transform: 'translateY(-6px) scale(.98)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        'pop': {
          '0%': { transform: 'scale(1)' },
          '50%': { transform: 'scale(1.12)' },
          '100%': { transform: 'scale(1)' },
        },
        shimmer: {
          from: { backgroundPosition: '-200% 0' },
          to: { backgroundPosition: '200% 0' },
        },
      },
      animation: {
        'fade-in': 'fade-in .18s ease-out',
        'scale-in': 'scale-in .18s cubic-bezier(.16,1,.3,1)',
        'slide-up': 'slide-up .24s cubic-bezier(.16,1,.3,1)',
        'slide-in-right': 'slide-in-right .32s cubic-bezier(.16,1,.3,1)',
        'grow-x': 'grow-x .8s cubic-bezier(.16,1,.3,1) both',
        'page-in': 'page-in .28s cubic-bezier(.16,1,.3,1)',
        'drop-in': 'drop-in .16s cubic-bezier(.16,1,.3,1)',
        pop: 'pop .28s ease-out',
        shimmer: 'shimmer 1.6s linear infinite',
      },
    },
  },
  plugins: [
    // The application's identity on the library's own names, for what is drawn with --hd-*; paper keeps the light one.
    plugin(({ addBase }) => {
      addBase({
        ':root': { '--c-muted': channels(light.muted) },
        ':root.dark': { '--c-muted': channels(dark.muted) },
        ':root.hd-root': brandVars.light,
        '@media screen': { ':root.hd-root.dark': brandVars.dark },
      })
    }),
    plugin(({ addVariant }) => {
      // `touch:` — a finger on a tablet or phone: controls grow to a 44 px target there and stay compact under a mouse.
      // `mouse:` — a mouse, trackpad or pen: what only a pointer that hovers should get (icons whose words are in a tooltip).
      //
      // Tailwind writes these media blocks before the width ones (sm:, md:…), so on their own they would lose to a
      // width class on the same element: `h-11 sm:h-10 touch:h-11` drew 40 px on every tablet. `:root &` makes the
      // selector one class stronger (`:root .touch\:h-11`), so the pointer wins whatever the width — a width class
      // still applies where the pointer class says nothing. Two rules follow from the `:root` in front:
      //   - write `dark:touch:…` for a dark-mode touch value: `.dark` lands at the end (`:is(.dark *)`), and it beats
      //     a plain `touch:` as `dark:` beats a plain class;
      //   - write `touch:group-hover:…`, never `group-hover:touch:…`: a group/peer variant outside it would need the
      //     group to be an ancestor of :root, and never matches.
      // (Registering them as `screens` with `raw` was tried: Tailwind then drops every max-* and range class.)
      addVariant('touch', '@media (pointer: coarse) { :root & }')
      addVariant('mouse', '@media (pointer: fine) { :root & }')
    }),
  ],
}
