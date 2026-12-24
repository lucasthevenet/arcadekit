import * as T from "three"
import { center, length, turn } from "../race/course.ts"
import { frame, texture } from "./track.ts"

// Rock spires have a common eroded profile, different footprints and broken
// strata. Bake their sunlight into vertex colours for one static draw.
function mesas() {
  const vertices: number[] = [],
    colors: number[] = [],
    uvs: number[] = []
  let seed = 721
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const route = Array.from({ length: 350 }, (_, i) => center((i * length) / 350))
  const sun = new T.Vector3(-0.8, 0.55, 0.45).normalize()
  const strata = [
    0x8b4639, 0xae523a, 0xd16b45, 0xbc5937, 0xd27751, 0xcb623c, 0xe68954, 0xca6644, 0xd07b4a, 0xffac68
  ]
  const profile = [1.5, 1.03, 0.96, 0.94, 0.85, 0.88, 0.79, 0.74, 0.72, 0.67, 0]
  for (let i = 0; i < 205; i++) {
    const x = random() * 1480 - 320,
      z = random() * 1280 - 640
    const radius = 14 + random() ** 2 * 84
    if (route.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < (radius * 1.35 + 26) ** 2)) continue
    const height = 50 + random() ** 3 * 94 + radius * 0.33
    const sides = 15
    const ridges = Array.from({ length: sides }, () => 0.74 + random() * 0.5)
    let previous: T.Vector3[] = []
    const levels = [0, 0.32, 0.39, 0.45, 0.53, 0.57, 0.78, 0.8, 0.94, 1, 1]
    for (const [j, level] of levels.entries()) {
      const ring = ridges.map((ridge, k) => {
        const r = radius * profile[j]! * ridge * (0.98 + 0.09 * random())
        const theta = (2 * Math.PI * k) / sides
        return new T.Vector3(
          x + r * Math.cos(theta),
          -80 + height * level + (r ? random() * 2 : 0),
          z + r * Math.sin(theta)
        )
      })
      if (j)
        for (let k = 0; k < sides; k++) {
          const next = (k + 1) % sides
          const a = previous[k]!,
            b = ring[k]!,
            c = previous[next]!,
            d = ring[next]!
          const normal = new T.Vector3().subVectors(b, a).cross(c.clone().sub(a)).normalize()
          const light = Math.max(0, normal.dot(sun))
          const color = new T.Color(strata[j - 1]).multiplyScalar(0.51 + 1.34 * light)
          color.b += 0.039 * (1 - light)
          for (const v of [a, b, c, c, b, d]) {
            vertices.push(v.x, v.y, v.z)
            colors.push(color.r, color.g, color.b)
            uvs.push((v.x + v.z) * 0.033, v.y * 0.026)
          }
        }
      previous = ring
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute("position", new T.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3))
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2))
  const map = texture(512, 512, c => {
    c.fillStyle = "#ffeedd"
    c.fillRect(0, 0, 512, 512)
    for (let i = 0; i < 4600; i++) {
      c.fillStyle = i % 3 ? "#632d2110" : "#ffffff30"
      c.fillRect(random() * 512, random() * 512, random() * 100, 1 + random() ** 5 * 12)
    }
    for (let i = 0; i < 1000; i++) {
      c.fillStyle = i % 2 ? "#4c262016" : "#ffffff16"
      c.fillRect(random() * 512, random() * 512, 1 + random() ** 3 * 22, random() * 128)
    }
  })
  map.wrapS = T.RepeatWrapping
  return { geometry, material: new T.MeshBasicMaterial({ map, vertexColors: true }) }
}

export function sky() {
  const map = new T.TextureLoader().load("./sky.webp")
  map.colorSpace = T.SRGBColorSpace
  map.wrapS = T.MirroredRepeatWrapping
  const geometry = new T.CylinderGeometry(1000, 1000, 2100, 128, 1, true)
  const uv = geometry.getAttribute("uv")
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, 1.47 - 2 * uv.getX(i), (uv.getY(i) - 0.5) * 1.925 + 0.33)
  }
  return { geometry, material: new T.MeshBasicMaterial({ map, side: T.BackSide, fog: false }) }
}

