import type { Node3D } from "arcadekit"
import * as T from "three"
import { center, halfWidth, length, padHalfWidth, pads, turn } from "../race/course.ts"

// All placements, including the camera, use the same banked local frame.
export function frame(distance: number) {
  const origin = new T.Vector3().copy(center(distance))
  const forward = new T.Vector3().subVectors(center(distance + 1), center(distance - 1)).normalize()
  const right = new T.Vector3(-forward.z, 0, forward.x).normalize().applyAxisAngle(forward, 19 * turn(distance))
  const up = new T.Vector3().crossVectors(right, forward)
  const rotation = new T.Quaternion().setFromRotationMatrix(
    new T.Matrix4().makeBasis(right, up, forward.clone().negate())
  )
  const at = (x: number, y: number) => origin.clone().addScaledVector(right, x).addScaledVector(up, y)
  return { origin, right, up, forward, rotation, at }
}

// Where a node stands on the track, this far to the right of its centre line.
export function pose(distance: number, x: number): Node3D.At {
  const { at, rotation } = frame(distance)
  const point = at(x, 0)
  return { x: point.x, y: point.y, z: point.z, rotation }
}

export function texture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas")
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext("2d")!)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.wrapT = T.RepeatWrapping
  map.anisotropy = 8
  return map
}

