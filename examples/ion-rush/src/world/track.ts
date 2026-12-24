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
  fill("#414c5c", 0, 0, 1024, 1024)
  for (let i = 0; i < 14000; i++) {
    fill(
      i % 2 ? "#0000000d" : "#ffffff09",
      Math.random() * 1024,
      Math.random() * 1024,
      Math.random() * 3,
      8 + Math.random() * 80
    )
  }
  for (const x of [140, 324, 512, 700, 884]) {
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
    for (let j = 0; j < 1024; j += 16) fill("#121624", 26, j, 32, 6)
    fill("#ffb129", 74, 0, 11, 1024)
    fill("#f4e9c5", 91, 0, 3, 1024)
    fill("#b8bab9", 210, 290, 5, 150)
    fill("#b8bab9", 210, 802, 5, 150)
    for (let j = 0; j < 1024; j += 32) fill("#d9e3e2", 110, j, 10, 5)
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
  c.fillStyle = "#02cdff"
  c.fillRect(0, 0, 256, 512)
  c.fillStyle = "#00569e"
  c.fillRect(8, 0, 240, 512)
  c.shadowColor = "#00fbff"
  c.shadowBlur = 18
  for (let i = 0; i < 4; i++) {
    const y = i * 128
    c.beginPath()
    c.moveTo(16, y + 76)
    c.lineTo(128, y + 10)
    c.lineTo(240, y + 76)
    c.lineTo(240, y + 118)
    c.lineTo(128, y + 58)
    c.lineTo(16, y + 118)
    c.fillStyle = "#afffff"
    c.fill()
  }
}

function rail(c: CanvasRenderingContext2D) {
  c.fillStyle = "#242735"
  c.fillRect(0, 0, 128, 512)
  c.fillStyle = "#a4a5a5"
  c.fillRect(8, 0, 6, 512)
  c.fillStyle = "#f7f3e6"
  c.fillRect(77, 0, 51, 512)
  c.fillStyle = "#202432"
  c.fillRect(77, 0, 51, 256)
  c.fillStyle = "#ff9b22"
  c.fillRect(31, 0, 16, 508)
  c.fillStyle = "#fff9a0"
  c.fillRect(36, 0, 6, 503)
  c.fillStyle = "#14151b"
  c.fillRect(0, 0, 128, 5)
}

type Section = readonly [x: number, height: number]
function strip(from: Section, to: Section, repeats: number, start = 0, span = length) {
  const n = Math.ceil(span / 3)
  const verts: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  for (let i = 0; i <= n; i++) {
    const f = frame(start + (span * i) / n)
    verts.push(...f.at(...from).toArray(), ...f.at(...to).toArray())
    uv.push(0, (i * repeats) / n, 1, (i * repeats) / n)
    const a = i * 2
    if (i) indices.push(a - 2, a - 1, a, a - 1, a + 1, a)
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
  const wall = new T.MeshBasicMaterial({ map: texture(128, 512, rail), side: T.DoubleSide })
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
    { geometry: strip([-w, 0], [w, 0], 115), material: deck },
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
      { geometry: strip([top, 1.32], [top + side * 0.8, 1.32], 1), material: rim },
      { geometry: strip([top + side * 0.8, 1.32], [x, -2.5], 1), material: girder },
      { geometry: strip([x, -2.5], [0, -3], 1), material: girder }
    )
  }
  return parts
}
