// ============================================================================
// §30 — a site's racking drawn in 3D (three.js) from its layout
// (shared/threeDSites.ts): the building, the selective racking with its frames,
// bracing, beams, splices and aisle ties, the shuttle racking with its frames,
// brackets and rails, and the drawing's dimensions written on it. A person
// walks it (a finger or the arrow keys), looks at it from above, goes to a
// place or an assembly detail, and taps a place to pin a note on it.
//
// What the layout drawing gives is drawn to its figures. The components' own
// sections — upright, beam, bracing, base plate, rail and bracket — are not on
// such a drawing: they are typical ones, and the screen says so.
//
// Imperative, as partScene.ts: built once, told what changed, and a frame is
// drawn only when something moved.
// ============================================================================

import * as THREE from 'three'
import {
  laneNumber, selectiveAisles, selectiveEnd, selectiveFrames, selectiveRows, shuttleEnd, shuttleSouth, sitePlace,
  type SitePoint, type WarehouseLayout,
} from '@qc/shared/threeDSites'

export type SiteMode = 'walk' | 'overview'

/** A note's pin on the model. */
export interface ScenePin {
  id: string
  /** What the pin reads. */
  label: string
  tone: 'defect' | 'note' | 'closed' | 'draft'
  /** Said to a screen reader, and in the tooltip. */
  title: string
  x: number
  y: number
  z: number
}

/** A place to go to: a standing view of an area, or an assembly detail seen close. */
export interface SiteSpot {
  id: string
  label: string
  group: 'Places' | 'Assembly details'
  /** What the detail shows of the drawing, and what is typical. */
  note?: string
}

export interface SceneState {
  mode: SiteMode
  /** Where the person stands, in words; null from above. */
  where: string | null
  /** The eye's height, in metres; null from above. */
  eye: number | null
  /** The note of the detail gone to, until the person walks away. */
  note: string
}