function asphalt(c: CanvasRenderingContext2D) {
  const fill = (color: string, x: number, y: number, w: number, h: number) => {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  // Wear is painted in the direction of travel. Keep the grain identical on
  // every restart so it also serves as a stable micro-normal for the deck.
  let seed = 629
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  fill("#374455", 0, 0, 1024, 1024)
  for (let x = 0; x < 1024; x += 4) {
    const wear = Math.cos(((x - 512) * Math.PI) / 94) ** 4
    fill(`rgba(154,166,167,${wear * 0.1 + 0.035 * random()})`, x, 0, 4, 1024)
  }
  for (let i = 0; i < 14000; i++) {
    fill(i % 2 ? "#0000000d" : "#ffffff09", random() * 1024, random() * 1024, random() * 3, 8 + random() * 80)
  }
  for (let row = 0; row < 4; row++) {
    const y = row * 256
    // Expansion joints, staggered across the width of the track.
    for (let i = 0; i < 4; i++) {
      const x = 136 + 188 * i,
        offset = y + (i === 0 || i === 3 ? 80 : 0)
      fill("#0a152399", x, offset, 188, 3)
      fill("#ffefe43a", x, offset + 3, 188, 1)
      for (const j of [12, 160]) {
        fill("#152132", x + j, offset + 8, 15, 4)
        fill("#92a2a580", x + j, offset + 12, 15, 1)
      }
    }
  }
  for (const x of [136, 324, 512, 700, 888]) {
    fill("#242731", x, 0, 3, 1024)
    fill("#7c838b", x + 3, 0, 1, 1024)
    for (let y = 0; y < 1024; y += 128) {
      fill("#282931", x - 6, y, 3, 4)
      fill("#282931", x + 6, y, 3, 4)
    }
  }
  for (let i = 0; i < 2; i++) {
    c.save()
    if (i) {
      c.translate(1024, 0)
      c.scale(-1, 1)
    }
    fill("#21232e", 0, 0, 75, 1024)
    fill("#131b2a", 136, 0, 15, 1024)
    fill("#8a9ca1", 151, 0, 1, 1024)
    for (let j = 0; j < 1024; j += 256) {
      fill("#e9f2ee", 136, j + 15, 15, 102)
      fill("#f96421", 136, j + 120, 15, 116)
      fill("#ffbd37", 92, j + 144, 16, 34)
      fill("#d5dfe0a8", 317, j + 176, 5, 62)
      fill("#d5dfe099", 331, j + 176, 2, 62)
    }
    for (let j = 0; j < 1024; j += 16) fill("#121624", 26, j, 32, 6)
    fill("#ffb129", 74, 0, 11, 1024)
    fill("#f4e9c5", 91, 0, 3, 1024)
    for (const j of [264, 776]) {
      c.fillStyle = "#e6e5d5af"
      c.beginPath()
      c.moveTo(164, j + 124)
      c.lineTo(164, j)
      c.lineTo(215, j + 124)
      c.lineTo(200, j + 124)
      c.lineTo(174, j + 53)
      c.lineTo(174, j + 124)
      c.fill()
    }
    for (let j = 0; j < 1024; j += 32) fill("#d9e3e2", 116, j, 10, 5)
    const shade = c.createLinearGradient(0, 0, 200, 0)
    shade.addColorStop(0, "#070c1acc")
    shade.addColorStop(1, "#090d2000")
    c.fillStyle = shade
    c.fillRect(0, 0, 200, 1024)
    c.restore()
  }
  fill("#161c29", 0, 0, 1024, 4)
  fill("#6c7380", 0, 4, 1024, 2)
}

function accelerator(c: CanvasRenderingContext2D) {
  c.fillStyle = "#29f8ff"
  c.fillRect(0, 0, 256, 512)
  c.fillStyle = "#091733"
  c.fillRect(9, 0, 238, 512)
  c.fillStyle = "#07457b"
  c.fillRect(20, 8, 216, 496)
  for (let y = 0; y < 512; y += 24) {
    c.fillStyle = "#42ddff"
    c.fillRect(12, y, 4, 13)
    c.fillRect(240, y, 4, 13)
    c.fillStyle = "#012456"
    c.fillRect(20, y, 216, 10)
  }
  c.shadowColor = "#00fbff"
  c.shadowBlur = 18
  for (let i = 0; i < 4; i++) {
    const y = i * 128
    c.beginPath()
    c.moveTo(28, y + 76)
    c.lineTo(128, y + 10)
    c.lineTo(228, y + 76)
    c.lineTo(228, y + 112)
    c.lineTo(128, y + 48)
    c.lineTo(28, y + 112)
    c.fillStyle = "#afffff"
    c.fill()
  }
}

// U runs up the kerb, V runs along the course. Break the metal extrusion
// into chamfered sections and leave the amber light guide continuous.
function rail(c: CanvasRenderingContext2D) {
  const metal = c.createLinearGradient(0, 0, 128, 0)
  metal.addColorStop(0, "#101523")
  metal.addColorStop(0.14, "#3d4c60")
  metal.addColorStop(0.18, "#080e1a")
  metal.addColorStop(0.38, "#181a26")
  metal.addColorStop(0.58, "#687684")
  metal.addColorStop(0.61, "#101623")
  metal.addColorStop(0.93, "#242b39")
  metal.addColorStop(1, "#b6c2c8")
  c.fillStyle = metal
  c.fillRect(0, 0, 128, 1024)
  for (let y = 0; y < 1024; y += 256) {
    c.fillStyle = "#060f1e"
    c.fillRect(0, y, 128, 8)
    c.fillStyle = y === 0 ? "#ff8c27" : "#c3d0d3"
    c.beginPath()
    c.moveTo(81, y + 20)
    c.lineTo(118, y + 54)
    c.lineTo(118, y + 246)
    c.lineTo(81, y + 212)
    c.fill()
    c.fillStyle = "#1b293a"
    for (const x of [87, 109]) c.fillRect(x, y + x - 42, 5, 5)
    for (let k = 0; k < 6; k++) c.fillRect(58, y + 20 + k * 15, 15, 8)
  }
  c.fillStyle = "#ff7114"
  c.shadowColor = "#ff6900"
  c.shadowBlur = 12
  c.fillRect(26, 0, 18, 1024)
  c.fillStyle = "#fff9ad"
  c.fillRect(31, 0, 8, 1024)
}

type Section = readonly [x: number, height: number]
// A wide ribbon twists across each bend. Subdivide the deck laterally so
// the road normal changes smoothly across lanes when tracing reflections.
function strip(from: Section, to: Section, repeats: number, start = 0, span = length, lanes = 1) {
  const rows = Math.ceil(span / (lanes > 1 ? 1.5 : 3))
  const verts: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  for (let i = 0; i <= rows; i++) {
    const f = frame(start + (span * i) / rows)
    for (let j = 0; j <= lanes; j++) {
      const u = j / lanes
      const x = T.MathUtils.lerp(from[0], to[0], u)
      const y = T.MathUtils.lerp(from[1], to[1], u)
      verts.push(...f.at(x, y).toArray())
      uv.push(u, (i * repeats) / rows)
      if (i && j) {
        const a = i * (lanes + 1) + j
        const prev = a - (lanes + 1)
        indices.push(prev - 1, prev, a - 1, prev, a, a - 1)
      }
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute("position", new T.Float32BufferAttribute(verts, 3))
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

export function track() {
  // No blending keeps the deck opaque in the colour and depth buffers. Its
  // unused alpha marks pixels that should launch rays in the camera panel.
  const surface = texture(1024, 1024, asphalt)
  const deck = new T.MeshPhysicalMaterial({
    map: surface,
    bumpMap: surface,
    bumpScale: 0.075,
    roughness: 0.46,
    metalness: 0.08,
    specularIntensity: 0.38,
    envMapIntensity: 0.86,
    blending: T.NoBlending,
    opacity: 0.1
  })
  const panels = texture(128, 1024, rail)
  const wall = new T.MeshStandardMaterial({
    map: panels,
    bumpMap: panels,
    bumpScale: 0.055,
    roughness: 0.47,
    metalness: 0.48,
    side: T.DoubleSide
  })
  const guide = new T.MeshBasicMaterial({ color: new T.Color(3.1, 1.14, 0.23), side: T.DoubleSide })
  const girder = new T.MeshLambertMaterial({ color: 0x323240, side: T.DoubleSide })
  const rim = new T.MeshLambertMaterial({ color: 0xb8c2cb, side: T.DoubleSide })
  const pad = new T.MeshBasicMaterial({ map: texture(256, 512, accelerator) })
  pad.color.multiplyScalar(2.4)
  const finish = new T.MeshBasicMaterial({
    map: texture(1024, 64, c => {
      c.fillStyle = "#141720"
      c.fillRect(0, 0, 1024, 64)
      c.fillStyle = "#eee"
      for (let x = 0; x < 1024; x += 32) c.fillRect(x, x % 64, 32, 32)
    })
  })
  const w = halfWidth
  const parts: { geometry: T.BufferGeometry; material: T.Material }[] = [
    { geometry: strip([-w, 0], [w, 0], 115, 0, length, 10), material: deck },
    { geometry: strip([-w, 0.04], [w, 0.04], 1, -0.75, 1.5), material: finish },
    ...pads.map(({ x, distance }) => ({
      geometry: strip([x - padHalfWidth, 0.055], [x + padHalfWidth, 0.055], 1, distance - 6, 12),
      material: pad
    }))
  ]
  for (const side of [-1, 1]) {
    const x = side * w
    const top = x + side * 0.5
    parts.push(
      { geometry: strip([x, -0.1], [top, 1.32], 228), material: wall },
      { geometry: strip([x + side * 0.1, 0.25], [x + side * 0.13, 0.34], 1), material: guide },
      { geometry: strip([top, 1.32], [top + side * 0.8, 1.32], 1), material: rim },
      { geometry: strip([top + side * 0.8, 1.32], [x, -2.5], 1), material: girder },
      { geometry: strip([x, -2.5], [0, -3], 1), material: girder }
    )
  }
  return parts
}
