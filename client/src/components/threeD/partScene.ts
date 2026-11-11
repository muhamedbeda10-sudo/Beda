// ============================================================================
// §30 — the part drawn in 3D (three.js): the upright's metal from its section
// (uprightGeometry.ts), the dimensions as numbered balloons on it, and the one
// picked drawn out in full — extension lines, arrows, its nominal — with the
// camera turned to face it.
//
// Imperative on purpose: the scene is built once and told what changed (the
// sizes, the dimensions, the one picked, the theme); it draws a frame only
// when something moved, so a tablet left on this page is not kept busy.
// ============================================================================

import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import type { DimensionStatus } from '@qc/shared/types'
import type { ThreeDFeature, UprightParams } from '@qc/shared/threeD'
import { SLOT, featureAnnotation, leftOf, runHoles, shownLength, uprightBounds, uprightPieces, type Annotation, type Hole, type P3, type ViewName } from './uprightGeometry'

/** A dimension as the scene shows it. */
export interface SceneMark {
  id: string
  /** Its number in the list. */
  n: number
  name: string
  feature: ThreeDFeature | null
  status: DimensionStatus
  /** What the picked one's label reads: its nominal and tolerance. */
  text: string
}

const VIEW_DIRECTION: Record<ViewName, [number, number, number]> = {
  iso: [1, 0.75, 1.25],
  front: [0.38, 0.28, 1],
  side: [1, 0.22, 0.3],
  web: [0.6, -1, 0.45],
}

const FOV = 28
const BALLOON = 'pointer-events-auto absolute left-0 top-0 flex select-none items-center justify-center whitespace-nowrap rounded-full font-bold tabular-nums shadow-md ring-1 transition-[background-color,box-shadow] duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500'
const BALLOON_TONE: Record<DimensionStatus, string> = {
  Pending: 'bg-white text-slate-700 ring-slate-300 dark:bg-slate-800 dark:text-slate-100 dark:ring-slate-600',
  Pass: 'bg-emerald-600 text-white ring-emerald-700',
  Warning: 'bg-amber-400 text-slate-900 ring-amber-500',
  Fail: 'bg-rose-600 text-white ring-rose-700',
}

/** A path with its corners rounded: the slot's outline. */
function roundedPath(points: [number, number][], radius: number): THREE.Path {
  const path = new THREE.Path()
  const n = points.length
  for (let i = 0; i < n; i++) {
    const prev = points[(i + n - 1) % n]
    const here = points[i]
    const next = points[(i + 1) % n]
    const toPrev = new THREE.Vector2(prev[0] - here[0], prev[1] - here[1])
    const toNext = new THREE.Vector2(next[0] - here[0], next[1] - here[1])
    const r = Math.min(radius, toPrev.length() / 2, toNext.length() / 2)
    const a = toPrev.setLength(r).add(new THREE.Vector2(here[0], here[1]))
    const b = toNext.setLength(r).add(new THREE.Vector2(here[0], here[1]))
    if (i === 0) path.moveTo(a.x, a.y)
    else path.lineTo(a.x, a.y)
    path.quadraticCurveTo(here[0], here[1], b.x, b.y)
  }
  path.closePath()
  return path
}

function holePath(hole: Hole): THREE.Path {
  if (hole.shape === 'round') return new THREE.Path().absarc(hole.z, hole.v, hole.diameter / 2, 0, Math.PI * 2, false)
  const z0 = hole.z - SLOT.length / 2
  const w = SLOT.wide / 2
  const n = SLOT.narrow / 2
  return roundedPath(
    [
      [z0, hole.v - w], [z0 + SLOT.straight, hole.v - w], [z0 + SLOT.straight + SLOT.taper, hole.v - n], [z0 + SLOT.length, hole.v - n],
      [z0 + SLOT.length, hole.v + n], [z0 + SLOT.straight + SLOT.taper, hole.v + n], [z0 + SLOT.straight, hole.v + w], [z0, hole.v + w],
    ],
    1.6,
  )
}

