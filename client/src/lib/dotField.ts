// The dot field behind the assistant's conversation (components/ui/BackdropDots):
// a loose grid of small coloured dots that the mouse pushes aside and swirls,
// each sprung back to its place. Pure — the canvas drawing lives in the
// component — so the layout and the physics are tested here.

export interface Dot {
  /** home: where the dot rests */
  hx: number
  hy: number
  x: number
  y: number
  vx: number
  vy: number
  /** glow, 0..1: eases up near the mouse and back down after it */
  g: number
  /** index into the field's colours */
  c: number
}

export interface Pointer {
  x: number
  y: number
  /** how far it moved since the last frame, px — the swirl comes from this,
      so a pointer that stands still lets the field come to rest */
  moved?: number
}

export const DOT_PHYSICS = {
  /** how far the mouse reaches, px */
  radius: 150,
  /** outward push at the mouse's centre */
  push: 5,
  /** sideways swirl round a moving mouse (at full speed) */
  swirl: 1.6,
  /** the pointer speed, px a frame, that gives the full swirl */
  swirlSpeed: 24,
  /** pull back home */
  spring: 0.05,
  /** velocity kept each frame */
  damping: 0.82,
  /** how fast a dot's glow follows its target */
  glowEase: 0.14,
  /** the field is still once no dot moves more than this in a frame */
  rest: 0.03,
} as const

/**
 * A loose grid over w × h: one dot every `spacing` px, nudged up to `jitter`
 * px off the grid so it reads as scattered, coloured in broad diagonal bands
 * of the `colors` so neighbours share a colour.
 */
export function layoutDots(w: number, h: number, spacing: number, colors: number, jitter = spacing * 0.3, rand: () => number = Math.random): Dot[] {
  if (!(w > 0) || !(h > 0) || !(spacing > 0) || colors < 1) return []
  const dots: Dot[] = []
  const cols = Math.ceil(w / spacing)
  const rows = Math.ceil(h / spacing)
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < cols; k++) {
      const hx = (k + 0.5) * spacing + (rand() * 2 - 1) * jitter
      const hy = (r + 0.5) * spacing + (rand() * 2 - 1) * jitter
      const band = (hx / w) * 1.4 + (hy / h) + rand() * 0.25
      dots.push({ hx, hy, x: hx, y: hy, vx: 0, vy: 0, g: 0, c: Math.floor(band * 2) % colors })
    }
  }
  return dots
}

/**
 * One frame: the pointer (null when it has left) pushes and swirls the dots
 * within its reach and lights them; each is sprung home and damped. Returns the
 * largest move of any one dot, so the caller stops drawing once it is under
 * `rest` — however many dots the field holds.
 */
export function stepDots(dots: Dot[], pointer: Pointer | null, p: typeof DOT_PHYSICS = DOT_PHYSICS): number {
  const r2 = p.radius * p.radius
  const swirl = pointer ? p.swirl * Math.min(1, (pointer.moved ?? 0) / p.swirlSpeed) : 0
  let motion = 0
  for (const d of dots) {
    let glow = 0
    if (pointer) {
      const dx = d.x - pointer.x
      const dy = d.y - pointer.y
      const dist2 = dx * dx + dy * dy
      if (dist2 < r2 && dist2 > 0.0001) {
        const dist = Math.sqrt(dist2)
        const f = (1 - dist / p.radius) ** 2
        const nx = dx / dist
        const ny = dy / dist
        d.vx += nx * f * p.push - ny * f * swirl
        d.vy += ny * f * p.push + nx * f * swirl
      }
      const hdx = d.hx - pointer.x
      const hdy = d.hy - pointer.y
      const home2 = hdx * hdx + hdy * hdy
      if (home2 < r2 * 1.6) glow = 1 - Math.sqrt(home2 / (r2 * 1.6))
    }
    d.vx = (d.vx + (d.hx - d.x) * p.spring) * p.damping
    d.vy = (d.vy + (d.hy - d.y) * p.spring) * p.damping
    d.x += d.vx
    d.y += d.vy
    const dg = (glow - d.g) * p.glowEase
    d.g += dg
    motion = Math.max(motion, Math.abs(d.vx) + Math.abs(d.vy) + Math.abs(dg) * 10)
  }
  return motion
}

/** At rest: every dot home and unlit, so the field can be drawn once and left. */
export function settleDots(dots: Dot[]): void {
  for (const d of dots) {
    d.x = d.hx
    d.y = d.hy
    d.vx = 0
    d.vy = 0
    d.g = 0
  }
}
