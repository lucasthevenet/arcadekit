import * as T from "three"
import { center, length, turn } from "../race/course.ts"
import { sunDirection } from "./lighting.ts"
import { frame, texture } from "./track.ts"
import { arch, tunnelEnd, tunnelShell, tunnelStart } from "./tunnel.ts"

// Wind cuts across the bedding, water runs down it. Warp both directions
// with the same low-frequency noise to break up the regular sediment layers.
function sandstone(random: () => number) {
  const field = Float32Array.from({ length: 256 * 256 }, random)
  function noise(u: number, v: number, width: number, height: number) {
    const x = u * width,
      y = v * height
    const i = Math.floor(x),
      j = Math.floor(y)
    // The frequencies are powers of two, so wrapping each lattice corner
    // gives a seamless tile even where the warp crosses its boundary.
    const left = i & (width - 1),
      right = (i + 1) & (width - 1)
    const top = 256 * (j & (height - 1)),
      bottom = 256 * ((j + 1) & (height - 1))
    const a = T.MathUtils.lerp(field[top + left]!, field[top + right]!, x - i)
    const b = T.MathUtils.lerp(field[bottom + left]!, field[bottom + right]!, x - i)
    return T.MathUtils.lerp(a, b, y - j)
  }
  const map = texture(512, 512, c => {
    const image = c.createImageData(512, 512)
    for (let i = 0; i < 512 * 512; i++) {
      const u = (i % 512) / 512,
        v = Math.floor(i / 512) / 512
      const warp = noise(u, v, 8, 8) * 0.028 + noise(u, v, 64, 64) * 0.006
      const runoff = noise(u + warp, v, 32, 8)
      const fault = Math.floor(noise(u + warp, v, 16, 4) * 5) / 256
      const beds = noise(u, v + warp + fault, 8, 64)
      const seams = noise(u, v + warp + fault, 32, 256)
      const crack = seams < 0.23 || runoff < 0.19
      const shade = 113 + 66 * beds + 92 * runoff + 44 * seams + 22 * random() - (crack ? 54 : 0)
      image.data[4 * i] = shade
      image.data[4 * i + 1] = shade - 10 * (1 - beds)
      image.data[4 * i + 2] = shade - 16 * beds
      image.data[4 * i + 3] = 255
    }
    c.putImageData(image, 0, 0)
  })
  map.wrapS = T.RepeatWrapping
  return map
}

