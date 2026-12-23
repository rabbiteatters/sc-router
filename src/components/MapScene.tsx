import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { MapSceneData, MapStop, V3 } from '../lib/mapData'
import { TEXT_ZOOM_EVENT } from '../lib/textZoom'

export type MapFocusMode = 'whole' | 'route'

export interface MapFocus {
  mode: MapFocusMode
  /** Bump to re-apply the same mode. */
  nonce: number
}

interface Props {
  data: MapSceneData
  focus: MapFocus
  /** Name tags on stops and places */
  showNames: boolean
  /** Distance tags on route legs */
  showLegs: boolean
}

type LabelKind = 'leg' | 'stop' | 'place'

const COLOR = {
  mint: '#4ecf7e',
  amber: '#d48c30',
  muted: '#8fa5b5',
  steel: '#9bb4c6',
  fog: '#e8eef3',
  doneLine: '#2f6b4a',
  body: '#22323c',
  grid: '#3f5868',
  dark: '#152028',
}

const BADGE_PX = 26
const PICK_PX = 18
const LABEL_PX = 18
/** Rough width of one label character at the label font size */
const LABEL_CHAR_PX = 6.2
const MAX_LABELS = 160

function textScale() {
  const px = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  return Number.isFinite(px) && px > 0 ? px / 16 : 1
}

type Tip = { x: number; y: number; text: string }

type Engine = {
  setData: (data: MapSceneData) => void
  focus: (mode: MapFocusMode) => void
  setLabels: (show: Record<'names' | 'legs', boolean>) => void
  dispose: () => void
}

export default function MapScene({ data, focus, showNames, showLegs }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<Engine | null>(null)
  const [tip, setTip] = useState<Tip | null>(null)
  const [failed] = useState(() => !webglAvailable())

  useEffect(() => {
    const host = hostRef.current
    if (!host || failed) return
    const engine = createEngine(host, setTip)
    engineRef.current = engine
    return () => {
      engine.dispose()
      engineRef.current = null
    }
  }, [failed])

  useEffect(() => {
    engineRef.current?.setData(data)
  }, [data])

  useEffect(() => {
    engineRef.current?.focus(focus.mode)
  }, [focus])

  useEffect(() => {
    engineRef.current?.setLabels({ names: showNames, legs: showLegs })
  }, [showNames, showLegs])

  return (
    <div className="map-canvas" ref={hostRef}>
      {failed && <p className="hint map-fallback">This browser could not start 3D graphics.</p>}
      {tip && (
        <div className="map-tip" style={{ left: tip.x, top: tip.y }}>
          {tip.text}
        </div>
      )}
    </div>
  )
}

const vec = (p: V3) => new THREE.Vector3(p[0], p[1], p[2])

function midpoint(points: V3[]): THREE.Vector3 {
  if (points.length === 2) return vec(points[0]).add(vec(points[1])).multiplyScalar(0.5)
  return vec(points[Math.floor(points.length / 2)])
}

function webglAvailable(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return Boolean(gl)
  } catch {
    return false
  }
}

