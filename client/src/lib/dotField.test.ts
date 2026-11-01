import { describe, it, expect } from 'vitest'
import { DOT_PHYSICS, layoutDots, settleDots, stepDots } from './dotField'

// a fixed sequence, so the layout is the same every run
const seq = (...v: number[]) => {
  let i = 0
  return () => v[i++ % v.length]
}

describe('layoutDots', () => {
  it('puts one dot per grid cell, at rest on its home, inside the colours', () => {
    const dots = layoutDots(100, 60, 20, 4, 0, seq(0.5))
    expect(dots).toHaveLength(5 * 3)
    expect(dots[0]).toMatchObject({ hx: 10, hy: 10, x: 10, y: 10, vx: 0, vy: 0, g: 0 })
    expect(dots.every((d) => d.c >= 0 && d.c < 4 && Number.isInteger(d.c))).toBe(true)
  })

  it('keeps the jitter within its bound', () => {
    const dots = layoutDots(200, 200, 25, 3, 5)
    dots.forEach((d, i) => {
      const k = i % 8, r = Math.floor(i / 8)
      expect(Math.abs(d.hx - (k + 0.5) * 25)).toBeLessThanOrEqual(5)
      expect(Math.abs(d.hy - (r + 0.5) * 25)).toBeLessThanOrEqual(5)
    })
  })

  it('gives nothing for an empty or unmeasured box', () => {
    expect(layoutDots(0, 100, 20, 4)).toEqual([])
    expect(layoutDots(100, Number.NaN, 20, 4)).toEqual([])
    expect(layoutDots(100, 100, 0, 4)).toEqual([])
    expect(layoutDots(100, 100, 20, 0)).toEqual([])
  })
})

describe('stepDots', () => {
  it('is still with no pointer and every dot home', () => {
    const dots = layoutDots(300, 200, 30, 4)
    expect(stepDots(dots, null)).toBe(0)
  })

  it('pushes a dot near the pointer away and lights it, leaves a far one alone', () => {
    const dots = layoutDots(1000, 40, 20, 1, 0, seq(0))
    const near = dots[2]; // home (50, 10)
    const far = dots[40]; // home (810, 10)
    const motion = stepDots(dots, { x: 40, y: 10 })
    expect(motion).toBeGreaterThan(0)
    expect(near.x).toBeGreaterThan(near.hx)
    expect(near.g).toBeGreaterThan(0)
    expect(far.x).toBe(far.hx)
    expect(far.g).toBe(0)
  })

  it('springs back and comes to rest once the pointer leaves', () => {
    const dots = layoutDots(400, 300, 25, 4)
    for (let i = 0; i < 20; i++) stepDots(dots, { x: 150 + i * 5, y: 150, moved: 5 })
    let frames = 0
    while (stepDots(dots, null) > DOT_PHYSICS.rest) {
      frames++
      expect(frames).toBeLessThan(600)
    }
    for (const d of dots) {
      expect(Math.abs(d.x - d.hx)).toBeLessThan(0.5)
      expect(d.g).toBeLessThan(0.05)
    }
  })

  it('swirls round a moving pointer, not round a still one', () => {
    const still = layoutDots(100, 40, 20, 1, 0, seq(0))
    const moving = layoutDots(100, 40, 20, 1, 0, seq(0))
    stepDots(still, { x: 50, y: 30 })
    stepDots(moving, { x: 50, y: 30, moved: DOT_PHYSICS.swirlSpeed })
    // the dot straight above the pointer: pushed only up when still, also sideways when moving
    expect(still[2].x).toBe(still[2].hx)
    expect(moving[2].x).not.toBe(moving[2].hx)
  })

  it('settles under a pointer that stays still', () => {
    const dots = layoutDots(400, 300, 25, 4)
    let frames = 0
    while (stepDots(dots, { x: 120, y: 90 }) > DOT_PHYSICS.rest) {
      frames++
      expect(frames).toBeLessThan(600)
    }
  })
})

describe('settleDots', () => {
  it('puts every dot home and unlit', () => {
    const dots = layoutDots(200, 200, 20, 4)
    stepDots(dots, { x: 100, y: 100 })
    settleDots(dots)
    expect(dots.every((d) => d.x === d.hx && d.y === d.hy && d.vx === 0 && d.vy === 0 && d.g === 0)).toBe(true)
  })
})