// Each ledge has a darker undercut. Bake sun and crevice shading into the
// vertex colours and put the whole canyon in a single static draw.
function mesas() {
  const vertices: number[] = [],
    colors: number[] = [],
    uvs: number[] = []
  let seed = 721
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const route = Array.from({ length: 350 }, (_, i) => center((i * length) / 350))
  const sun = sunDirection
  const sand = new T.Color(0xff9754)
  // Relative elevation, radius and exposed rock colour.
  const profile = [
    [0, 1.6, 0x783939],
    [0.31, 1.12, 0xba5338],
    [0.43, 1.04, 0xe77d4f],
    [0.46, 0.91, 0xff9c62],
    [0.56, 0.89, 0xbb5133],
    [0.58, 0.93, 0x84302b],
    [0.66, 0.89, 0xda6038],
    [0.68, 0.74, 0xff975e],
    [0.73, 0.68, 0xdc764c],
    [0.91, 0.62, 0xcf5633],
    [0.93, 0.65, 0x903228],
    [0.99, 0.61, 0xf68048],
    [1, 0.55, 0xffb36c],
    [1, 0, 0xffa264]
  ] as const

  function butte(x: number, z: number, radius: number, height: number) {
    const sides = 10 + Math.ceil(radius / 7)
    const ridges = Array.from({ length: sides }, () => ({
      depth: 0.74 + 0.42 * random(),
      fault: 6 * random(),
      lean: random() * 0.15
    }))
    const stretch = random() * 0.6 + 0.4
    const taper = (stretch - 0.7) * 0.8
    const repeats = Math.max(1, Math.round(radius * 0.15))
    let previous: T.Vector3[] = []
    for (const [j, [level, width, tint]] of profile.entries()) {
      const ring = ridges.map(({ depth, fault, lean }, k) => {
        const r = radius * width * (depth - lean * level + taper * level ** 2 + random() * 0.11)
        const angle = (2 * Math.PI * k) / sides
        return new T.Vector3(
          x + r * Math.cos(angle) * stretch,
          -80 + height * level + (r ? fault + random() * 0.48 : 0),
          z + r * Math.sin(angle)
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
          const color = new T.Color(tint).multiplyScalar((0.39 + 1.27 * light) * (0.84 + random() * 0.25))
          color.b += 0.045 * (1 - light)
          // Unwrap around the rim so vertical cracks never stretch across a face.
          for (const v of width ? [a, b, c, c, b, d] : [a, b, c]) {
            vertices.push(v.x, v.y, v.z)
            const mist = 0.86 * (1 - T.MathUtils.smoothstep(v.y, -78, 1))
            const rock = color.clone().lerp(sand, mist)
            colors.push(rock.r, rock.g, rock.b)
            const edge = v === c || v === d ? k + 1 : k
            if (width) uvs.push((edge * repeats) / sides, v.y / 28)
            else uvs.push(v.x / 28, v.z / 28)
          }
        }
      previous = ring
    }
  }

  // Break up the left wall of the start straight with narrow foreground fins.
  butte(-115, -115, 76, 135)
  butte(-67, -86, 24, 116)
  butte(-68, -158, 34, 101)
  butte(-95, -255, 54, 146)
  for (let i = 0; i < 215; i++) {
    const x = random() * 1480 - 320,
      z = random() * 1280 - 640
    const radius = 14 + random() ** 2 * 84
    if (route.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < (radius * 1.35 + 26) ** 2)) continue
    butte(x, z, radius, 50 + random() ** 3 * 94 + radius * 0.33)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute("position", new T.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3))
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2))
  return { geometry, material: new T.MeshBasicMaterial({ map: sandstone(random), vertexColors: true }) }
}