/** The upright's metal: a plate for each straight run (with its holes), a piece of a ring for each bend. */
export function uprightGeometries(p: UprightParams): THREE.BufferGeometry[] {
  const length = shownLength(p)
  const h = p.th / 2
  const out: THREE.BufferGeometry[] = []
  for (const piece of uprightPieces(p)) {
    if (piece.kind === 'run') {
      const dx = piece.to[0] - piece.from[0]
      const dy = piece.to[1] - piece.from[1]
      const reach = Math.hypot(dx, dy)
      const d: [number, number] = [dx / reach, dy / reach]
      const n = leftOf(d)
      const shape = new THREE.Shape()
      shape.moveTo(0, 0)
      shape.lineTo(length, 0)
      shape.lineTo(length, reach)
      shape.lineTo(0, reach)
      shape.closePath()
      for (const hole of runHoles(p, piece, length)) shape.holes.push(holePath(hole))
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: p.th, bevelEnabled: false, curveSegments: 20 })
      // The plate's own axes — along the length, along the run, through the thickness — set into the part's.
      const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(d[0], d[1], 0), new THREE.Vector3(n[0], n[1], 0))
      m.setPosition(piece.from[0] - n[0] * h, piece.from[1] - n[1] * h, 0)
      geometry.applyMatrix4(m)
      out.push(geometry)
    } else {
      const outer = piece.radius + h
      const inner = Math.max(0.02, piece.radius - h)
      const clockwise = piece.a1 < piece.a0
      const shape = new THREE.Shape()
      shape.moveTo(piece.centre[0] + outer * Math.cos(piece.a0), piece.centre[1] + outer * Math.sin(piece.a0))
      shape.absarc(piece.centre[0], piece.centre[1], outer, piece.a0, piece.a1, clockwise)
      shape.lineTo(piece.centre[0] + inner * Math.cos(piece.a1), piece.centre[1] + inner * Math.sin(piece.a1))
      shape.absarc(piece.centre[0], piece.centre[1], inner, piece.a1, piece.a0, !clockwise)
      shape.closePath()
      out.push(new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false, curveSegments: 10 }))
    }
  }
  return out
}

const v3 = (p: P3) => new THREE.Vector3(p[0], p[1], p[2])

