import * as T from "three"
import { center, length, turn } from "../race/course.ts"
import { panoramaCenter, panoramaWidth, sunDirection } from "./lighting.ts"
import { frame, texture } from "./track.ts"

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
            colors.push(color.r, color.g, color.b)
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

export function sky() {
  const map = new T.TextureLoader().load("./sky.webp")
  map.colorSpace = T.SRGBColorSpace

  const geometry = new T.CylinderGeometry(1000, 1000, 2100, 128, 1, true)
  // The painting covers the start straight. Wrap the unoccupied canyon
  // portion around the back of the cylinder so the sun and moon occur once.
  const material = new T.ShaderMaterial({
    side: T.BackSide,
    uniforms: { panorama: { value: map } },
    vertexShader: /* glsl */ `
      varying vec2 skyUV;
      void main() {
        skyUV = vec2(${panoramaCenter} + ${panoramaWidth} * (uv.x - 0.5), (uv.y - 0.5) * 2.55 + 0.17);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 skyUV;
      uniform sampler2D panorama;
      void main() {
        const float width = ${panoramaWidth};
        float u = mod(skyUV.x + 0.1, width) - 0.1;
        float t = (mod(skyUV.x - 0.5, width) - 0.5) / (width - 1.0);
        float canyon = 0.56 + 0.44 * abs(fract(2.0 * t) * 2.0 - 1.0);
        float horizon = 0.14 * smoothstep(0.0, 0.22, min(t, 1.0 - t));
        vec3 front = texture2D(panorama, vec2(u, skyUV.y)).rgb;
        vec3 rear = texture2D(panorama, vec2(canyon, skyUV.y + horizon)).rgb;
        float fade = smoothstep(-0.075, 0.045, u) * (1.0 - smoothstep(0.97, 1.0, u));
        gl_FragColor = vec4(mix(rear, front, fade), 1.0);
      }`
  })
  return { geometry, material, map }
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

  // Rib openings follow the same banking as the road. Keep the lower
  // seven metres clear across the entire racing surface.
  const axis = new T.Vector3(0, 0, 1)
  for (let i = 0; i < 228; i++) {
    const d = (i * length) / 228
    const f = frame(d),
      bend = turn(d)
    const canopy = (i >= 63 && i <= 76) || (i >= 164 && i <= 175)
    const gate = i % 19 === 5 || i === 0
    if (i % 5 === 0) {
      add(dark, f.origin.clone().add(new T.Vector3(0, -56, 0)), [6, 104, 5])
      add(pearl, f.at(0, -4), [18, 3, 5], f.rotation)
    }
    for (const side of [-1, 1]) {
      const put = (m: T.Material, x: number, y: number, s: T.Vector3Tuple, angle = 0) => {
        const tilt = new T.Quaternion().setFromAxisAngle(axis, angle * side)
        add(m, f.at(x * side, y), s, f.rotation.clone().multiply(tilt))
      }
      put(dark, 12.94, 1, [0.76, 2.7, 1])
      put(canopy ? ice : amber, 12.93, 2.36, [0.8, 0.17, 1])
      if (Math.abs(bend) > 0.004 && side * bend < 0 && i % 2 === 0) {
        // Set signs just in front of any support sharing the same station.
        const sign = canopy || gate ? frame(d - 3.5) : f
        add(arrows[bend > 0 ? 1 : 0]!, sign.at(17 * side, 3.4), [8, 2, 0.24], sign.rotation)
        add(dark, sign.at(16 * side, 0.9), [0.58, 3.1, 0.8], sign.rotation)
      }
      if (canopy) {
        put(dark, 14.2, 3.2, [2.2, 9, 5])
        put(pearl, 14.2, 3.2, [2.6, 9, 3])
        put(ice, 12.84, 4.8, [0.2, 4.4, 2.1])
        put(dark, 11.7, 9.5, [8.3, 2, 5], -Math.PI / 4)
        put(pearl, 11.7, 9.5, [8.5, 2.4, 3], -Math.PI / 4)
        put(ice, 10.77, 8.57, [6.8, 0.22, 2.1], -Math.PI / 4)
      } else if (gate) {
        const height = i === 0 ? 13 : 10
        put(pearl, 14, height / 2, [2.4, height + 3, 3])
        put(dark, 14, 5, [2.55, 6.8, 3.3])
        put(i === 0 ? lime : amber, 13.42, 5, [0.55, 6.6, 3.45])
        put(pearl, 11.9, height - 1.8, [6.1, 1.5, 2.3], -Math.PI / 4)
        put(dark, 10, height, [8.2, 1.45, 2.6])
        put(pearl, 10.8, height + 0.7, [8.6, 0.6, 3])
        put(lime, 9.3, height - 0.82, [6.8, 0.24, 2.65])
        put(amber, 14, height + 1.6, [2.4, 0.18, 3])
      }
    }
    if (canopy) {
      add(dark, f.at(0, 12), [19.5, 2, 5], f.rotation)
      add(pearl, f.at(0, 12), [19.5, 2.4, 3], f.rotation)
      add(ice, f.at(0, 10.68), [16, 0.28, 2.1], f.rotation)
    }
    if (i === 0) add(clock, f.at(0, 13).addScaledVector(f.forward, -1.6), [23, 2.85, 0.4], f.rotation)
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