// Repeated architecture is grouped by geometry and material, independent of
// how many gates, pylons or wayfinding signs the level designer places.
export function scenery() {
  const box = new T.BoxGeometry()
  const solid = (color: number) => new T.MeshLambertMaterial({ color })
  const light = (color: number) => new T.MeshBasicMaterial({ color })
  const dark = solid(0x242937),
    pearl = solid(0xf8f5e7),
    amber = light(0xffac1c),
    lime = light(0xddff2c),
    ice = light(0x7af6ff)
  ice.color.multiplyScalar(2.4)
  amber.color.multiplyScalar(1.45)
  const windows = new T.MeshLambertMaterial({
    map: texture(256, 512, c => {
      const glass = c.createLinearGradient(0, 0, 0, 512)
      glass.addColorStop(0, "#247999")
      glass.addColorStop(0.43, "#9cbaca")
      glass.addColorStop(0.55, "#4c5967")
      glass.addColorStop(1, "#1a2840")
      c.fillStyle = glass
      c.fillRect(0, 0, 256, 512)
      for (let y = 0; y < 512; y += 8) {
        c.fillStyle = "#14222f99"
        c.fillRect(0, y, 256, y % 64 === 0 ? 3 : 1)
        for (let x = 0; x < 256; x += 8) {
          c.fillStyle = "#12233666"
          c.fillRect(x, y, 1, 8)
          if ((x * 7 + y * 13) % 31 < 4) {
            c.fillStyle = "#ffdb93"
            c.fillRect(x + 1, y + 2, 7, 2)
          }
        }
      }
    })
  })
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

  const shell = tunnelShell()
  add(shell.material, new T.Vector3(), [1, 1, 1], undefined, shell.geometry)
  const spine = arch(-0.7, 2.25)
  const rim = arch(0.4, 0.5)
  const filament = arch(1.16, 0.45)

  function rib(d: number, portal: boolean, beacon: boolean) {
    const f = frame(d)
    const layer = (material: T.Material, geometry: T.BufferGeometry, depth: number, z = 0) =>
      add(material, f.origin.clone().addScaledVector(f.forward, z), [1, 1, depth], f.rotation, geometry)
    layer(dark, spine, portal ? 4 : 1.8)
    layer(pearl, rim, portal ? 4.3 : 2.1)
    layer(beacon ? ice : dark, filament, portal ? 4.5 : 2.2)
    if (portal) layer(ice, filament, 0.48, 4.2)
    for (const side of [-1, 1]) {
      add(dark, f.at(side * 5.2, 11.6), [3.4, 0.78, 2.7], f.rotation)
      add(ice, f.at(side * 5.2, 11.2), [2.8, 0.19, 2.2], f.rotation)
    }
  }
  for (let d = tunnelStart; d <= tunnelEnd; d += 12) {
    const portal = d === tunnelStart || d === tunnelEnd
    rib(d, portal, (d - tunnelStart) % 36 !== 24)
  }

  // Mirror the wings with a half turn, keeping every instance right-handed.
  const wing = (corners: [number, number][]) =>
    new T.ExtrudeGeometry(new T.Shape(corners.map(([x, y]) => new T.Vector2(x, y))), {
      depth: 1,
      bevelSize: 0.09,
      bevelThickness: 0.07,
      bevelSegments: 1
    }).translate(0, 0, -0.5)
  const support = wing([
    [12.95, -1],
    [15.3, -1],
    [17.1, 12.8],
    [14.5, 11.8],
    [6, 10.2],
    [5.4, 9.15],
    [10.5, 8.9],
    [13.6, 6.3]
  ])
  const blade = wing([
    [12.8, -1],
    [13.7, -1],
    [14.8, 7],
    [16.7, 12.5],
    [15.1, 12],
    [13.1, 7.2]
  ])
  const lip = wing([
    [5.6, 9.65],
    [7.3, 10.8],
    [16.3, 12.1],
    [14.6, 10.6],
    [11.4, 9.9]
  ])
  const ribbon = wing([
    [14.4, 1.2],
    [14.64, 1.2],
    [15.79, 9.4],
    [15.21, 8.6]
  ])
  const flip = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI)
  const banner = new T.MeshBasicMaterial({
    side: T.DoubleSide,
    map: texture(256, 1024, c => {
      const fabric = c.createLinearGradient(0, 0, 256, 0)
      fabric.addColorStop(0, "#afd10c")
      fabric.addColorStop(0.45, "#eaff31")
      fabric.addColorStop(1, "#bddc0d")
      c.fillStyle = fabric
      c.fillRect(0, 0, 256, 1024)
      c.fillStyle = "#101426"
      c.fillRect(0, 966, 256, 58)
      c.fillRect(0, 952, 256, 8)
      c.fillRect(0, 0, 10, 1024)
      c.translate(128, 512)
      c.rotate(-Math.PI / 2)
      c.font = "900 148px sans-serif"
      c.transform(1, 0, -0.19, 1, 0, 0)
      c.fillText("ION RUSH", -398, 51, 700)
      for (let x = 333; x < 500; x += 52) {
        c.beginPath()
        c.moveTo(x, 60)
        c.lineTo(x + 42, -60)
        c.lineTo(x + 72, -60)
        c.lineTo(x + 30, 60)
        c.fill()
      }
    })
  })
  const flag = new T.PlaneGeometry(3, 12, 6, 1)
  const cloth = flag.getAttribute("position")
  for (let i = 0; i < cloth.count; i++) {
    const x = cloth.getX(i)
    cloth.setZ(i, 0.32 * Math.sin(2 * x))
    cloth.setY(i, cloth.getY(i) + 0.25 * x)
  }
  const post = new T.CylinderGeometry(0.62, 1, 1, 8)
  const pier = new T.LatheGeometry(
    [
      new T.Vector2(2.4, -116),
      new T.Vector2(2.4, -18),
      new T.Vector2(2.8, -11),
      new T.Vector2(3.7, -7),
      new T.Vector2(6, -4),
      new T.Vector2(6, -3)
    ],
    10
  )
  for (let i = 0; i < 228; i++) {
    const d = (i * length) / 228
    const f = frame(d),
      bend = turn(d)
    const canopy = i >= 164 && i <= 175
    const gate = (i % 19 === 5 && Math.abs(d - tunnelEnd) > 24) || i === 0
    if (i % 5 === 0) {
      add(pearl, f.origin, [1, 1, 1], undefined, pier)
      add(dark, f.at(0, -3), [18, 3, 8], f.rotation)
      add(amber, f.at(0, -3), [18.15, 0.19, 8.15], f.rotation)
    }
    if (d >= tunnelStart && d <= tunnelEnd) continue
    if (canopy) rib(d, i === 164 || i === 175, true)
    for (const side of [-1, 1]) {
      const put = (m: T.Material, x: number, y: number, s: T.Vector3Tuple, g: T.BufferGeometry = box) =>
        add(m, f.at(x * side, y), s, f.rotation, g)
      if (!canopy && !gate) {
        put(dark, 12.94, 0.9, [0.54, 2.35, 0.94], post)
        put(amber, 12.94, 2.1, [0.38, 0.18, 0.65], post)
      }
      if (Math.abs(bend) > 0.004 && side * bend < 0 && i % 2 === 0) {
        const sign = canopy || gate ? frame(d - 3.5) : f
        add(arrows[bend > 0 ? 1 : 0]!, sign.at(17 * side, 3.4), [8, 2, 0.24], sign.rotation)
        add(dark, sign.at(16 * side, 0.9), [0.58, 3.1, 0.8], sign.rotation)
      }
      if (gate && !canopy) {
        const rotation = side === 1 ? f.rotation : f.rotation.clone().multiply(flip)
        const plate = (g: T.BufferGeometry, m: T.Material, depth: number) =>
          add(m, f.origin, [1, i === 0 ? 1.26 : 1, depth], rotation, g)
        plate(support, dark, 2.8)
        plate(blade, pearl, 3.3)
        plate(lip, pearl, 3.1)
        plate(ribbon, lime, 3.5)
        put(lime, 8.2, i === 0 ? 11.4 : 9.05, [5.3, 0.22, 3.4])
      }
      if (!canopy && i % 38 === 3) {
        put(dark, 18, 6, [0.18, 20, 0.18])
        put(banner, 18 + side * 1.5, 9, [1, 1, 1], flag)
      }
    }
    if (i === 0) add(clock, f.at(0, 13).addScaledVector(f.forward, -2), [23, 2.85, 0.4], f.rotation)
  }

  // A glass core, three swept fins and an elevated observation deck. Vary
  // the podium heights to leave clear silhouettes between neighbouring towers.
  const spire = new T.CylinderGeometry(0.18, 1, 1, 8)
  const disc = new T.CylinderGeometry(1, 0.76, 1, 20)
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
      const height = 182 - i * 23
      const width = 18 - i
      const deck = height * (i % 2 ? 0.38 : 0.64)
      const tower = (m: T.Material, y: number, w: number, h: number, g: T.BufferGeometry = spire) =>
        add(m, pos.clone().setY(y), [w, h, w], undefined, g)
      tower(windows, (height - 95) / 2, width, height + 95)
      for (let fin = 0; fin < 3; fin++) {
        const angle = i + (fin * Math.PI * 2) / 3
        const tip = height + 12 - fin * 10
        const rotation = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), angle)
        const offset = new T.Vector3(0, (tip - 95) / 2, width * 0.65).applyQuaternion(rotation)
        add(pearl, pos.clone().add(offset), [width * 0.21, tip + 95, width * 0.52], rotation, spire)
      }
      tower(dark, deck - 5, width * 1.28, 7, disc)
      tower(windows, deck, width * 1.35, 5, disc)
      tower(pearl, deck + 3.2, width * 1.46, 2, disc)
      tower(amber, deck + 2.1, width * 1.38, 0.6, disc)
      tower(pearl, deck - 9, width * 1.1, 1.6, disc)
      tower(dark, height + 6, 0.85, 28)
      tower(lime, height + 20, 0.9, 2)
    }
  }

  return { rocks: mesas(), batches }
}
