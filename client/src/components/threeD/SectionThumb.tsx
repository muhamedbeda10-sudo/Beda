// §30 — a part's section as a small drawing, for the cards: the same outline the model is built from, without a 3D
// context per card (a browser keeps only a handful of those).

import { useMemo } from 'react'
import type { UprightParams } from '@qc/shared/threeD'
import { uprightOutline } from './uprightGeometry'

export function SectionThumb({ params, className }: { params: UprightParams; className?: string }) {
  const { d, box } = useMemo(() => {
    const outline = uprightOutline(params, 5)
    const xs = outline.map((p) => p[0])
    const ys = outline.map((p) => p[1])
    const minX = Math.min(...xs)
    const maxX = Math.max(...xs)
    const maxY = Math.max(...ys)
    const pad = Math.max(maxX - minX, maxY) * 0.08
    // The drawing's Y runs up, the screen's down.
    const path = outline.map((p, i) => `${i ? 'L' : 'M'}${(p[0] - minX + pad).toFixed(2)} ${(maxY - p[1] + pad).toFixed(2)}`).join(' ') + ' Z'
    return { d: path, box: `0 0 ${(maxX - minX + 2 * pad).toFixed(2)} ${(maxY + 2 * pad).toFixed(2)}` }
  }, [params])
  return (
    <svg viewBox={box} className={className} role="img" aria-label="Section of the part" preserveAspectRatio="xMidYMid meet">
      <path d={d} className="fill-slate-400 stroke-slate-600 dark:fill-slate-400 dark:stroke-slate-200" strokeWidth={0.6} strokeLinejoin="round" />
    </svg>
  )
}