function createEngine(host: HTMLDivElement, onTip: (tip: Tip | null) => void): Engine {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, logarithmicDepthBuffer: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setClearColor(0x000000, 0)
  host.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1e7)
  scene.add(camera)
  scene.add(new THREE.AmbientLight(0xffffff, 0.7))
  const lamp = new THREE.DirectionalLight(0xffffff, 1.5)
  lamp.position.set(0.5, 0.7, 0)
  lamp.target.position.set(0, 0, -1)
  camera.add(lamp, lamp.target)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.zoomSpeed = 2.2
  controls.zoomToCursor = true
  controls.rotateSpeed = 0.7

  let content = new THREE.Group()
  scene.add(content)
  let data: MapSceneData | null = null
  let badges: { sprite: THREE.Sprite; pos: THREE.Vector3; aspect: number }[] = []
  let picks: { pos: THREE.Vector3; text: string; weight: number }[] = []
  let badgeScale = 0.05
  let frame = 0

  const labelLayer = document.createElement('div')
  labelLayer.className = 'map-labels'
  host.appendChild(labelLayer)
  const labelPool: HTMLDivElement[] = []
  /** In draw priority: legs, then stops, then other places. */
  let labels: { pos: THREE.Vector3; text: string; kind: LabelKind; approx?: boolean }[] = []
  let showLabels = { names: true, legs: true }

  const facing = (pos: THREE.Vector3) => {
    const r = data?.sphereRadius
    if (!r) return true
    const toCam = camera.position.clone().sub(pos)
    return toCam.dot(pos.clone().normalize()) > -r * 0.002
  }

  const layoutLabels = () => {
    const w = host.clientWidth
    const h = host.clientHeight
    const taken: [number, number, number, number][] = []
    const p = new THREE.Vector3()
    const half = BADGE_PX / 2
    for (const b of badges) {
      if (!b.sprite.visible) continue
      p.copy(b.pos).project(camera)
      const sx = ((p.x + 1) / 2) * w
      const sy = ((1 - p.y) / 2) * h
      taken.push([sx - half * b.aspect, sy - half, sx + half * b.aspect, sy + half])
    }
    let used = 0
    for (const item of labels) {
      if (used >= MAX_LABELS) break
      if (item.kind === 'leg' ? !showLabels.legs : !showLabels.names) continue
      if (!facing(item.pos)) continue
      p.copy(item.pos).project(camera)
      if (p.z > 1 || Math.abs(p.x) > 1.05 || Math.abs(p.y) > 1.05) continue
      const sx = ((p.x + 1) / 2) * w
      const sy = ((1 - p.y) / 2) * h
      const scale = textScale()
      const labelPx = LABEL_PX * scale
      const tw = item.text.length * LABEL_CHAR_PX * scale + 10 * scale
      const x0 = item.kind === 'leg' ? sx - tw / 2 : sx + (item.kind === 'stop' ? 17 : 6) * scale
      const y0 = sy - labelPx / 2
      const box: [number, number, number, number] = [x0, y0, x0 + tw, y0 + labelPx]
      if (taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue
      taken.push(box)
      let el = labelPool[used]
      if (!el) {
        el = document.createElement('div')
        labelLayer.appendChild(el)
        labelPool.push(el)
      }
      el.className = `map-label ${item.kind}${item.approx ? ' approx' : ''}`
      el.textContent = item.text
      el.style.transform = `translate(${Math.round(x0)}px, ${Math.round(y0)}px)`
      el.style.display = ''
      used++
    }
    for (let i = used; i < labelPool.length; i++) labelPool[i].style.display = 'none'
  }

  const render = () => {
    frame = 0
    for (const b of badges) {
      b.sprite.visible = facing(b.pos)
      b.sprite.scale.set(badgeScale * b.aspect, badgeScale, 1)
    }
    renderer.render(scene, camera)
    layoutLabels()
  }
  const requestRender = () => {
    if (!frame) frame = requestAnimationFrame(render)
  }
  controls.addEventListener('change', () => {
    onTip(null)
    requestRender()
  })

  const resize = () => {
    const w = host.clientWidth || 1
    const h = host.clientHeight || 1
    renderer.setSize(w, h)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    badgeScale = BADGE_PX / (camera.projectionMatrix.elements[5] * (h / 2))
    requestRender()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  const onTextZoom = () => requestRender()
  window.addEventListener(TEXT_ZOOM_EVENT, onTextZoom)
  resize()

  const pickAt = (clientX: number, clientY: number) => {
    const rect = renderer.domElement.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top
    let best: { d: number; text: string; sx: number; sy: number } | null = null
    const p = new THREE.Vector3()
    for (const item of picks) {
      if (!facing(item.pos)) continue
      p.copy(item.pos).project(camera)
      if (p.z > 1) continue
      const sx = ((p.x + 1) / 2) * rect.width
      const sy = ((1 - p.y) / 2) * rect.height
      const d = Math.hypot(sx - x, sy - y) - item.weight
      if (d < PICK_PX && (!best || d < best.d)) best = { d, text: item.text, sx, sy }
    }
    onTip(best ? { x: best.sx, y: best.sy, text: best.text } : null)
  }

  let down: { x: number; y: number } | null = null
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.buttons === 0) pickAt(e.clientX, e.clientY)
  }
  const onDown = (e: PointerEvent) => {
    down = { x: e.clientX, y: e.clientY }
  }
  const onUp = (e: PointerEvent) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) pickAt(e.clientX, e.clientY)
    down = null
  }
  const onLeave = () => onTip(null)
  const canvas = renderer.domElement
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointerup', onUp)
  canvas.addEventListener('pointerleave', onLeave)

  const clear = () => {
    scene.remove(content)
    content.traverse((obj) => {
      const o = obj as THREE.Mesh
      o.geometry?.dispose()
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : []
      for (const m of mats) {
        ;(m as THREE.SpriteMaterial).map?.dispose()
        m.dispose()
      }
    })
    content = new THREE.Group()
    scene.add(content)
    badges = []
    picks = []
    labels = []
  }

  const dotTexture = circleTexture()

  const setData = (next: MapSceneData) => {
    const bodyChanged = data?.key !== next.key
    clear()
    data = next
    const r = next.sphereRadius
    const lift = r ? Math.max(0.15, r * 0.0003) : 0

    if (r) {
      const globe = new THREE.Mesh(
        new THREE.SphereGeometry(r, 128, 96),
        new THREE.MeshStandardMaterial({ color: COLOR.body, roughness: 1, metalness: 0 }),
      )
      content.add(globe)
      content.add(graticule(r * 1.0002))
    }

    if (next.points.length) {
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(next.points.flatMap((p) => p.pos), 3))
      const mat = new THREE.PointsMaterial({
        size: next.kind === 'system' ? 9 : 6,
        sizeAttenuation: false,
        color: COLOR.steel,
        map: dotTexture,
        transparent: true,
        alphaTest: 0.3,
        depthWrite: false,
      })
      content.add(new THREE.Points(geo, mat))
      for (const p of next.points) picks.push({ pos: vec(p.pos), text: p.name, weight: 0 })
    }

    for (const path of next.paths) {
      const geo = new THREE.BufferGeometry().setFromPoints(path.points.map(vec))
      const mat = new THREE.LineBasicMaterial({
        color: path.done ? COLOR.doneLine : COLOR.mint,
        transparent: true,
        opacity: path.done ? 0.7 : 0.95,
      })
      content.add(new THREE.Line(geo, mat))
    }

    for (const ring of next.rings) {
      const axis = vec(ring.axis).normalize()
      const helper = Math.abs(axis.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)
      const e1 = axis.clone().cross(helper).normalize()
      const e2 = axis.clone().cross(e1)
      const c = vec(ring.center)
      const pts: THREE.Vector3[] = []
      for (let i = 0; i <= 256; i++) {
        const t = (i / 256) * Math.PI * 2
        const pt = c
          .clone()
          .addScaledVector(e1, ring.radius * Math.cos(t))
          .addScaledVector(e2, ring.radius * Math.sin(t))
        if (r) pt.setLength(r + lift * 0.6)
        pts.push(pt)
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts)
      const line = new THREE.Line(
        geo,
        new THREE.LineDashedMaterial({
          color: COLOR.amber,
          dashSize: Math.max(0.2, ring.radius * 0.03),
          gapSize: Math.max(0.15, ring.radius * 0.02),
          transparent: true,
          opacity: 0.85,
        }),
      )
      line.computeLineDistances()
      content.add(line)
    }

    const addBadge = (pos: V3, stop: Pick<MapStop, 'label' | 'state' | 'unplaced'>, text: string) => {
      const { texture, aspect } = badgeTexture(stop)
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, sizeAttenuation: false }),
      )
      const at = vec(pos)
      if (r) at.setLength(at.length() + lift)
      sprite.position.copy(at)
      sprite.renderOrder = stop.state === 'current' ? 20 : 10
      content.add(sprite)
      badges.push({ sprite, pos: at, aspect })
      picks.push({ pos: at, text, weight: 6 })
      return at
    }

    for (const alt of next.alternatives) {
      addBadge(alt.pos, { label: '?', state: 'todo', unplaced: true }, alt.name)
    }
    const stopLabels: typeof labels = []
    for (const stop of next.stops) {
      const prefix = stop.state === 'start' ? 'Start' : `Stop ${stop.label}`
      const at = addBadge(stop.pos, stop, `${prefix} · ${stop.name}${stop.unplaced ? ' (not located yet)' : ''}`)
      const entry = { pos: at, text: stop.name, kind: 'stop' as const, approx: stop.unplaced }
      if (stop.state === 'current') stopLabels.unshift(entry)
      else stopLabels.push(entry)
    }
    const legLabels: typeof labels = next.paths
      .filter((path) => path.label)
      .map((path) => ({ pos: midpoint(path.points), text: path.label!, kind: 'leg', approx: path.approx }))
    const stopNames = new Set(next.stops.map((s) => s.name))
    labels = [
      ...legLabels,
      ...stopLabels,
      ...next.points
        .filter((p) => !stopNames.has(p.name))
        .map((p) => ({ pos: vec(p.pos), text: p.name, kind: 'place' as const })),
    ]

    if (bodyChanged) focus(next.routeFocus ? 'route' : 'whole')
    else requestRender()
  }

  const focus = (mode: MapFocusMode) => {
    if (!data) return
    const r = data.sphereRadius
    const target = new THREE.Vector3()
    const dir = new THREE.Vector3()
    let dist: number
    const route = data.routeFocus
    if (mode === 'route' && route) {
      target.copy(vec(route.center))
      if (data.kind === 'body') {
        const extent = Math.max(route.extent, 1.5)
        if (r && target.lengthSq() > 0) target.setLength(r)
        const up = target.lengthSq() > 0 ? target.clone().normalize() : new THREE.Vector3(0, 1, 0)
        const north = new THREE.Vector3(0, 1, 0).addScaledVector(up, -up.y)
        if (north.lengthSq() < 1e-6) north.set(0, 0, -1)
        dir.copy(up).multiplyScalar(0.82).addScaledVector(north.normalize(), -0.57)
        dist = extent * 3.2
      } else {
        dir.set(0.25, 1, 0.6)
        dist = Math.max(route.extent, data.extent * 0.01) * 3
      }
    } else {
      const along = route && data.kind === 'body' ? vec(route.center) : new THREE.Vector3(0.6, 0.5, 0.8)
      if (along.lengthSq() < 1e-9) along.set(0.6, 0.5, 0.8)
      dir.copy(along.normalize()).add(new THREE.Vector3(0, 0.35, 0))
      if (data.kind === 'system') dir.set(0.2, 1, 0.45)
      dist = (r ?? data.extent) * (data.kind === 'system' ? 2.4 : 3.2)
    }
    dir.normalize()
    camera.position.copy(target).addScaledVector(dir, dist)
    camera.near = Math.max(dist * 1e-4, 1e-4)
    camera.far = dist * 50 + data.extent * 10
    camera.updateProjectionMatrix()
    controls.target.copy(target)
    controls.minDistance = data.kind === 'system' ? data.extent * 1e-4 : 0.05
    controls.maxDistance = (r ?? data.extent) * 25
    controls.update()
    onTip(null)
    requestRender()
  }

  return {
    setData,
    focus,
    setLabels: (show) => {
      showLabels = show
      requestRender()
    },
    dispose: () => {
      if (frame) cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener(TEXT_ZOOM_EVENT, onTextZoom)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('pointerleave', onLeave)
      controls.dispose()
      clear()
      dotTexture.dispose()
      renderer.dispose()
      canvas.remove()
      labelLayer.remove()
    },
  }
}