const EYE = 1.7
const MIN_Y = 0.4
const RADIUS = 0.35
const PIN = 'pointer-events-auto absolute left-0 top-0 flex h-7 min-w-7 select-none items-center justify-center whitespace-nowrap rounded-full px-1.5 text-xs font-bold tabular-nums shadow-md ring-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 touch:h-9 touch:min-w-9'
const PIN_TONE: Record<ScenePin['tone'], string> = {
  defect: 'bg-rose-600 text-white ring-rose-700',
  note: 'bg-amber-400 text-slate-900 ring-amber-500',
  closed: 'bg-emerald-600 text-white ring-emerald-700 opacity-80',
  draft: 'bg-action text-white ring-brand-700',
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
const mm = (metres: number) => String(Math.round(metres * 1000))

/** Several boxes as one geometry; `v` is how often a face's texture repeats up its height. */
function boxes(list: { s: [number, number, number]; p: [number, number, number]; v?: number }[]): THREE.BufferGeometry {
  const position: number[] = []
  const normal: number[] = []
  const uv: number[] = []
  for (const b of list) {
    const g = new THREE.BoxGeometry(...b.s).toNonIndexed()
    const ps = g.getAttribute('position').array
    const ns = g.getAttribute('normal').array
    const us = g.getAttribute('uv').array
    for (let i = 0; i < ps.length; i += 3) {
      position.push(ps[i] + b.p[0], ps[i + 1] + b.p[1], ps[i + 2] + b.p[2])
      normal.push(ns[i], ns[i + 1], ns[i + 2])
    }
    for (let i = 0; i < us.length; i += 2) uv.push(us[i], us[i + 1] * (b.v ?? 1))
    g.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  return out
}

/** An upright: an open C section, its slotted web on +z, standing on y = 0. Typical, not the supplier's. */
function uprightGeometry(width: number, depth: number, height: number): THREE.BufferGeometry {
  const t = 0.006
  const v = height / 0.05
  return boxes([
    { s: [width, height, t], p: [0, height / 2, depth / 2 - t / 2], v },
    { s: [t, height, depth - t], p: [-(width / 2 - t / 2), height / 2, -t / 2], v },
    { s: [t, height, depth - t], p: [width / 2 - t / 2, height / 2, -t / 2], v },
    { s: [0.022, height, t], p: [-(width / 2 - 0.011), height / 2, -depth / 2 + t / 2], v },
    { s: [0.022, height, t], p: [width / 2 - 0.011, height / 2, -depth / 2 + t / 2], v },
  ])
}

const M = new THREE.Matrix4()
const Q = new THREE.Quaternion()
const P = new THREE.Vector3()
const S = new THREE.Vector3()
const E = new THREE.Euler()

/** Many copies of one geometry in one material, drawn in one call. */
class Batch {
  private readonly items: number[] = []
  constructor(private readonly material: THREE.Material, private readonly geometry: THREE.BufferGeometry) {}
  add(x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0): void {
    this.items.push(x, y, z, sx, sy, sz, rx, ry, rz)
  }
  /** As the geometry is, turned about the upright axis. */
  at(x: number, y: number, z: number, ry = 0): void {
    this.items.push(x, y, z, 1, 1, 1, 0, ry, 0)
  }
  build(parent: THREE.Object3D, shadows = true): THREE.InstancedMesh | null {
    const n = this.items.length / 9
    if (!n) return null
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, n)
    const a = this.items
    for (let i = 0; i < n; i++) {
      const o = i * 9
      E.set(a[o + 6], a[o + 7], a[o + 8])
      mesh.setMatrixAt(i, M.compose(P.set(a[o], a[o + 1], a[o + 2]), Q.setFromEuler(E), S.set(a[o + 3], a[o + 4], a[o + 5])))
    }
    mesh.frustumCulled = false
    mesh.castShadow = shadows
    mesh.receiveShadow = shadows
    parent.add(mesh)
    return mesh
  }
}

/** The same sequence every time: the pallets' loads look the same on every visit. */
function seeded(seed: number): () => number {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

interface Spot extends SiteSpot {
  from: [number, number, number]
  to: [number, number, number]
}

interface Label {
  sprite: THREE.Sprite
  ratio: number
}

export class WarehouseScene {
  onPick: (point: SitePoint) => void = () => {}
  onPin: (id: string) => void = () => {}
  onState: (state: SceneState) => void = () => {}

  readonly spots: readonly SiteSpot[]

  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(66, 1, 0.08, 700)
  private readonly fog = new THREE.Fog(0xcdd2d6, 40, 170)
  private readonly raycaster = new THREE.Raycaster()
  private readonly roof = new THREE.Group()
  private readonly dimensions = new THREE.Group()
  private readonly areaLabels = new THREE.Group()
  private readonly pallets = new THREE.Group()
  private readonly ground: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
  private readonly pickable: THREE.Object3D[] = []
  private readonly labels: Label[] = []
  private readonly redraws: (() => void)[] = []
  private readonly trash: { dispose(): void }[] = []
  private readonly listeners = new AbortController()
  private readonly observer: ResizeObserver
  private readonly pins = new Map<string, { el: HTMLButtonElement; at: THREE.Vector3; tone: ScenePin['tone'] }>()
  private readonly stickEl: HTMLDivElement
  private readonly knobEl: HTMLElement
  private readonly solids: [number, number, number, number, number][] = []
  private readonly spotList: Spot[]
  private readonly roofHeight: number
  private readonly maxY: number

  private mode: SiteMode = 'walk'
  private readonly pos = { x: 0, y: EYE, z: 0 }
  private yaw = 0
  private pitch = 0
  private readonly orbit = { az: -0.38, pol: 0.98, r: 60 }
  private keys: Record<string, boolean> = {}
  private lift = 0
  private stickX = 0
  private stickY = 0
  private stickId: number | null = null
  private readonly stickOrigin = { x: 0, y: 0 }
  private readonly pointers = new Map<number, { x: number; y: number; role: 'look' | 'stick'; moved: number }>()
  private pinch = 0
  private placing = false
  private dimensionsOn = true
  private dark = false
  private note = ''
  private noteAt: [number, number, number] | null = null
  private selectedPin: string | null = null
  private frame = 0
  private last = 0
  private pixelRatio: number
  private slow = { time: 0, frames: 0 }
  private lastState = ''
  private disposed = false

  constructor(
    private readonly host: HTMLElement,
    private readonly overlay: HTMLElement,
    private readonly map: HTMLCanvasElement,
    private readonly layout: WarehouseLayout,
  ) {
    this.roofHeight = layout.clearHeight + 0.7
    this.maxY = layout.clearHeight - 0.6
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
    this.renderer = new THREE.WebGLRenderer({ antialias: true })
    this.renderer.setPixelRatio(this.pixelRatio)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    this.renderer.shadowMap.autoUpdate = false
    const canvas = this.renderer.domElement
    canvas.className = 'block h-full w-full touch-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500'
    canvas.tabIndex = 0
    canvas.setAttribute('role', 'application')
    canvas.setAttribute('aria-label', '3D model of the site. Arrow keys walk and turn, Q and E go down and up.')
    host.appendChild(canvas)

    this.camera.rotation.order = 'YXZ'
    this.scene.fog = this.fog
    this.lights()

    this.ground = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(layout.length + 80, layout.width + 80)), this.keep(new THREE.MeshBasicMaterial({ color: 0xdde4ee })))
    this.ground.rotation.x = -Math.PI / 2
    this.ground.position.set(layout.length / 2, -0.04, layout.width / 2)
    this.scene.add(this.ground, this.roof, this.dimensions, this.areaLabels, this.pallets)
    this.areaLabels.visible = false
    this.pallets.visible = false

    this.building()
    this.racking()
    this.writeDimensions()
    this.writeAreas()
    this.spotList = this.makeSpots()
    this.spots = this.spotList.map(({ id, label, group, note }) => ({ id, label, group, note }))

    // The joystick a finger on the left of the model brings up.
    this.stickEl = document.createElement('div')
    this.stickEl.className = 'pointer-events-none absolute -ml-14 -mt-14 hidden h-28 w-28 rounded-full bg-white/70 ring-1 ring-brand-500 dark:bg-slate-900/70'
    this.knobEl = document.createElement('span')
    this.knobEl.className = 'absolute left-1/2 top-1/2 -ml-[22px] -mt-[22px] h-11 w-11 rounded-full bg-brand-600'
    this.stickEl.appendChild(this.knobEl)
    overlay.appendChild(this.stickEl)

    this.listen(canvas)
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(host)
    // The labels were drawn with whatever typeface was at hand: once the app's own is loaded, they are drawn again in it.
    void document.fonts?.ready.then(() => {
      if (this.disposed) return
      for (const draw of this.redraws) draw()
      this.request()
    })
    this.goTo('area-1')
    this.resize()
    this.renderer.shadowMap.needsUpdate = true
  }

  // ---- What the screen tells the scene ---------------------------------------------

  setTheme(dark: boolean): void {
    this.dark = dark
    this.scene.background = new THREE.Color(dark ? 0x0c1524 : 0xeef2f8)
    this.ground.material.color.set(dark ? 0x121d30 : 0xdde4ee)
    this.request()
  }

  setMode(mode: SiteMode): void {
    this.mode = mode
    const walk = mode === 'walk'
    this.roof.visible = walk
    this.areaLabels.visible = !walk
    this.dimensions.visible = this.dimensionsOn && walk
    this.fog.near = walk ? 40 : 3000
    this.fog.far = walk ? 170 : 6000
    if (!walk) {
      this.releaseStick()
      this.setNote('')
    }
    this.request()
  }

  /** Stand at one of the spots, facing what it shows. */
  goTo(id: string): void {
    const spot = this.spotList.find((s) => s.id === id)
    if (!spot) return
    this.standAt(spot.from, spot.to)
    this.setMode('walk')
    this.setNote(spot.note ?? '')
  }

  /** Go and look at a point: from the nearest free place a few steps away. */
  focus(point: SitePoint): void {
    const y = clamp(point.y, EYE, this.maxY)
    let best: [number, number] | null = null
    let bestDistance = Infinity
    for (const reach of [3, 2, 4.5, 1.2]) {
      for (let i = 0; i < 16; i++) {
        const x = point.x + reach * Math.cos((i * Math.PI) / 8)
        const z = point.z + reach * Math.sin((i * Math.PI) / 8)
        if (this.blocked(x, y, z)) continue
        const d = Math.hypot(x - this.pos.x, z - this.pos.z)
        if (d < bestDistance) [best, bestDistance] = [[x, z], d]
      }
      if (best) break
    }
    if (!best) return
    this.standAt([best[0], y, best[1]], [point.x, point.y, point.z])
    this.setMode('walk')
    this.setNote('')
  }

  setDimensions(on: boolean): void {
    this.dimensionsOn = on
    this.dimensions.visible = on && this.mode === 'walk'
    this.request()
  }

  setPallets(on: boolean): void {
    this.pallets.visible = on
    this.renderer.shadowMap.needsUpdate = true
    this.request()
  }

  /** Waiting for a tap on the model to say where a note goes. */
  setPlacing(on: boolean): void {
    this.placing = on
    this.renderer.domElement.style.cursor = on ? 'crosshair' : ''
  }

  /** Going up (1) or down (-1) while a button is held; 0 lets go. */
  setLift(direction: number): void {
    this.lift = direction
    this.request()
  }

  setPins(pins: ScenePin[], selected: string | null): void {
    this.selectedPin = selected
    const seen = new Set<string>()
    for (const pin of pins) {
      seen.add(pin.id)
      let kept = this.pins.get(pin.id)
      if (!kept) {
        const el = document.createElement('button')
        el.type = 'button'
        el.addEventListener('click', () => this.onPin(pin.id))
        this.overlay.appendChild(el)
        kept = { el, at: new THREE.Vector3(), tone: pin.tone }
        this.pins.set(pin.id, kept)
      }
      kept.at.set(pin.x, pin.y, pin.z)
      kept.tone = pin.tone
      const picked = pin.id === selected
      kept.el.className = `${PIN} ${PIN_TONE[pin.tone]} ${picked ? 'z-10 ring-2 ring-brand-500 dark:ring-brand-300' : ''}`
      kept.el.textContent = pin.label
      kept.el.setAttribute('aria-label', pin.title)
      kept.el.dataset.tip = pin.title
      kept.el.setAttribute('aria-pressed', String(picked))
      kept.el.disabled = pin.tone === 'draft'
    }
    for (const [id, pin] of this.pins) {
      if (seen.has(id)) continue
      pin.el.remove()
      this.pins.delete(id)
    }
    this.request()
  }

  dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.frame)
    this.listeners.abort()
    this.observer.disconnect()
    for (const pin of this.pins.values()) pin.el.remove()
    this.pins.clear()
    this.stickEl.remove()
    for (const thing of this.trash) thing.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  // ---- Building the model ----------------------------------------------------------

  private keep<T extends { dispose(): void }>(thing: T): T {
    this.trash.push(thing)
    return thing
  }

  private canvasTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
    const texture = this.keep(new THREE.CanvasTexture(canvas))
    texture.colorSpace = THREE.SRGBColorSpace
    return texture
  }

  private lights(): void {
    const l = this.layout
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa0a8, 1.9))
    const key = new THREE.DirectionalLight(0xffffff, 1.35)
    key.position.set(l.length / 2 + 14, 60, l.width / 2 + 9)
    key.target.position.set(l.length / 2, 0, l.width / 2)
    key.castShadow = true
    const big = this.renderer.capabilities.maxTextureSize >= 4096
    key.shadow.mapSize.set(big ? 4096 : 2048, big ? 2048 : 1024)
    const eye = key.shadow.camera
    eye.up.set(0, 0, -1)
    eye.left = -(l.length / 2 + 6)
    eye.right = l.length / 2 + 6
    eye.top = l.width / 2 + 7
    eye.bottom = -(l.width / 2 + 7)
    eye.near = 20
    eye.far = 90
    key.shadow.bias = -0.0006
    key.shadow.normalBias = 0.02
    const fill = new THREE.DirectionalLight(0xffffff, 0.3)
    fill.position.set(-0.6, 0.5, -0.5)
    this.scene.add(key, key.target, fill)
  }

  private building(): void {
    const l = this.layout
    const s = l.shuttle
    const roofY = this.roofHeight
    const columns = Array.from({ length: Math.floor((l.length - l.grid.first) / l.grid.pitch) + 1 }, (_, i) => clamp(l.grid.first + l.grid.pitch * i, 0.2, l.length - 0.2))

    // The floor: the slab's joints, the aisles' lines, the lanes' numbers as the plan paints them, the buffering area.
    const floorCanvas = document.createElement('canvas')
    const drawFloor = () => {
      const k = 28
      floorCanvas.width = Math.round(l.length * k)
      floorCanvas.height = Math.round(l.width * k)
      const g = floorCanvas.getContext('2d')!
      g.fillStyle = '#b6babd'
      g.fillRect(0, 0, floorCanvas.width, floorCanvas.height)
      const speck = seeded(7)
      for (let i = 0; i < 9000; i++) {
        g.fillStyle = speck() < 0.5 ? 'rgba(0,0,0,.035)' : 'rgba(255,255,255,.05)'
        g.fillRect(speck() * floorCanvas.width, speck() * floorCanvas.height, 2 + speck() * 3, 2 + speck() * 3)
      }
      g.strokeStyle = 'rgba(0,0,0,.14)'
      g.lineWidth = 1
      g.beginPath()
      for (const x of columns.slice(1, -1)) {
        g.moveTo(x * k, 0)
        g.lineTo(x * k, floorCanvas.height)
      }
      for (let i = 1; i < 4; i++) {
        g.moveTo(0, (l.width / 4) * i * k)
        g.lineTo(floorCanvas.width, (l.width / 4) * i * k)
      }
      g.stroke()
      const yellow = '#e3b505'
      g.strokeStyle = yellow
      g.lineWidth = 0.1 * k
      g.beginPath()
      for (const [from, to] of selectiveRows(l.selective)) {
        for (const z of [from - 0.2, to + 0.2]) {
          if (z < 1 || z > l.width - 1) continue
          g.moveTo((l.selective.x0 - 0.4) * k, z * k)
          g.lineTo((selectiveEnd(l.selective) + 0.4) * k, z * k)
        }
      }
      g.stroke()
      g.strokeRect((s.x0 - 0.3) * k, (s.z0 - 0.3) * k, (s.length + 0.6) * k, (shuttleSouth(s) - s.z0 + 0.6) * k)
      g.fillStyle = yellow
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.font = `bold ${0.62 * k}px "Archivo Variable", system-ui, sans-serif`
      for (let i = 0; i < s.lanes; i++) {
        const z = s.z0 + s.lanePitch * i + s.uprightWidth / 2 + s.lanePitch / 2
        for (const [x, turn] of [[shuttleEnd(s) + 0.85, -Math.PI / 2], [s.x0 - 0.85, Math.PI / 2]]) {
          g.save()
          g.translate(x * k, z * k)
          g.rotate(turn)
          g.fillText(laneNumber(s, i), 0, 0)
          g.restore()
        }
      }
      const [bx0, bx1, bz0, bz1] = l.buffer.box
      g.strokeStyle = '#c2189a'
      g.fillStyle = '#c2189a'
      g.lineWidth = 0.08 * k
      g.setLineDash([0.4 * k, 0.25 * k])
      g.strokeRect(bx0 * k, bz0 * k, (bx1 - bx0) * k, (bz1 - bz0 - 0.05) * k)
      g.setLineDash([])
      g.lineWidth = 0.03 * k
      g.beginPath()
      for (let i = 1; i < l.buffer.along; i++) {
        const x = bx0 + ((bx1 - bx0) / l.buffer.along) * i
        g.moveTo(x * k, bz0 * k)
        g.lineTo(x * k, bz1 * k)
      }
      for (let i = 1; i < l.buffer.across; i++) {
        const z = bz0 + ((bz1 - bz0) / l.buffer.across) * i
        g.moveTo(bx0 * k, z * k)
        g.lineTo(bx1 * k, z * k)
      }
      g.stroke()
      g.font = `bold ${0.55 * k}px "Archivo Variable", system-ui, sans-serif`
      // Read from the aisle, looking at the area.
      g.save()
      g.translate(((bx0 + bx1) / 2) * k, (bz0 - 0.5) * k)
      g.rotate(Math.PI)
      g.fillText(l.buffer.name.toUpperCase(), 0, 0)
      g.restore()
    }
    drawFloor()
    const floorTexture = this.canvasTexture(floorCanvas)
    floorTexture.anisotropy = this.renderer.capabilities.getMaxAnisotropy()
    this.redraws.push(() => {
      drawFloor()
      floorTexture.needsUpdate = true
    })
    const floor = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(l.length, l.width)), this.keep(new THREE.MeshLambertMaterial({ map: floorTexture })))
    floor.rotation.x = -Math.PI / 2
    floor.position.set(l.length / 2, 0, l.width / 2)
    floor.receiveShadow = true
    this.scene.add(floor)
    this.pickable.push(floor)

    // The walls face inward only: from above, the eye looks straight through the near ones.
    const wallTexture = (length: number) => {
      const c = document.createElement('canvas')
      c.width = 64
      c.height = 512
      const g = c.getContext('2d')!
      const band = Math.round((512 * 2.4) / roofY)
      g.fillStyle = '#dde1e4'
      g.fillRect(0, 0, 64, 512)
      g.fillStyle = '#c6ccd1'
      g.fillRect(0, 0, 2, 512)
      g.fillStyle = '#d2d7db'
      g.fillRect(31, 0, 1, 512)
      g.fillStyle = '#a9b0b7'
      g.fillRect(0, 512 - band, 64, band)
      g.fillStyle = '#8d959d'
      g.fillRect(0, 512 - band, 64, 3)
      const texture = this.canvasTexture(c)
      texture.wrapS = THREE.RepeatWrapping
      texture.repeat.set(length / 1.1, 1)
      return texture
    }
    const walls = {
      north: { length: l.length, at: (a: number, y: number, off: number): [number, number, number] => [a, y, off], turn: 0 },
      south: { length: l.length, at: (a: number, y: number, off: number): [number, number, number] => [a, y, l.width - off], turn: Math.PI },
      west: { length: l.width, at: (a: number, y: number, off: number): [number, number, number] => [off, y, a], turn: Math.PI / 2 },
      east: { length: l.width, at: (a: number, y: number, off: number): [number, number, number] => [l.length - off, y, a], turn: -Math.PI / 2 },
    }
    const panel = (wall: keyof typeof walls, along: number, y: number, w: number, h: number, material: THREE.Material, off = 0) => {
      const mesh = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(w, h)), material)
      mesh.position.set(...walls[wall].at(along, y, off))
      mesh.rotation.y = walls[wall].turn
      this.scene.add(mesh)
      return mesh
    }
    for (const wall of Object.keys(walls) as (keyof typeof walls)[]) {
      this.pickable.push(panel(wall, walls[wall].length / 2, roofY / 2, walls[wall].length, roofY, this.keep(new THREE.MeshLambertMaterial({ map: wallTexture(walls[wall].length) }))))
    }
    const glass = this.keep(new THREE.MeshBasicMaterial({ color: 0xd8ebff }))
    const doorCanvas = document.createElement('canvas')
    doorCanvas.width = 8
    doorCanvas.height = 32
    const dg = doorCanvas.getContext('2d')!
    dg.fillStyle = '#687481'
    dg.fillRect(0, 0, 8, 32)
    dg.fillStyle = '#525d69'
    dg.fillRect(0, 0, 8, 3)
    const doorTexture = this.canvasTexture(doorCanvas)
    doorTexture.wrapT = THREE.RepeatWrapping
    doorTexture.repeat.set(1, 14)
    const dock = this.keep(new THREE.MeshLambertMaterial({ map: doorTexture }))
    const exit = this.keep(new THREE.MeshLambertMaterial({ color: 0x1f8a4c }))
    const sign = this.keep(new THREE.MeshBasicMaterial({ color: 0x35e07e }))
    for (const door of l.doors) {
      panel(door.wall, door.at, door.height / 2, door.width, door.height, door.kind === 'dock' ? dock : exit, 0.03)
      if (door.kind === 'exit') panel(door.wall, door.at, door.height + 0.3, 0.7, 0.26, sign, 0.04)
    }
    const windowY = l.windows.sill + l.windows.height / 2
    for (let i = 0; i < columns.length - 1; i++) {
      const x = l.grid.first + l.grid.pitch * (i + 0.5)
      if (x < l.windows.width / 2 || x > l.length - l.windows.width / 2) continue
      for (const wall of ['north', 'south'] as const) panel(wall, x, windowY, l.windows.width, l.windows.height, glass, 0.03)
    }
    for (const wall of ['west', 'east'] as const) panel(wall, l.width / 2, windowY, l.windows.width, l.windows.height, glass, 0.03)

    const box = this.keep(new THREE.BoxGeometry(1, 1, 1))
    const steel = new Batch(this.keep(new THREE.MeshLambertMaterial({ color: 0x7c8794 })), box)
    for (const x of columns) {
      steel.add(x, roofY / 2, 0.2, 0.3, roofY, 0.3)
      steel.add(x, roofY / 2, l.width - 0.2, 0.3, roofY, 0.3)
    }
    steel.build(this.scene, false)

    // The roof, its rafters and the lamps: left out from above.
    const roof = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(l.length, l.width)), this.keep(new THREE.MeshBasicMaterial({ color: 0xd3d8dc })))
    roof.rotation.x = Math.PI / 2
    roof.position.set(l.length / 2, roofY, l.width / 2)
    this.roof.add(roof)
    const rafters = new Batch(this.keep(new THREE.MeshLambertMaterial({ color: 0x6f7a87 })), box)
    const lamps = new Batch(this.keep(new THREE.MeshBasicMaterial({ color: 0xffffff })), box)
    for (const x of columns) rafters.add(x, roofY - 0.45, l.width / 2, 0.25, 0.5, l.width)
    for (let i = 1; i < 12; i++) rafters.add(l.length / 2, roofY - 0.14, (l.width / 12) * i, l.length, 0.14, 0.08)
    for (const z of selectiveAisles(l.selective)) for (let x = 2.6; x < l.length - 1; x += 5.5) lamps.add(x, roofY - 0.8, z, 1.2, 0.07, 0.35)
    rafters.build(this.roof, false)
    lamps.build(this.roof, false)
  }

  private racking(): void {
    const l = this.layout
    const a = l.selective
    const s = l.shuttle
    const box = this.keep(new THREE.BoxGeometry(1, 1, 1))

    // The uprights' slots, painted: 50 mm apart up the face.
    const slots = document.createElement('canvas')
    slots.width = 64
    slots.height = 32
    const sg = slots.getContext('2d')!
    sg.fillStyle = '#1f4fb8'
    sg.fillRect(0, 0, 64, 32)
    sg.fillStyle = '#0a1738'
    sg.fillRect(15, 7, 8, 18)
    sg.fillRect(41, 7, 8, 18)
    sg.fillStyle = 'rgba(255,255,255,.12)'
    sg.fillRect(0, 0, 3, 32)
    sg.fillRect(61, 0, 3, 32)
    const slotTexture = this.canvasTexture(slots)
    slotTexture.wrapT = THREE.RepeatWrapping
    slotTexture.anisotropy = this.renderer.capabilities.getMaxAnisotropy()

    const upright = this.keep(new THREE.MeshPhongMaterial({ map: slotTexture, shininess: 30, specular: 0x1c2740 }))
    const blueMaterial = this.keep(new THREE.MeshPhongMaterial({ color: 0x1f4fb8, shininess: 30, specular: 0x1c2740 }))
    const orangeMaterial = this.keep(new THREE.MeshPhongMaterial({ color: 0xf07c12, shininess: 35, specular: 0x33230f }))
    const zincMaterial = this.keep(new THREE.MeshPhongMaterial({ color: 0xaab2bb, shininess: 60, specular: 0x555555 }))
    const blue = new Batch(blueMaterial, box)
    const orange = new Batch(orangeMaterial, box)
    const zinc = new Batch(zincMaterial, box)
    const random = seeded(159)
    const tone = (r: number) => (r < 0.55 ? Math.floor((r / 0.55) * 4) : r < 0.8 ? 4 : r < 0.93 ? 5 : 6)
    const pallets: { x: number; y: number; z: number; ry: number; h: number; c: number }[] = []

    // ---- Selective racking ----
    const uw = a.uprightWidth
    const ud = a.uprightDepth
    const frames = selectiveFrames(a)
    const rows = selectiveRows(a)
    const lower = new Batch(upright, this.keep(uprightGeometry(uw, ud, a.splice)))
    const upper = new Batch(upright, this.keep(uprightGeometry(uw, ud, a.frameHeight - a.splice)))
    const tied = new Batch(upright, this.keep(uprightGeometry(uw, ud, a.tieHeight - a.splice)))
    const span = a.frameDepth - 2 * ud
    const top = a.frameHeight - 0.6
    const diagonals = Math.round((top - 0.15) / 0.6)
    const step = (top - 0.15) / diagonals
    const diagonal = Math.hypot(span, step)
    const lean = Math.asin(step / diagonal)
    const kneeRise = a.tieHeight - 0.2 - a.frameHeight
    const kneeRun = a.frameDepth - ud
    const knee = Math.hypot(kneeRun, kneeRise)
    const kneeLean = Math.asin(kneeRise / knee)
    const tieFrames = new Set(a.tieFrames)
    a.runs.forEach((z0, r) => {
      const row = rows.findIndex(([from, to]) => z0 >= from - 0.001 && z0 + a.frameDepth <= to + 0.001)
      // The line's aisle is to its south when it is the row's south line and a row stands beyond it.
      const aisleSouth = Math.abs(z0 + a.frameDepth - rows[row][1]) < 0.001 && row < rows.length - 1
      const north = z0 + ud / 2
      const south = z0 + a.frameDepth - ud / 2
      frames.forEach((x, i) => {
        for (const [z, turn, onAisle] of [[north, Math.PI, !aisleSouth], [south, 0, aisleSouth]] as const) {
          lower.at(x, 0, z, turn)
          ;(tieFrames.has(i) && onAisle ? tied : upper).at(x, a.splice, z, turn)
          zinc.add(x, a.splice, z, uw + 0.014, 0.32, ud + 0.014)
          blue.add(x, 0.006, z, 0.19, 0.012, 0.14)
          zinc.add(x - 0.074, 0.024, z, 0.024, 0.026, 0.024)
          zinc.add(x + 0.074, 0.024, z, 0.024, 0.026, 0.024)
        }
        for (const y of [0.15, top, top + 0.3]) blue.add(x, y, z0 + a.frameDepth / 2, 0.025, 0.04, span)
        for (let k = 0; k < diagonals; k++) blue.add(x, 0.15 + step * (k + 0.5), z0 + a.frameDepth / 2, 0.025, 0.035, diagonal, k % 2 ? lean : -lean)
        if (tieFrames.has(i)) blue.add(x, a.frameHeight + kneeRise / 2, z0 + a.frameDepth / 2, 0.04, 0.04, knee, aisleSouth ? -kneeLean : kneeLean)
        // Back to back: the spacer the section shows near the top.
        const flue = rows[row][1] - rows[row][0] - 2 * a.frameDepth
        if (flue > 0.01 && Math.abs(z0 - rows[row][0]) > 0.001) blue.add(x, a.frameHeight - 0.25, z0 - flue / 2, 0.04, 0.04, flue + ud)
      })
      a.bays.forEach((_, b) => {
        const x0 = frames[b] + uw / 2
        const x1 = frames[b + 1] - uw / 2
        const length = x1 - x0
        for (const [z, out] of [[north, -1], [south, 1]] as const) {
          const zb = z + out * (ud / 2 - 0.025)
          const zf = z + out * (ud / 2 + 0.004)
          for (const level of a.beamLevels) {
            orange.add((x0 + x1) / 2, level - 0.06, zb, length, 0.12, 0.05)
            orange.add(x0 - 0.026, level - 0.075, zf, 0.052, 0.21, 0.008)
            orange.add(x1 + 0.026, level - 0.075, zf, 0.052, 0.21, 0.008)
          }
        }
        for (const f of length > 2 ? [0.25, 0.75] : [0.5]) {
          for (const y of [0, ...a.beamLevels]) pallets.push({ x: x0 + length * f, y, z: z0 + a.frameDepth / 2, ry: 0, h: 0.84 + 0.2 * random(), c: tone(random()) })
        }
      })
    })
    for (let i = 0; i < rows.length - 1; i++) {
      const from = rows[i][1] - ud / 2
      const to = rows[i + 1][0] + ud / 2
      for (const f of a.tieFrames) blue.add(frames[f], a.tieHeight - 0.05, (from + to) / 2, 0.08, 0.1, to - from + ud)
    }

    // ---- Shuttle racking ----
    const sw = s.uprightWidth
    const sd = s.uprightDepth
    const shuttleLower = new Batch(upright, this.keep(uprightGeometry(sw, sd, s.splice)))
    const shuttleUpper = new Batch(upright, this.keep(uprightGeometry(sw, sd, s.uprightHeight - s.splice)))
    const rails = new Batch(orangeMaterial, this.keep(boxes([
      { s: [1, 0.01, 0.14], p: [0, -0.005, 0.07] },
      { s: [1, 0.15, 0.01], p: [0, -0.08, 0.135] },
      { s: [1, 0.01, 0.08], p: [0, -0.15, 0.17] },
    ])))
    const shuttleSpan = s.frameDepth - 2 * sd
    const shuttleTop = s.uprightHeight - 0.35
    const shuttleDiagonals = Math.round((shuttleTop - 0.15) / 0.6)
    const shuttleStep = (shuttleTop - 0.15) / shuttleDiagonals
    const shuttleDiagonal = Math.hypot(shuttleSpan, shuttleStep)
    const shuttleLean = Math.atan2(shuttleStep, shuttleSpan)
    for (let k = 0; k <= s.lanes; k++) {
      const z = s.z0 + s.lanePitch * k + sw / 2
      for (const start of s.frameStarts) {
        const xa = s.structureX0 + start + sd / 2
        const xb = s.structureX0 + start + s.frameDepth - sd / 2
        const xc = s.structureX0 + start + s.frameDepth / 2
        for (const [x, turn] of [[xa, -Math.PI / 2], [xb, Math.PI / 2]] as const) {
          shuttleLower.at(x, 0, z, turn)
          shuttleUpper.at(x, s.splice, z, turn)
          zinc.add(x, s.splice, z, sd + 0.014, 0.32, sw + 0.014)
          blue.add(x, 0.006, z, 0.13, 0.012, 0.2)
          zinc.add(x, 0.024, z - 0.078, 0.024, 0.026, 0.024)
          zinc.add(x, 0.024, z + 0.078, 0.024, 0.026, 0.024)
          for (const level of s.railLevels) {
            if (k > 0) orange.add(x, level - 0.096, z - sw / 2 - 0.065, 0.06, 0.168, 0.13)
            if (k < s.lanes) orange.add(x, level - 0.096, z + sw / 2 + 0.065, 0.06, 0.168, 0.13)
          }
        }
        for (const y of [0.15, shuttleTop, shuttleTop + 0.25]) blue.add(xc, y, z, shuttleSpan, 0.04, 0.025)
        for (let d = 0; d < shuttleDiagonals; d++) blue.add(xc, 0.15 + shuttleStep * (d + 0.5), z, shuttleDiagonal, 0.035, 0.025, 0, 0, d % 2 ? -shuttleLean : shuttleLean)
      }
    }
    const rail = (y: number, face: number, turn: number, joints: readonly number[]) => {
      const cuts = [s.x0, ...joints.map((j) => s.structureX0 + j), shuttleEnd(s)]
      for (let i = 0; i < cuts.length - 1; i++) {
        rails.add((cuts[i] + cuts[i + 1]) / 2, y, face, cuts[i + 1] - cuts[i] - 0.006, 1, 1, 0, turn, 0)
        if (i > 0) zinc.add(cuts[i], y - 0.08, face + (turn ? -0.145 : 0.145), 0.2, 0.09, 0.008)
      }
    }
    const pitch = s.length / s.deep
    for (let lane = 0; lane < s.lanes; lane++) {
      const north = s.z0 + s.lanePitch * lane + sw
      const south = s.z0 + s.lanePitch * (lane + 1)
      for (const level of s.railLevels) {
        rail(level, north, 0, s.railJointsNorth)
        rail(level, south, Math.PI, s.railJointsSouth)
        // One product to a lane's level, as a shuttle lane is filled.
        const c = tone(random())
        const h = 0.86 + 0.18 * random()
        for (let i = 0; i < s.deep; i++) pallets.push({ x: s.x0 + (i + 0.5) * pitch, y: level, z: (north + south) / 2, ry: Math.PI / 2, h, c })
      }
    }
    const [bx0, bx1, bz0, bz1] = l.buffer.box
    for (let i = 0; i < l.buffer.along; i++) {
      for (let j = 0; j < l.buffer.across; j++) {
        pallets.push({ x: bx0 + ((bx1 - bx0) / l.buffer.along) * (i + 0.5), y: 0, z: bz0 + ((bz1 - bz0) / l.buffer.across) * (j + 0.5), ry: 0, h: 1, c: tone(random()) })
      }
    }

    for (const batch of [lower, upper, tied, shuttleLower, shuttleUpper, blue, orange, zinc, rails]) {
      const mesh = batch.build(this.scene)
      if (mesh) this.pickable.push(mesh)
    }

    // The pallets, left out until asked for: the structure is what the site is checked against.
    const side = l.pallet.side
    const wood = new THREE.InstancedMesh(
      this.keep(boxes([
        { s: [side, 0.022, side], p: [0, 0.133, 0] },
        ...[-0.52, 0, 0.52].flatMap((x): { s: [number, number, number]; p: [number, number, number] }[] => [
          { s: [0.1, 0.1, side], p: [x, 0.072, 0] },
          { s: [0.1, 0.022, side], p: [x, 0.011, 0] },
        ]),
      ])),
      this.keep(new THREE.MeshLambertMaterial({ color: 0xb08a58 })),
      pallets.length,
    )
    const load = new THREE.InstancedMesh(box, this.keep(new THREE.MeshLambertMaterial({ color: 0xffffff })), pallets.length)
    const tones = ['#b98a5a', '#c49a6c', '#a97c4f', '#d2b48c', '#e4e6e8', '#5d7ea3', '#b5523f'].map((c) => new THREE.Color(c))
    pallets.forEach((p, i) => {
      E.set(0, p.ry, 0)
      Q.setFromEuler(E)
      wood.setMatrixAt(i, M.compose(P.set(p.x, p.y, p.z), Q, S.set(1, 1, 1)))
      load.setMatrixAt(i, M.compose(P.set(p.x, p.y + 0.144 + p.h / 2, p.z), Q, S.set(side - 0.06, p.h, side - 0.06)))
      load.setColorAt(i, tones[p.c])
    })
    for (const mesh of [wood, load]) {
      mesh.frustumCulled = false
      mesh.castShadow = true
      mesh.receiveShadow = true
      this.pallets.add(mesh)
    }

    // What a person cannot walk through: [x0, x1, z0, z1, height].
    for (const [from, to] of rows) this.solids.push([a.x0, selectiveEnd(a), from, to, a.tieHeight + 0.15])
    this.solids.push([s.x0, shuttleEnd(s), s.z0, shuttleSouth(s), s.uprightHeight + 0.1])
  }

  // ---- The drawing's dimensions, written on the model ---------------------------------

  private textSprite(text: string, at: [number, number, number], warn: boolean, parent: THREE.Group): THREE.Sprite {
    const canvas = document.createElement('canvas')
    const texture = this.canvasTexture(canvas)
    texture.generateMipmaps = false
    texture.minFilter = THREE.LinearFilter
    const sprite = new THREE.Sprite(this.keep(new THREE.SpriteMaterial({ map: texture, transparent: true, fog: false })))
    const label: Label = { sprite, ratio: 1 }
    const draw = () => {
      const font = '600 40px "Archivo Variable", system-ui, sans-serif'
      let g = canvas.getContext('2d')!
      g.font = font
      const w = Math.ceil(g.measureText(text).width) + 30
      canvas.width = w
      canvas.height = 64
      g = canvas.getContext('2d')!
      g.fillStyle = warn ? '#ffe27a' : '#ffffff'
      g.fillRect(0, 0, w, 64)
      g.strokeStyle = warn ? '#7a5200' : '#d81e2c'
      g.lineWidth = 4
      g.strokeRect(2, 2, w - 4, 60)
      g.font = font
      g.fillStyle = '#10151d'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText(text, w / 2, 34)
      texture.needsUpdate = true
      label.ratio = w / 64
    }
    draw()
    this.redraws.push(draw)
    sprite.position.set(...at)
    parent.add(sprite)
    this.labels.push(label)
    return sprite
  }

  private writeDimensions(): void {
    const l = this.layout
    const a = l.selective
    const s = l.shuttle
    const lines: number[] = []
    type V = [number, number, number]
    const seg = (p: V, q: V) => lines.push(...p, ...q)
    const label = (text: string, at: V, warn = false) => this.textSprite(text, at, warn, this.dimensions)
    const dim = (p: V, q: V, text: string, o: { dy?: number; warn?: boolean } = {}) => {
      const vertical = Math.abs(q[1] - p[1]) > 1e-6
      const tick = 0.11
      seg(p, q)
      for (const e of [p, q]) {
        if (vertical) {
          seg([e[0] - tick, e[1], e[2]], [e[0] + tick, e[1], e[2]])
          seg([e[0], e[1], e[2] - tick], [e[0], e[1], e[2] + tick])
        } else seg([e[0], e[1] - tick, e[2]], [e[0], e[1] + tick, e[2]])
      }
      label(text, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2 + (o.dy ?? (vertical ? 0 : 0.24)), (p[2] + q[2]) / 2], o.warn)
    }
    const level = (p: V, text: string, dx: number, dz: number) => {
      seg(p, [p[0] + dx * 0.4, p[1], p[2] + dz * 0.4])
      label(text, [p[0] + dx, p[1], p[2] + dz])
    }
    const conflict = (where: 'aisle' | 'shuttle-length') => l.conflicts.find((c) => c.where === where)

    // Selective racking, at its west face: the rows and the aisles between them.
    const rows = selectiveRows(a)
    const aisles = selectiveAisles(a)
    const frames = selectiveFrames(a)
    const west = a.x0 - 0.4
    const aisleConflict = conflict('aisle')
    const marked = Math.min(1, aisles.length - 1)
    rows.forEach(([from, to], i) => {
      dim([west, 2.2, from], [west, 2.2, to], mm(to - from))
      if (i === rows.length - 1) return
      const says = i === marked && aisleConflict ? ` · the section says ${aisleConflict.other}` : ''
      dim([west, 2.2, to], [west, 2.2, rows[i + 1][0]], `Aisle ${mm(rows[i + 1][0] - to)}${says}`, { warn: !!says })
    })
    dim([0, 1, aisles[marked] - 1.25], [a.x0, 1, aisles[marked] - 1.25], mm(a.x0))
    // The levels, on the first frame north of that aisle.
    const column: V = [a.x0 - 0.06, 0, rows[marked][1] + 0.22]
    seg(column, [column[0], a.tieHeight, column[2]])
    for (const beam of a.beamLevels) level([column[0], beam, column[2]], `Beam ${mm(beam)}`, -0.85, 0)
    level([column[0], a.splice, column[2]], `Splice ${mm(a.splice)}`, -0.95, 0.8)
    level([column[0], a.frameHeight, column[2]], `Top of upright ${mm(a.frameHeight)}`, -1.2, 0)
    level([column[0], a.tieHeight, column[2]], `Aisle tie ${mm(a.tieHeight)}`, -1.2, 0)
    // The bays, along the south side of that aisle.
    const south = rows[marked + 1][0] - 0.14
    const last = a.bays.length - 1
    dim([frames[0] + a.uprightWidth / 2, 1.05, south], [frames[1] - a.uprightWidth / 2, 1.05, south], mm(a.bays[0]), { dy: -0.24 })
    if (a.bays[last] !== a.bays[0]) dim([frames[last] + a.uprightWidth / 2, 1.05, south], [frames[last + 1] - a.uprightWidth / 2, 1.05, south], mm(a.bays[last]), { dy: -0.24 })
    dim([a.x0, 0.45, south], [selectiveEnd(a), 0.45, south], mm(selectiveEnd(a) - a.x0))
    dim([selectiveEnd(a), 1, aisles[aisles.length - 1]], [s.x0, 1, aisles[aisles.length - 1]], mm(s.x0 - selectiveEnd(a)))

    // Shuttle racking, at its east face: the rail levels, a lane, the gaps around it.
    const east = shuttleEnd(s)
    const edge = shuttleSouth(s)
    seg([east + 0.06, 0, edge + 0.25], [east + 0.06, s.uprightHeight, edge + 0.25])
    for (const rail of s.railLevels) level([east + 0.06, rail, edge + 0.25], `Rail ${mm(rail)}`, 0.85, 0.15)
    level([east + 0.06, s.splice, edge + 0.25], `Splice ${mm(s.splice)}`, 0.95, 0.75)
    level([east + 0.06, s.uprightHeight, edge + 0.25], `Top of upright ${mm(s.uprightHeight)}`, 1.2, 0.15)
    const lane = s.z0 + s.lanePitch * (s.lanes - 1)
    dim([east + 0.4, 2.45, lane + s.uprightWidth], [east + 0.4, 2.45, lane + s.lanePitch], mm(s.lanePitch - s.uprightWidth))
    dim([east + 0.4, 2.45, 0], [east + 0.4, 2.45, s.z0], mm(s.z0))
    dim([l.buffer.box[0] - 0.5, 0.7, edge], [l.buffer.box[0] - 0.5, 0.7, l.buffer.box[2]], mm(l.buffer.box[2] - edge))
    dim([east, 1, edge + 0.9], [l.length, 1, edge + 0.9], mm(l.length - east))
    // And along its south face: the lanes' length, the frames of the rail detail.
    const face = edge + 0.3
    dim([s.x0, 0.45, face], [east, 0.45, face], mm(s.length))
    const lengthConflict = conflict('shuttle-length')
    if (lengthConflict) label(`The rail detail says ${lengthConflict.other}`, [(s.x0 + east) / 2, 1.05, face], true)
    for (let i = 0; i < 2 && i < s.frameStarts.length - 1; i++) {
      const start = s.structureX0 + s.frameStarts[i]
      const next = s.structureX0 + s.frameStarts[i + 1]
      dim([start, 1.5, face], [start + s.frameDepth, 1.5, face], mm(s.frameDepth))
      dim([start + s.frameDepth, 1.5, face], [next, 1.5, face], mm(next - start - s.frameDepth))
    }

    const geometry = this.keep(new THREE.BufferGeometry())
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3))
    const drawn = new THREE.LineSegments(geometry, this.keep(new THREE.LineBasicMaterial({ color: 0xd81e2c, fog: false })))
    drawn.frustumCulled = false
    this.dimensions.add(drawn)
  }

  /** The areas' names, seen from above. */
  private writeAreas(): void {
    const l = this.layout
    const a = l.selective
    const s = l.shuttle
    const plate = (title: string, line: string, x: number, y: number, z: number, width: number) => {
      const canvas = document.createElement('canvas')
      canvas.width = 1024
      canvas.height = 256
      const texture = this.canvasTexture(canvas)
      const draw = () => {
        const g = canvas.getContext('2d')!
        g.clearRect(0, 0, 1024, 256)
        g.fillStyle = 'rgba(12,24,48,.93)'
        g.fillRect(0, 0, 1024, 256)
        g.strokeStyle = '#ff9a4a'
        g.lineWidth = 8
        g.strokeRect(4, 4, 1016, 248)
        g.textAlign = 'center'
        g.fillStyle = '#ffffff'
        g.font = '700 84px "Archivo Variable", system-ui, sans-serif'
        g.fillText(title, 512, 112)
        g.fillStyle = '#cfe0ff'
        g.font = '500 52px "Archivo Variable", system-ui, sans-serif'
        g.fillText(line, 512, 200)
        texture.needsUpdate = true
      }
      draw()
      this.redraws.push(draw)
      const sprite = new THREE.Sprite(this.keep(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true, fog: false })))
      sprite.position.set(x, y, z)
      sprite.scale.set(width, width / 4, 1)
      sprite.renderOrder = 10
      this.areaLabels.add(sprite)
    }
    const count = (n: number) => n.toLocaleString('en-US')
    plate(`${a.name} · Selective racking`, `${count(a.pallets)} pallets · ${a.beamLevels.length + 1} levels`, (a.x0 + selectiveEnd(a)) / 2, a.tieHeight + 5, l.width / 2, 22)
    plate(`${s.name} · Shuttle racking`, `${count(s.pallets)} pallets · ${s.lanes} lanes · ${s.railLevels.length} levels`, s.x0 + s.length / 2, s.uprightHeight + 5, (s.z0 + shuttleSouth(s)) / 2, 22)
    plate(l.buffer.name, `${l.buffer.along * l.buffer.across} floor positions`, (l.buffer.box[0] + l.buffer.box[1]) / 2, 5, (l.buffer.box[2] + l.buffer.box[3]) / 2, 12)
  }

  private makeSpots(): Spot[] {
    const l = this.layout
    const a = l.selective
    const s = l.shuttle
    const rows = selectiveRows(a)
    const aisles = selectiveAisles(a)
    const marked = Math.min(1, aisles.length - 1)
    const aisle = aisles[marked]
    // The frame the details are seen on: the first one south of that aisle.
    const z = rows[marked + 1][0]
    const east = shuttleEnd(s)
    const lane = s.z0 + s.lanePitch * Math.min(9, s.lanes - 1) + s.uprightWidth / 2 + s.lanePitch / 2
    const bufferX = (l.buffer.box[0] + l.buffer.box[1]) / 2
    const beams = a.beamLevels
    const rails = s.railLevels
    return [
      { id: 'area-1', group: 'Places', label: `${a.name} · aisle ${marked + 1}`, from: [a.x0 - 2, EYE, aisle], to: [a.x0 + 10, 3.2, aisle] },
      { id: 'area-2', group: 'Places', label: `${s.name} · the lanes’ faces`, from: [east + Math.min(4.9, l.length - east - 0.6), EYE, (s.z0 + shuttleSouth(s)) / 2], to: [east, 2.6, (s.z0 + shuttleSouth(s)) / 2] },
      { id: 'buffer', group: 'Places', label: l.buffer.name, from: [bufferX, EYE, l.buffer.box[2] - 1.1], to: [bufferX, 0, l.buffer.box[2] + 1.2] },
      {
        id: 'base', group: 'Assembly details', label: 'Upright base plate', from: [a.x0 - 0.75, 0.5, z - 0.75], to: [a.x0 + 0.05, 0.06, z + 0.04],
        note: 'Base plate: where it stands is the drawing’s. The plate’s size and the number of anchors are typical — take them from the supplier.',
      },
      {
        id: 'beam', group: 'Assembly details', label: 'Beam on the upright', from: [a.x0 - 0.6, beams[0] + 0.24, z - 0.8], to: [a.x0 + 0.2, beams[0] - 0.05, z + 0.03],
        note: `Beams: the first beam’s top is at ${mm(beams[0])}, then every ${mm(beams[1] - beams[0])} up to ${mm(beams[beams.length - 1])} (the drawing). The beam’s end connector is typical.`,
      },
      {
        id: 'splice', group: 'Assembly details', label: 'Upright splice', from: [a.x0 - 1.1, a.splice + 0.25, z - 1], to: [a.x0 + 0.05, a.splice, z + 0.03],
        note: `Upright splice at ${mm(a.splice)} from the floor (the drawing). The splice sleeve is typical.`,
      },
      {
        id: 'tie', group: 'Assembly details', label: 'Aisle tie', from: [a.x0 - 2.3, a.tieHeight - 0.95, aisle + 0.7], to: [a.x0 + 0.05, a.tieHeight - 0.3, aisle - 0.9],
        note: `Aisle tie at ${mm(a.tieHeight)}, every second bay (the drawing). The upright on the aisle side runs up to it.`,
      },
      {
        id: 'rail', group: 'Assembly details', label: 'Shuttle rail and bracket', from: [east + 0.8, rails[1] + 0.3, lane], to: [east - 1, rails[1] - 0.08, lane - 0.45],
        note: `Shuttle rail: the first level is at ${mm(rails[0])}, then every ${mm(rails[1] - rails[0])} (the drawing). The rail’s section and its bracket are typical.`,
      },
    ]
  }

  // ---- Moving about ----------------------------------------------------------------

  private blocked(x: number, y: number, z: number): boolean {
    const l = this.layout
    const edge = RADIUS + 0.05
    if (x < edge || x > l.length - edge || z < edge || z > l.width - edge) return true
    const feet = y - EYE
    return this.solids.some((b) => feet < b[4] && x > b[0] - RADIUS && x < b[1] + RADIUS && z > b[2] - RADIUS && z < b[3] + RADIUS)
  }

  private standAt(from: [number, number, number], to: [number, number, number]): void {
    const dx = to[0] - from[0]
    const dy = to[1] - from[1]
    const dz = to[2] - from[2]
    this.pos.x = from[0]
    this.pos.y = from[1]
    this.pos.z = from[2]
    this.yaw = Math.atan2(-dx, -dz)
    this.pitch = Math.atan2(dy, Math.hypot(dx, dz))
  }

  private setNote(note: string): void {
    this.note = note
    this.noteAt = note ? [this.pos.x, this.pos.y, this.pos.z] : null
  }

  private move(dx: number, dz: number): void {
    if (!this.blocked(this.pos.x + dx, this.pos.y, this.pos.z)) this.pos.x += dx
    if (!this.blocked(this.pos.x, this.pos.y, this.pos.z + dz)) this.pos.z += dz
  }

  private releaseStick(): void {
    this.stickId = null
    this.stickX = 0
    this.stickY = 0
    this.stickEl.classList.add('hidden')
  }

  private listen(canvas: HTMLCanvasElement): void {
    const signal = this.listeners.signal
    canvas.addEventListener('pointerdown', (e) => {
      canvas.focus({ preventScroll: true })
      try {
        canvas.setPointerCapture(e.pointerId)
      } catch {
        // A pointer that is already gone: nothing to hold.
      }
      const box = canvas.getBoundingClientRect()
      let role: 'look' | 'stick' = 'look'
      if (this.mode === 'walk' && !this.placing && e.pointerType === 'touch' && this.stickId === null && e.clientX - box.left < box.width * 0.45) {
        role = 'stick'
        this.stickId = e.pointerId
        this.stickOrigin.x = e.clientX
        this.stickOrigin.y = e.clientY
        this.stickEl.style.left = `${e.clientX - box.left}px`
        this.stickEl.style.top = `${e.clientY - box.top}px`
        this.knobEl.style.transform = ''
        this.stickEl.classList.remove('hidden')
      }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, role, moved: 0 })
      this.pinch = 0
    }, { signal })
    canvas.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId)
      if (!p) return
      const dx = e.clientX - p.x
      const dy = e.clientY - p.y
      p.x = e.clientX
      p.y = e.clientY
      p.moved += Math.abs(dx) + Math.abs(dy)
      if (p.role === 'stick') {
        let sx = e.clientX - this.stickOrigin.x
        let sy = e.clientY - this.stickOrigin.y
        const reach = Math.hypot(sx, sy)
        const most = 46
        if (reach > most) {
          sx *= most / reach
          sy *= most / reach
        }
        this.stickX = sx / most
        this.stickY = sy / most
        this.knobEl.style.transform = `translate(${sx}px, ${sy}px)`
      } else if (this.mode === 'walk') {
        // The model follows the finger.
        this.yaw += dx * 0.0045
        this.pitch = clamp(this.pitch + dy * 0.0045, -1.45, 1.45)
      } else if (this.pointers.size >= 2) {
        const [first, second] = [...this.pointers.values()]
        const apart = Math.hypot(first.x - second.x, first.y - second.y)
        if (this.pinch) this.orbit.r = clamp((this.orbit.r * this.pinch) / apart, 20, 190)
        this.pinch = apart
      } else {
        this.orbit.az -= dx * 0.005
        this.orbit.pol = clamp(this.orbit.pol - dy * 0.005, 0.12, 1.5)
      }
      this.request()
    }, { signal })
    const release = (e: PointerEvent) => {
      const p = this.pointers.get(e.pointerId)
      if (!p) return
      this.pointers.delete(e.pointerId)
      this.pinch = 0
      if (p.role === 'stick') this.releaseStick()
      else if (e.type === 'pointerup' && this.placing && p.moved < 8) this.pickAt(e.clientX, e.clientY)
      this.request()
    }
    canvas.addEventListener('pointerup', release, { signal })
    canvas.addEventListener('pointercancel', release, { signal })
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal })
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault()
      if (this.mode === 'walk') this.move(Math.sin(this.yaw) * e.deltaY * 0.01, Math.cos(this.yaw) * e.deltaY * 0.01)
      else this.orbit.r = clamp(this.orbit.r * Math.exp(e.deltaY * 0.001), 20, 190)
      this.request()
    }, { signal, passive: false })
    const moving = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'])
    canvas.addEventListener('keydown', (e) => {
      if (!moving.has(e.code) || e.ctrlKey || e.metaKey || e.altKey) return
      this.keys[e.code] = true
      if (!e.code.startsWith('Shift')) e.preventDefault()
      this.request()
    }, { signal })
    canvas.addEventListener('keyup', (e) => {
      this.keys[e.code] = false
    }, { signal })
    canvas.addEventListener('blur', () => {
      this.keys = {}
    }, { signal })
    this.map.addEventListener('click', (e) => {
      const box = this.map.getBoundingClientRect()
      const l = this.layout
      const x = clamp(((e.clientX - box.left) / box.width) * l.length, 0.6, l.length - 0.6)
      const z = clamp(((e.clientY - box.top) / box.height) * l.width, 0.6, l.width - 0.6)
      for (let reach = 0; reach <= 8; reach += 0.4) {
        for (let i = 0; i < (reach ? 16 : 1); i++) {
          const nx = x + reach * Math.cos((i * Math.PI) / 8)
          const nz = z + reach * Math.sin((i * Math.PI) / 8)
          if (this.blocked(nx, EYE, nz)) continue
          this.pos.x = nx
          this.pos.y = EYE
          this.pos.z = nz
          this.pitch = 0.04
          this.setMode('walk')
          this.setNote('')
          return
        }
      }
    }, { signal })
  }

  /** The place on the model under a tap: the nearest thing the eye's line through it meets. */
  private pickAt(clientX: number, clientY: number): void {
    const box = this.renderer.domElement.getBoundingClientRect()
    this.applyCamera()
    this.camera.updateMatrixWorld()
    this.raycaster.setFromCamera(new THREE.Vector2(((clientX - box.left) / box.width) * 2 - 1, -((clientY - box.top) / box.height) * 2 + 1), this.camera)
    const targets = this.pallets.visible ? [...this.pickable, ...this.pallets.children] : this.pickable
    const hit = this.raycaster.intersectObjects(targets, false)[0]
    if (!hit) return
    const l = this.layout
    this.onPick({ x: clamp(hit.point.x, 0, l.length), y: clamp(hit.point.y, 0, l.clearHeight), z: clamp(hit.point.z, 0, l.width) })
  }

  // ---- Drawing ---------------------------------------------------------------------

  private active(): boolean {
    return this.lift !== 0 || this.stickX !== 0 || this.stickY !== 0 || Object.values(this.keys).some(Boolean)
  }

  private request(): void {
    if (this.frame || this.disposed) return
    this.frame = requestAnimationFrame((t) => {
      this.frame = 0
      const raw = this.last ? (t - this.last) / 1000 : 0
      const moving = this.active()
      this.last = moving ? t : 0
      if (this.mode === 'walk') this.step(Math.min(0.05, raw || 0.016))
      this.draw()
      // A device that cannot keep up while walking draws coarser, one step at a time.
      if (moving && raw > 0 && raw < 0.5) {
        this.slow.time += raw
        if (++this.slow.frames >= 40) {
          if (this.slow.time / this.slow.frames > 0.05 && this.pixelRatio > 1) {
            this.pixelRatio = Math.max(1, this.pixelRatio - 0.5)
            this.renderer.setPixelRatio(this.pixelRatio)
            this.resize()
          }
          this.slow = { time: 0, frames: 0 }
        }
      }
      if (this.active()) this.request()
    })
  }

  private step(dt: number): void {
    const k = this.keys
    this.yaw += ((k.ArrowLeft ? 1 : 0) - (k.ArrowRight ? 1 : 0)) * 1.9 * dt
    let forward = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0) - this.stickY
    let aside = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0) + this.stickX
    const size = Math.hypot(forward, aside)
    if (size > 1) {
      forward /= size
      aside /= size
    }
    const speed = k.ShiftLeft || k.ShiftRight ? 11 : 4.2
    const fx = -Math.sin(this.yaw)
    const fz = -Math.cos(this.yaw)
    if (forward || aside) this.move((fx * forward - fz * aside) * speed * dt, (fz * forward + fx * aside) * speed * dt)
    const up = (k.KeyE || this.lift > 0 ? 1 : 0) - (k.KeyQ || this.lift < 0 ? 1 : 0)
    if (up) {
      const y = clamp(this.pos.y + up * 3 * dt, MIN_Y, this.maxY)
      if (!this.blocked(this.pos.x, y, this.pos.z)) this.pos.y = y
    }
    if (this.noteAt && Math.hypot(this.pos.x - this.noteAt[0], this.pos.y - this.noteAt[1], this.pos.z - this.noteAt[2]) > 3.5) this.setNote('')
  }

  private applyCamera(): void {
    const l = this.layout
    if (this.mode === 'walk') {
      this.camera.position.set(this.pos.x, this.pos.y, this.pos.z)
      this.camera.rotation.set(this.pitch, this.yaw, 0)
      return
    }
    const flat = Math.sin(this.orbit.pol)
    this.camera.position.set(l.length / 2 + this.orbit.r * flat * Math.sin(this.orbit.az), 3 + this.orbit.r * Math.cos(this.orbit.pol), l.width / 2 + this.orbit.r * flat * Math.cos(this.orbit.az))
    this.camera.lookAt(l.length / 2, 3, l.width / 2)
  }

  private draw(): void {
    if (this.disposed) return
    this.applyCamera()
    const eye = this.camera.position
    if (this.dimensions.visible) {
      // A label keeps a readable size on the screen: it neither fills it from a step away nor vanishes from ten.
      for (const { sprite, ratio } of this.labels) {
        const d = sprite.position.distanceTo(eye)
        const h = 0.06 * clamp(d, 1.2, 9)
        sprite.visible = d < 30
        sprite.scale.set(h * ratio, h, 1)
      }
    }
    this.renderer.render(this.scene, this.camera)

    const w = this.host.clientWidth
    const h = this.host.clientHeight
    const point = new THREE.Vector3()
    for (const [id, pin] of this.pins) {
      const d = pin.at.distanceTo(eye)
      point.copy(pin.at).project(this.camera)
      const hidden = point.z > 1 || point.z < -1 || Math.abs(point.x) > 1.1 || Math.abs(point.y) > 1.1 || (this.mode === 'walk' && d > 45 && id !== this.selectedPin)
      pin.el.style.display = hidden ? 'none' : ''
      if (hidden) continue
      const small = this.mode === 'walk' && d > 18 && id !== this.selectedPin ? ' scale(0.8)' : ''
      pin.el.style.transform = `translate(${((point.x + 1) / 2) * w}px, ${((1 - point.y) / 2) * h}px) translate(-50%, -50%)${small}`
    }
    this.drawMap()

    const walk = this.mode === 'walk'
    const state: SceneState = {
      mode: this.mode,
      where: walk ? sitePlace(this.layout, { x: this.pos.x, y: 0, z: this.pos.z }) : null,
      eye: walk ? Number(this.pos.y.toFixed(1)) : null,
      note: this.note,
    }
    const key = JSON.stringify(state)
    if (key !== this.lastState) {
      this.lastState = key
      this.onState(state)
    }
  }

  /** The plan, small: the racks, the notes, and where the person stands and looks. */
  private drawMap(): void {
    const l = this.layout
    const map = this.map
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    const width = Math.max(60, Math.round(map.clientWidth * ratio))
    const height = Math.round((width * l.width) / l.length)
    if (map.width !== width || map.height !== height) {
      map.width = width
      map.height = height
    }
    const g = map.getContext('2d')
    if (!g) return
    const k = width / l.length
    const line = Math.max(1, ratio)
    const ink = this.dark ? '#86abff' : '#1d4ed0'
    g.clearRect(0, 0, width, height)
    g.fillStyle = ink
    for (const [from, to] of selectiveRows(l.selective)) g.fillRect(l.selective.x0 * k, from * k, (selectiveEnd(l.selective) - l.selective.x0) * k, (to - from) * k)
    g.globalAlpha = 0.85
    g.fillStyle = this.dark ? '#ff9a4a' : '#d9650a'
    g.fillRect(l.shuttle.x0 * k, l.shuttle.z0 * k, l.shuttle.length * k, (shuttleSouth(l.shuttle) - l.shuttle.z0) * k)
    g.globalAlpha = 1
    g.strokeStyle = ink
    g.lineWidth = line
    g.strokeRect(line / 2, line / 2, width - line, height - line)
    g.setLineDash([3 * ratio, 3 * ratio])
    const [bx0, bx1, bz0, bz1] = l.buffer.box
    g.strokeRect(bx0 * k, bz0 * k, (bx1 - bx0) * k, (bz1 - bz0) * k - line)
    g.setLineDash([])
    for (const pin of this.pins.values()) {
      if (pin.tone === 'closed') continue
      g.fillStyle = pin.tone === 'defect' ? '#e11d48' : pin.tone === 'note' ? '#f59e0b' : '#2563eb'
      g.beginPath()
      g.arc(pin.at.x * k, pin.at.z * k, 2.6 * ratio, 0, Math.PI * 2)
      g.fill()
    }
    if (this.mode !== 'walk') return
    const px = this.pos.x * k
    const pz = this.pos.z * k
    const facing = Math.atan2(-Math.cos(this.yaw), -Math.sin(this.yaw))
    const person = this.dark ? '#e7eefa' : '#13223a'
    g.globalAlpha = 0.3
    g.fillStyle = person
    g.beginPath()
    g.moveTo(px, pz)
    g.arc(px, pz, 16 * ratio, facing - 0.55, facing + 0.55)
    g.closePath()
    g.fill()
    g.globalAlpha = 1
    g.strokeStyle = this.dark ? '#0c1524' : '#ffffff'
    g.lineWidth = 1.5 * ratio
    g.beginPath()
    g.arc(px, pz, 3.6 * ratio, 0, Math.PI * 2)
    g.fill()
    g.stroke()
  }

  private resize(): void {
    const w = Math.max(1, this.host.clientWidth)
    const h = Math.max(1, this.host.clientHeight)
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    // From above, an upright screen stands further back to see the building's length.
    if (w < h) this.orbit.r = Math.max(this.orbit.r, 120)
    this.request()
  }
}