// Repeated architecture is grouped by geometry and material, independent of
// how many gates, pylons or wayfinding signs the level designer places.
export function scenery() {
  const box = new T.BoxGeometry()
  const solid = (color: number) => new T.MeshLambertMaterial({ color })
  const light = (color: number) => new T.MeshBasicMaterial({ color })
  const dark = solid(0x353846),
    pearl = solid(0xe9e9da),
    amber = light(0xffb820)
  const lime = light(0xddff2c),
    windows = solid(0x324253)
  const clock = new T.MeshBasicMaterial({
    map: texture(1024, 128, c => {
      c.fillStyle = "#131820"
      c.fillRect(0, 0, 1024, 128)
      c.fillStyle = "#dbff36"
      c.textAlign = "center"
      c.font = "italic 900 88px sans-serif"
      c.fillText("I O N   R U S H", 512, 94)
      for (let x = 0; x < 1024; x += 32)
        if (x < 160 || x >= 864) for (let y = 0; y < 128; y += 32) if ((x + y) % 64 === 0) c.fillRect(x, y, 32, 32)
    })
  })
  const arrows = [-1, 1].map(
    dir =>
      new T.MeshBasicMaterial({
        map: texture(256, 64, c => {
          c.fillStyle = "#131620"
          c.fillRect(0, 0, 256, 64)
          c.strokeStyle = "#ffba33"
          c.lineWidth = 14
          for (let x = 32; x < 256; x += 64) {
            c.beginPath()
            c.moveTo(x - 12 * dir, 2)
            c.lineTo(x + 12 * dir, 32)
            c.lineTo(x - 12 * dir, 62)
            c.stroke()
          }
        })
      })
  )
  const batches: { geometry: T.BufferGeometry; material: T.Material; matrices: T.Matrix4[] }[] = []
  function add(
    material: T.Material,
    position: T.Vector3,
    scale: T.Vector3Tuple,
    rotation = new T.Quaternion(),
    geometry: T.BufferGeometry = box
  ) {
    let batch = batches.find(b => b.material === material && b.geometry === geometry)
    if (!batch) {
      batch = { material, geometry, matrices: [] }
      batches.push(batch)
    }
    batch.matrices.push(new T.Matrix4().compose(position, rotation, new T.Vector3(...scale)))
  }

  for (let i = 0; i < 228; i++) {
    const d = (i * length) / 228
    const f = frame(d),
      bend = turn(d)
    if (i % 5 === 0) add(dark, f.origin.clone().add(new T.Vector3(0, -56, 0)), [6, 104, 5])
    for (const side of [-1, 1]) {
      const height = i === 0 ? 13 : 10
      const put = (m: T.Material, x: number, y: number, s: T.Vector3Tuple) =>
        add(m, f.at(x * side, y), s, f.rotation)
      put(dark, 12.94, 1, [0.76, 2.7, 1])
      put(amber, 12.93, 2.36, [0.8, 0.17, 1])
      if (Math.abs(bend) > 0.004 && side * bend < 0 && i % 2 === 0) {
        put(arrows[bend > 0 ? 1 : 0]!, 17, 3.4, [8, 2, 0.24])
        put(dark, 16, 1.5, [0.58, 4, 0.8])
      }
      if (i % 19 === 5 || i === 0) {
        put(pearl, 13.8, height / 2, [2, height + 3, 3])
        put(dark, 13.8, 6, [2.2, 6, 3.3])
        put(i === 0 ? lime : amber, 13.8, 6, [1.6, 5.8, 3.45])
        put(pearl, 10, height, [7, 1.8, 2])
        put(lime, 10, height - 1, [6.8, 0.24, 1.8])
      }
    }
    if (i === 0) add(clock, f.at(0, 13), [23, 2.85, 1.2], f.rotation)
  }
  const spire = new T.CylinderGeometry(0.26, 1, 1, 10)
  const disc = new T.CylinderGeometry(1, 0.78, 1, 20)
  for (const [x, z] of [
    [123, -150],
    [310, -91],
    [780, 220],
    [552, -530],
    [-189, 87],
    [509, 146]
  ] as const) {
    for (let i = 0; i < 7; i++) {
      const pos = new T.Vector3(x + Math.cos(47 * i) * i * 10, 0, z + Math.sin(47 * i) * i * 10)
      const height = 175 - i * 20
      const tower = (m: T.Material, y: number, w: number, h: number, g: T.BufferGeometry = spire) =>
        add(m, pos.clone().setY(y), [w, h, w], undefined, g)
      tower(pearl, (height - 95) / 2, 15, height + 95)
      for (let row = 1; row <= 4; row++) {
        const width = 5 + row * 2.4
        tower(windows, height - 38 - row * 26, width, 3, disc)
        tower(pearl, height - 36 - row * 26, width + 1, 1.5, disc)
      }
      tower(windows, height - 30, 18, 10, disc)
      tower(pearl, height - 24, 20, 3, disc)
      tower(amber, height - 26, 19, 1, disc)
      tower(dark, height + 6, 0.85, 28)
      tower(lime, height + 20, 1, 2)
    }
  }

  return { rocks: mesas(), batches }
}