function graticule(radius: number): THREE.LineSegments {
  const pts: number[] = []
  const seg = 96
  const push = (a: THREE.Vector3, b: THREE.Vector3) => pts.push(a.x, a.y, a.z, b.x, b.y, b.z)
  const onSphere = (lat: number, lon: number) =>
    new THREE.Vector3(
      radius * Math.cos(lat) * Math.cos(lon),
      radius * Math.sin(lat),
      -radius * Math.cos(lat) * Math.sin(lon),
    )
  for (let lat = -75; lat <= 75; lat += 15) {
    const phi = (lat * Math.PI) / 180
    for (let i = 0; i < seg; i++) {
      push(onSphere(phi, (i / seg) * Math.PI * 2), onSphere(phi, ((i + 1) / seg) * Math.PI * 2))
    }
  }
  for (let lon = 0; lon < 360; lon += 15) {
    const lam = (lon * Math.PI) / 180
    for (let i = 0; i < seg / 2; i++) {
      const a = -Math.PI / 2 + (i / (seg / 2)) * Math.PI
      const b = -Math.PI / 2 + ((i + 1) / (seg / 2)) * Math.PI
      push(onSphere(a, lam), onSphere(b, lam))
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  return new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({ color: COLOR.grid, transparent: true, opacity: 0.35 }),
  )
}

function circleTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 32
  const g = c.getContext('2d')!
  g.fillStyle = '#ffffff'
  g.beginPath()
  g.arc(16, 16, 13, 0, Math.PI * 2)
  g.fill()
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function badgeTexture(stop: Pick<MapStop, 'label' | 'state' | 'unplaced'>) {
  const h = 64
  const font = '700 34px "Exo 2", system-ui, sans-serif'
  const measure = document.createElement('canvas').getContext('2d')!
  measure.font = font
  const label = stop.unplaced && stop.label !== '?' ? `${stop.label}?` : stop.label
  const w = Math.max(h, Math.ceil(measure.measureText(label).width) + 30)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  const palette = {
    start: { fill: COLOR.dark, stroke: COLOR.steel, text: COLOR.steel },
    done: { fill: '#1d3327', stroke: COLOR.doneLine, text: COLOR.muted },
    current: { fill: COLOR.mint, stroke: COLOR.fog, text: '#0b1a11' },
    todo: { fill: COLOR.dark, stroke: COLOR.mint, text: COLOR.mint },
  }[stop.state]
  const stroke = stop.unplaced ? COLOR.amber : palette.stroke
  const text = stop.unplaced && stop.state !== 'current' ? COLOR.amber : palette.text
  g.lineWidth = 5
  g.fillStyle = palette.fill
  g.strokeStyle = stroke
  if (stop.unplaced) g.setLineDash([9, 6])
  g.beginPath()
  g.roundRect(4, 4, w - 8, h - 8, (h - 8) / 2)
  g.fill()
  g.stroke()
  g.setLineDash([])
  g.fillStyle = text
  g.font = font
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(label, w / 2, h / 2 + 2)
  const texture = new THREE.CanvasTexture(c)
  texture.colorSpace = THREE.SRGBColorSpace
  return { texture, aspect: w / h }
}
