import { useEffect, useRef } from 'react'
import { DOT_PHYSICS, layoutDots, settleDots, stepDots, type Dot, type Pointer } from '@/lib/dotField'

// The dot field over the moving colours: small dots in LinkMisr's blues and
// red that the mouse pushes aside and swirls, springing back after it. `page`
// lays it over the screen behind every page, answering the mouse anywhere in
// the window (but over a panel with a field of its own — the assistant's
// conversation — only that one moves); without it, it fills the nearest
// .backdrop-wash panel and answers the mouse over it. Kept light for the
// floor's PCs: the canvas is drawn once and left alone, and frames run only
// while a mouse moves or the dots are still settling, redrawing just the box
// round the dots that move — a still mouse, a touch screen, a hidden tab or
// reduced motion cost nothing.
const SPACING = 26
// the backdrop's colours (index.css: --wash-1…4), read off the page so a theme switch is followed
const COLORS = ['--wash-1', '--wash-2', '--wash-3', '--wash-4']
// the glow is drawn in a few steps of alpha, so a frame is a handful of fills
const LEVELS = 5
const BASE_ALPHA = 0.36
// behind a page's cards and tables the resting dots are fainter: they light up as the mouse passes
const PAGE_BASE_ALPHA = 0.24
const MAX_DPR = 1.5
// a box is widened by the largest dot, so a dot on its edge is redrawn whole
const PAD = 5

interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

// the box round every dot that is off its rest (moved, moving or lit), padded
function unrestBox(dots: Dot[]): Box | null {
  let box: Box | null = null
  for (const d of dots) {
    if (d.g < 0.002 && Math.abs(d.x - d.hx) + Math.abs(d.y - d.hy) + Math.abs(d.vx) + Math.abs(d.vy) < 0.01) continue
    const x0 = Math.min(d.x, d.hx) - PAD, x1 = Math.max(d.x, d.hx) + PAD
    const y0 = Math.min(d.y, d.hy) - PAD, y1 = Math.max(d.y, d.hy) + PAD
    if (!box) box = { x0, y0, x1, y1 }
    else {
      box.x0 = Math.min(box.x0, x0)
      box.y0 = Math.min(box.y0, y0)
      box.x1 = Math.max(box.x1, x1)
      box.y1 = Math.max(box.y1, y1)
    }
  }
  return box
}

function union(a: Box | null, b: Box | null): Box | null {
  if (!a) return b && { ...b }
  if (!b) return { ...a }
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }
}

export function BackdropDots({ page = false }: { page?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    // a page's field answers the mouse anywhere in the window; a panel's, over the panel
    const host: HTMLElement | null | undefined = page ? document.documentElement : canvas?.closest<HTMLElement>('.backdrop-wash')
    const ctx = canvas?.getContext('2d')
    if (!canvas || !host || !ctx) return
    const baseAlpha = page ? PAGE_BASE_ALPHA : BASE_ALPHA

    const still = window.matchMedia('(prefers-reduced-motion: reduce)')
    let dots: Dot[] = []
    let colors: string[] = []
    let w = 0
    let h = 0
    let frame = 0
    let client: { x: number; y: number } | null = null
    let last: Pointer | null = null

    const readColors = () => {
      const css = getComputedStyle(document.documentElement)
      colors = COLORS.map((v) => css.getPropertyValue(v).trim() || '#888')
    }

    // one list of dots per colour and glow step, filled with one path each
    const buckets: number[][] = Array.from({ length: COLORS.length * LEVELS }, () => [])
    // what the last frame drew outside rest, so the next one can clear it
    let dirty: Box | null = null

    // draws the dots inside `box` (all of them without one) over a cleared box
    const draw = (box: Box | null = null) => {
      const dpr = canvas.width / Math.max(1, w)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.save()
      if (box) {
        ctx.beginPath()
        ctx.rect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0)
        ctx.clip()
        ctx.clearRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0)
      } else {
        ctx.clearRect(0, 0, w, h)
      }
      for (const b of buckets) b.length = 0
      for (let i = 0; i < dots.length; i++) {
        const d = dots[i]
        if (box && (d.x < box.x0 - PAD || d.x > box.x1 + PAD || d.y < box.y0 - PAD || d.y > box.y1 + PAD)) continue
        buckets[d.c * LEVELS + Math.min(LEVELS - 1, Math.round(d.g * (LEVELS - 1)))].push(i)
      }
      buckets.forEach((list, k) => {
        if (!list.length) return
        const l = k % LEVELS
        const size = 1.8 + l * 0.7
        const half = size / 2
        ctx.fillStyle = colors[Math.floor(k / LEVELS)]
        ctx.globalAlpha = baseAlpha + ((1 - baseAlpha) * l) / (LEVELS - 1)
        ctx.beginPath()
        for (const i of list) ctx.rect(dots[i].x - half, dots[i].y - half, size, size)
        ctx.fill()
      })
      ctx.restore()
    }

    const tick = () => {
      frame = 0
      let pointer: Pointer | null = null
      if (client) {
        const box = canvas.getBoundingClientRect()
        const x = client.x - box.left
        const y = client.y - box.top
        pointer = { x, y, moved: last ? Math.hypot(x - last.x, y - last.y) : 0 }
      }
      last = pointer
      const motion = stepDots(dots, pointer)
      // only the dots off their rest changed: clear and redraw their box,
      // with the last frame's (where they were drawn before)
      const now = unrestBox(dots)
      const box = union(now, dirty)
      dirty = now
      if (box) draw(box)
      if (motion > DOT_PHYSICS.rest) frame = requestAnimationFrame(tick)
      // at rest with the mouse gone: snap the last stragglers home (under a
      // still mouse the dots stay pushed aside, as drawn)
      else if (!client && dirty) {
        settleDots(dots)
        draw(union(dirty, null))
        dirty = null
      }
    }
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(tick)
    }

    const resize = () => {
      w = canvas.clientWidth
      h = canvas.clientHeight
      const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1)
      canvas.width = Math.max(1, Math.round(w * dpr))
      canvas.height = Math.max(1, Math.round(h * dpr))
      dots = layoutDots(w, h, SPACING, COLORS.length)
      dirty = null
      draw()
    }

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || still.matches) return
      // over a panel with a field of its own the page's stays still (it is hidden under it)
      if (page && e.target instanceof Element && e.target.closest('.backdrop-wash')) {
        onLeave()
        return
      }
      client = { x: e.clientX, y: e.clientY }
      wake()
    }
    const onLeave = () => {
      if (!client) return
      client = null
      wake()
    }
    const onMotionPref = () => {
      if (!still.matches) return
      client = null
      cancelAnimationFrame(frame)
      frame = 0
      settleDots(dots)
      dirty = null
      draw()
    }

    readColors()
    resize()
    const sizes = new ResizeObserver(resize)
    sizes.observe(canvas)
    // the theme switch swaps the tokens on <html>
    const theme = new MutationObserver(() => {
      readColors()
      draw()
    })
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    host.addEventListener('pointermove', onMove, { passive: true })
    host.addEventListener('pointerleave', onLeave)
    // the mouse leaving the window, or the window losing focus, lets a page's field settle
    if (page) window.addEventListener('blur', onLeave)
    still.addEventListener('change', onMotionPref)
    return () => {
      cancelAnimationFrame(frame)
      sizes.disconnect()
      theme.disconnect()
      host.removeEventListener('pointermove', onMove)
      host.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('blur', onLeave)
      still.removeEventListener('change', onMotionPref)
    }
  }, [page])

  return <canvas ref={ref} className="wash-dots" />
}
