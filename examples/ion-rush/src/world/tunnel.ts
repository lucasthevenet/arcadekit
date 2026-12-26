import * as T from "three"
import { frame, texture } from "./track.ts"

export const tunnelStart = 720
export const tunnelEnd = 960

// Blend the outdoor light with the overhead strips as the pilot passes a portal.
export function tunnelLight(distance: number) {
  return (
    T.MathUtils.smoothstep(distance, tunnelStart - 10, tunnelStart + 14) *
    (1 - T.MathUtils.smoothstep(distance, tunnelEnd - 14, tunnelEnd + 10))
  )
}

// The service bays repeat between ribs. Bake reflected strip light into
// the panels so the interior stays legible even when the sun is occluded.
function lining(c: CanvasRenderingContext2D) {
  const metal = c.createLinearGradient(0, 0, 1024, 0)
  metal.addColorStop(0, "#090e1d")
  metal.addColorStop(0.33, "#29394e")
  metal.addColorStop(0.42, "#101425")
  metal.addColorStop(0.64, "#1a344c")
  metal.addColorStop(0.7, "#111728")
  metal.addColorStop(0.97, "#223955")
  c.fillStyle = metal
  c.fillRect(0, 0, 1024, 512)
  for (let x = 8; x < 1024; x += 64) {
    c.fillStyle = "#050a15"
    c.fillRect(x, 0, 4, 512)
    c.fillStyle = "#576980"
    c.fillRect(x + 4, 0, 1, 512)
    for (let y = 0; y < 512; y += 128) {
      c.fillStyle = "#060c1888"
      c.fillRect(x, y, 64, 4)
      c.fillStyle = "#8dabc0"
      c.fillRect(x + 10, y + 9, 4, 2)
      c.fillRect(x + 54, y + 9, 4, 2)
    }
  }
  for (const x of [18, 410, 720]) {
    for (let y = 0; y < 512; y += 12) {
      c.fillStyle = "#070b18"
      c.fillRect(x, y, 44, 8)
    }
  }
  for (const x of [132, 304, 656, 868]) {
    const glow = c.createLinearGradient(x - 86, 0, x + 86, 0)
    glow.addColorStop(0, "#059eff00")
    glow.addColorStop(0.5, "#069bff9a")
    glow.addColorStop(1, "#059eff00")
    c.fillStyle = glow
    c.fillRect(x - 86, 0, 172, 512)
    c.fillStyle = "#091523"
    c.fillRect(x - 12, 0, 24, 512)
    c.fillStyle = "#52efff"
    c.fillRect(x - 7, 0, 14, 512)
    c.fillStyle = "#e9feff"
    c.fillRect(x - 4, 0, 8, 512)
  }
  const wash = c.createLinearGradient(0, 0, 0, 512)
  wash.addColorStop(0, "#20d9ff90")
  wash.addColorStop(0.18, "#0068e000")
  wash.addColorStop(0.82, "#0068e000")
  wash.addColorStop(1, "#20d9ff90")
  c.fillStyle = wash
  c.fillRect(0, 0, 1024, 512)
}

// Sweep both walls along the banked centreline. Cross section coordinates
// run from the crown to below deck, with the U coordinate in texture pixels.
export function tunnelShell() {
  const profile = [
    [0, 13.5, 0],
    [7.5, 13.5, 368],
    [9.3, 12.8, 430],
    [14.5, 7.6, 686],
    [15, 6.4, 730],
    [15, 0, 969],
    [11, -2, 1024]
  ] as const
  const positions: number[] = [],
    uv: number[] = [],
    index: number[] = []
  for (const side of [-1, 1]) {
    for (let d = tunnelStart; d <= tunnelEnd; d += 3) {
      const f = frame(d)
      for (const [j, [x, y, u]] of profile.entries()) {
        const i = positions.length / 3,
          prev = i - profile.length
        positions.push(...f.at(x * side, y).toArray())
        uv.push(u / 1024, (d - tunnelStart) / 12)
        if (d > tunnelStart && j > 0) index.push(prev - 1, prev, i, i, i - 1, prev - 1)
      }
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  const material = new T.MeshBasicMaterial({ map: texture(1024, 512, lining), side: T.DoubleSide })
  return { geometry, material }
}

// Concentric bevelled rings share a profile with the open viaduct.
export function arch(inset: number, width: number) {
  const path = new T.Shape()
  function trace(r: number, reverse: boolean) {
    const half = [
      [15 - r, -1],
      [15 - r, 6.5],
      [14.55 - r, 7.7],
      [9.5 - r * 0.45, 12.75 - r],
      [7.8, 13.5 - r]
    ] as const
    const outline = [...half, ...half.map(([x, y]) => [-x, y] as const).reverse()]
    if (reverse) outline.reverse()
    for (const [i, [x, y]] of outline.entries()) {
      if (!reverse && !i) path.moveTo(x, y)
      else path.lineTo(x, y)
    }
  }
  trace(inset, false)
  trace(inset + width, true)
  const geometry = new T.ExtrudeGeometry(path, {
    depth: 1,
    bevelSize: 0.04,
    bevelThickness: 0.035,
    bevelSegments: 1
  })
  return geometry.translate(0, 0, -0.5)
}
