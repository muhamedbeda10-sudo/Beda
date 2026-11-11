// §30 — the 3D model on the page: the scene (partScene.ts) in a frame, its standing views as buttons, and a word
// when the device cannot draw it — the list beside it still works then, so measuring never waits on the picture.

import { useEffect, useRef, useState } from 'react'
import { Box, PanelBottom, PanelRight, Square } from 'lucide-react'
import type { UprightParams } from '@qc/shared/threeD'
import { useApp } from '@/store/AppContext'
import { cn } from '@/lib/utils'
import { PartScene, type SceneMark } from './partScene'
import { shownLength, type ViewName } from './uprightGeometry'

const VIEWS: { id: ViewName; label: string; icon: typeof Box }[] = [
  { id: 'iso', label: '3D', icon: Box },
  { id: 'front', label: 'Section', icon: Square },
  { id: 'side', label: 'Side', icon: PanelRight },
  { id: 'web', label: 'Web', icon: PanelBottom },
]

export function PartViewer({ params, marks, selected, onSelect, className }: {
  params: UprightParams
  marks: SceneMark[]
  selected: string | null
  onSelect?: (id: string) => void
  className?: string
}) {
  const { theme } = useApp()
  const host = useRef<HTMLDivElement>(null)
  const overlay = useRef<HTMLDivElement>(null)
  const scene = useRef<PartScene | null>(null)
  const pick = useRef(onSelect)
  pick.current = onSelect
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!host.current || !overlay.current) return
    try {
      const made = new PartScene(host.current, overlay.current)
      made.onPick = (id) => pick.current?.(id)
      scene.current = made
      return () => {
        made.dispose()
        scene.current = null
      }
    } catch {
      // No WebGL on this device (or it is switched off): the page says so and goes on without the picture.
      setFailed(true)
    }
  }, [])

  const paramsKey = JSON.stringify(params)
  const marksKey = JSON.stringify(marks)
  useEffect(() => {
    scene.current?.setTheme(theme === 'dark')
  }, [theme])
  useEffect(() => {
    scene.current?.setParams(params)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramsKey])
  useEffect(() => {
    scene.current?.setMarks(marks, selected)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marksKey, selected, paramsKey])

  const shown = shownLength(params)
  return (
    <div className={cn('relative min-h-0 overflow-hidden rounded-2xl bg-gradient-to-b from-slate-50 to-slate-200/70 ring-1 ring-slate-200 dark:from-slate-800 dark:to-slate-900 dark:ring-slate-700', className)}>
      <div ref={host} className="absolute inset-0" role="img" aria-label="3D model of the part" />
      <div ref={overlay} className="pointer-events-none absolute inset-0 overflow-hidden" />
      {failed ? (
        <p className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-muted">This device cannot draw the 3D model. The dimensions list still works.</p>
      ) : (
        <>
          <div className="absolute left-2 top-2 flex gap-1 rounded-xl bg-white/85 p-1 shadow-card ring-1 ring-slate-200 backdrop-blur dark:bg-slate-900/85 dark:ring-slate-700" role="group" aria-label="View">
            {VIEWS.map((v) => (
              <button key={v.id} type="button" onClick={() => scene.current?.view(v.id)} className="flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-slate-200 dark:hover:bg-slate-800">
                <v.icon className="h-3.5 w-3.5" />
                {v.label}
              </button>
            ))}
          </div>
          {shown < params.length && (
            <p className="pointer-events-none absolute bottom-2 left-2 rounded-lg bg-white/80 px-2 py-1 text-[11px] text-slate-600 ring-1 ring-slate-200 backdrop-blur dark:bg-slate-900/80 dark:text-slate-300 dark:ring-slate-700">
              Showing {shown} mm of {params.length} mm<span className="hidden sm:inline"> · drag to turn, scroll or pinch to zoom</span>
            </p>
          )}
        </>
      )}
    </div>
  )
}