export class PartScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(FOV, 1, 1, 10000)
  private controls: OrbitControls
  private model = new THREE.Group()
  private drawn = new THREE.Group()
  private metal = new THREE.MeshStandardMaterial({ color: 0xcfd7e1, metalness: 0.12, roughness: 0.5 })
  private edge = new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.55 })
  private line = new LineMaterial({ color: 0x1e46a8, linewidth: 2.5, depthTest: false, transparent: true })
  private arrow = new THREE.MeshBasicMaterial({ color: 0x1e46a8, depthTest: false, transparent: true })
  private params: UprightParams | null = null
  private marks: SceneMark[] = []
  private selected: string | null = null
  private balloons = new Map<string, { el: HTMLButtonElement; at: THREE.Vector3; picked: boolean }>()
  private frame = 0
  private tween: { from: THREE.Vector3; to: THREE.Vector3; targetFrom: THREE.Vector3; targetTo: THREE.Vector3; start: number; ms: number } | null = null
  private observer: ResizeObserver
  private disposed = false
  /** A balloon was pressed. */
  onPick: (id: string) => void = () => undefined

  constructor(private host: HTMLElement, private overlay: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.domElement.className = 'block h-full w-full touch-none outline-none'
    host.appendChild(this.renderer.domElement)

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xaab4c3, 1.7))
    // A lamp that travels with the eye: whichever face is turned to the person is lit.
    const lamp = new THREE.DirectionalLight(0xffffff, 1.5)
    lamp.position.set(-0.4, 0.8, 1)
    this.camera.add(lamp)
    this.scene.add(this.camera, this.model, this.drawn)
    this.drawn.renderOrder = 10

    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = false
    this.controls.zoomSpeed = 0.9
    this.controls.addEventListener('change', () => this.request())
    // A hand on the model takes over from a turn in progress.
    this.controls.addEventListener('start', () => (this.tween = null))

    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(host)
    this.resize()
  }

  setTheme(dark: boolean): void {
    this.metal.color.set(dark ? 0xb4c0d0 : 0xcfd7e1)
    this.edge.color.set(dark ? 0x0b1220 : 0x334155)
    const ink = dark ? 0x8fb4ff : 0x1e46a8
    this.line.color.set(ink)
    this.arrow.color.set(ink)
    this.request()
  }

  /** The model's sizes: the metal is built again, the camera stays where the person left it unless the part is new. */
  setParams(params: UprightParams): void {
    const first = this.params === null
    const same = this.params !== null && JSON.stringify(this.params) === JSON.stringify(params)
    if (same) return
    this.params = params
    for (const child of [...this.model.children]) {
      this.model.remove(child)
      ;(child as THREE.Mesh).geometry.dispose()
    }
    for (const geometry of uprightGeometries(params)) {
      this.model.add(new THREE.Mesh(geometry, this.metal))
      this.model.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 28), this.edge))
    }
    this.layoutMarks()
    if (first) this.look('iso', null, false)
    else this.request()
  }

  /** The dimensions and the one picked: the balloons are laid out again, the picked one drawn out and faced. */
  setMarks(marks: SceneMark[], selected: string | null): void {
    const moved = selected !== this.selected
    this.marks = marks
    this.selected = selected
    this.layoutMarks()
    if (moved && this.params) {
      const mark = marks.find((m) => m.id === selected)
      const annotation = mark?.feature ? featureAnnotation(mark.feature, this.params) : null
      this.look(annotation?.view ?? 'iso', annotation, true)
    }
  }

  /** Turn to one of the standing views, the whole model in sight. */
  view(name: ViewName): void {
    this.look(name, null, true)
  }

  private annotationOf(mark: SceneMark): Annotation | null {
    return this.params && mark.feature ? featureAnnotation(mark.feature, this.params) : null
  }

  private layoutMarks(): void {
    for (const child of [...this.drawn.children]) {
      this.drawn.remove(child)
      const geometry = (child as THREE.Mesh).geometry
      geometry?.dispose()
    }
    const seen = new Set<string>()
    if (this.params) {
      const size = Math.max(this.params.a, this.params.d)
      for (const mark of this.marks) {
        const annotation = this.annotationOf(mark)
        if (!annotation) continue
        seen.add(mark.id)
        const picked = mark.id === this.selected
        let balloon = this.balloons.get(mark.id)
        if (!balloon) {
          const el = document.createElement('button')
          el.type = 'button'
          el.addEventListener('click', () => this.onPick(mark.id))
          this.overlay.appendChild(el)
          balloon = { el, at: new THREE.Vector3(), picked: false }
          this.balloons.set(mark.id, balloon)
        }
        balloon.at.copy(v3(annotation.label))
        balloon.picked = picked
        balloon.el.className = `${BALLOON} ${BALLOON_TONE[mark.status]} ${picked ? 'z-10 h-8 gap-1.5 px-3 text-sm ring-2 ring-brand-500 dark:ring-brand-300' : 'h-6 min-w-6 px-1.5 text-[11px] opacity-90 hover:opacity-100'}`
        balloon.el.textContent = picked ? `${mark.name}  ${mark.text}`.trim() : String(mark.n)
        balloon.el.setAttribute('aria-label', `${mark.n}. ${mark.name} ${mark.text}`.trim())
        balloon.el.setAttribute('aria-pressed', String(picked))
        if (!picked) continue
        const positions: number[] = []
        for (const [a, b] of annotation.lines) positions.push(...a, ...b)
        const geometry = new LineSegmentsGeometry().setPositions(positions)
        const lines = new LineSegments2(geometry, this.line)
        lines.renderOrder = 10
        this.drawn.add(lines)
        const head = size * 0.045
        for (const arrow of annotation.arrows) {
          const cone = new THREE.Mesh(new THREE.ConeGeometry(head * 0.3, head, 14), this.arrow)
          const dir = v3(arrow.dir).normalize()
          cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)
          cone.position.copy(v3(arrow.tip)).addScaledVector(dir, -head / 2)
          cone.renderOrder = 11
          this.drawn.add(cone)
        }
      }
    }
    for (const [id, balloon] of this.balloons) {
      if (seen.has(id)) continue
      balloon.el.remove()
      this.balloons.delete(id)
    }
    this.request()
  }

  /** Face `view`: on the picked dimension when there is one, on the whole model otherwise. */
  private look(view: ViewName, annotation: Annotation | null, animate: boolean): void {
    if (!this.params) return
    const { min, max } = uprightBounds(this.params)
    const centre = new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2)
    const radius = new THREE.Vector3(max[0] - min[0], max[1] - min[1], max[2] - min[2]).length() / 2
    const section = Math.hypot(max[0] - min[0], max[1] - min[1]) / 2
    // A dimension of the section is read at the section's size, not the whole length's.
    const reach = annotation && annotation.view === 'front' ? section * 1.55 : radius * 1.15
    const target = annotation ? v3(annotation.label).lerp(new THREE.Vector3(centre.x, centre.y, annotation.label[2]), annotation.view === 'front' ? 0.75 : 0.5) : centre
    const aspect = this.camera.aspect || 1
    const half = THREE.MathUtils.degToRad(FOV / 2)
    const fit = reach / Math.sin(Math.atan(Math.tan(half) * Math.min(1, aspect)))
    const distance = fit / (annotation?.zoom ?? 1)
    const position = target.clone().addScaledVector(new THREE.Vector3(...VIEW_DIRECTION[view]).normalize(), distance)
    this.camera.near = Math.max(1, distance / 100)
    this.camera.far = distance * 20 + radius * 4
    this.camera.updateProjectionMatrix()
    if (!animate) {
      this.camera.position.copy(position)
      this.controls.target.copy(target)
      this.controls.update()
      this.request()
      return
    }
    this.tween = { from: this.camera.position.clone(), to: position, targetFrom: this.controls.target.clone(), targetTo: target, start: performance.now(), ms: 520 }
    this.request()
  }

  private resize(): void {
    const w = Math.max(1, this.host.clientWidth)
    const h = Math.max(1, this.host.clientHeight)
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.line.resolution.set(w, h)
    this.request()
  }

  private request(): void {
    if (this.frame || this.disposed) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.draw()
    })
  }

  private draw(): void {
    if (this.disposed) return
    if (this.tween) {
      const t = Math.min(1, (performance.now() - this.tween.start) / this.tween.ms)
      const k = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
      // Round the model rather than through it: the eye keeps its distance as it swings.
      const from = this.tween.from.clone().sub(this.tween.targetFrom)
      const to = this.tween.to.clone().sub(this.tween.targetTo)
      const length = THREE.MathUtils.lerp(from.length(), to.length(), k)
      const dir = from.normalize().lerp(to.normalize(), k)
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0)
      const target = this.tween.targetFrom.clone().lerp(this.tween.targetTo, k)
      this.camera.position.copy(target).addScaledVector(dir.normalize(), length)
      this.controls.target.copy(target)
      if (t >= 1) this.tween = null
      else this.request()
      this.controls.update()
    }
    this.renderer.render(this.scene, this.camera)
    const w = this.host.clientWidth
    const h = this.host.clientHeight
    const point = new THREE.Vector3()
    for (const balloon of this.balloons.values()) {
      point.copy(balloon.at).project(this.camera)
      const behind = point.z > 1 || point.z < -1
      balloon.el.style.display = behind ? 'none' : ''
      // The picked one's label hangs under its dimension line, so the line and its arrows stay in sight.
      balloon.el.style.transform = `translate(${((point.x + 1) / 2) * w}px, ${((1 - point.y) / 2) * h}px) translate(-50%, ${balloon.picked ? '8px' : '-50%'})`
    }
  }

  dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    this.controls.dispose()
    for (const group of [this.model, this.drawn]) for (const child of group.children) (child as THREE.Mesh).geometry?.dispose()
    for (const balloon of this.balloons.values()) balloon.el.remove()
    this.balloons.clear()
    this.metal.dispose()
    this.edge.dispose()
    this.line.dispose()
    this.arrow.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}
