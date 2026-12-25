import type { builder, Surface, Vec } from "./mesh.ts"

export type Builder = ReturnType<typeof builder>

/** Letters as strokes on a grid 4 wide and 6 high. A slash lifts the pen. Only what the signs say is here. */
const strokes: Readonly<Record<string, string>> = {
  "0": "10 01 05 16 36 45 41 30 10",
  "2": "05 16 36 45 44 00 40",
  "3": "05 16 36 45 44 33 13/33 42 41 30 10 01",
  "4": "30 36 02 42",
  "5": "46 06 03 33 42 41 30 10 01",
  D: "00 06 26 45 41 20 00",
  E: "40 00 06 46/03 33",
  F: "00 06 46/03 33",
  H: "00 06/40 46/03 43",
  I: "20 26",
  L: "06 00 40",
  M: "00 06 23 46 40",
  N: "00 06 40 46",
  P: "00 06 36 45 44 33 03",
  S: "01 10 30 41 42 33 13 04 05 16 36 45",
  T: "06 46/20 26"
}

type Spot = readonly [x: number, y: number]

/** A flat line of even width in the plane z, facing +Z. Corners keep their width. */
export function ribbon(mesh: Builder, path: readonly Spot[], width: number, z: number, surface: Surface) {
  const way = (i: number): Spot => {
    const [a, b] = [path[Math.max(0, i)]!, path[Math.min(path.length - 1, i + 1)]!]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
  }
  let before: readonly [number, number] | undefined
  path.forEach(([x, y], i) => {
    const into = way(Math.max(0, i - 1))
    const out = way(Math.min(path.length - 2, i))
    const [nx, ny] = [-(into[1] + out[1]), into[0] + out[0]]
    const reach = width / Math.max(0.6, nx * nx + ny * ny)
    const left = mesh.vertex([x + nx * reach, y + ny * reach, z], [0, 0, 1], surface)
    const right = mesh.vertex([x - nx * reach, y - ny * reach, z], [0, 0, 1], surface)
    if (before) {
      mesh.triangle(before[1], right, before[0])
      mesh.triangle(before[0], right, left)
    }
    before = [left, right]
  })
}

/** Write a line of text around `middle`, facing +Z. `height` is that of a capital letter. */
export function write(mesh: Builder, text: string, middle: Vec, height: number, surface: Surface, weight = 0.17) {
  const unit = height / 6
  const advance = 5.6 * unit
  let x = middle[0] - (text.length * advance - 1.6 * unit) / 2
  for (const letter of text) {
    for (const stroke of strokes[letter]?.split("/") ?? []) {
      const path = stroke.split(" ").map((point): Spot => {
        return [x + Number(point[0]) * unit, middle[1] + (Number(point[1]) - 3) * unit]
      })
      ribbon(mesh, path, height * weight, middle[2], surface)
    }
    x += advance
  }
}

/** A flat shape with round corners in the plane z, facing +Z, or -Z when `back` is set. */
export function plate(
  mesh: Builder,
  corners: readonly Spot[],
  round: number,
  z: number,
  surface: Surface,
  back = false
) {
  const count = corners.length
  const edge: number[] = []
  const n: Vec = [0, 0, back ? -1 : 1]
  const toward = (a: Spot, b: Spot): Spot => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    return [a[0] + ((b[0] - a[0]) / length) * round, a[1] + ((b[1] - a[1]) / length) * round]
  }
  corners.forEach((corner, i) => {
    const start = toward(corner, corners[(i + count - 1) % count]!)
    const end = toward(corner, corners[(i + 1) % count]!)
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const bend = (k: 0 | 1) => (1 - t) ** 2 * start[k] + 2 * t * (1 - t) * corner[k] + t * t * end[k]
      edge.push(mesh.vertex([bend(0), bend(1), z], n, surface))
    }
  })
  for (let i = 1; i < edge.length - 1; i++) {
    if (back) mesh.triangle(edge[0]!, edge[i + 1]!, edge[i]!)
    else mesh.triangle(edge[0]!, edge[i]!, edge[i + 1]!)
  }
}
