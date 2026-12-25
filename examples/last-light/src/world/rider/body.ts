import { boneIndex, bones, type Bone } from "./bones.ts"
import { board } from "./board.ts"
import { neighbours, relax, skin, type Sheet } from "./form.ts"
import { Stuff, wardrobe, type Garment, type Hold } from "./clothes.ts"

/** One rider at rest, ready to be moved by its bones. */
export interface Body {
  readonly count: number
  /** The first vertices are the shirt, and the first of all are cloth: their normals change with every picture. */
  readonly shirt: number
  readonly cloth: number
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly stuff: Uint8Array
  /** Four bones for each vertex, and their shares of 255. */
  readonly owners: Uint8Array
  readonly shares: Uint8Array
  readonly triangles: Uint32Array
}

function distance([, from, to, radius]: Hold, x: number, y: number, z: number) {
  const [ax, ay, az] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
  const square = ax * ax + ay * ay + az * az
  const [px, py, pz] = [x - from[0], y - from[1], z - from[2]]
  const t = square === 0 ? 0 : Math.min(1, Math.max(0, (px * ax + py * ay + pz * az) / square))
  const [qx, qy, qz] = [px - ax * t, py - ay * t, pz - az * t]
  return Math.sqrt(qx * qx + qy * qy + qz * qz) - radius
}

/**
 * Give every vertex to the nearest bone, then let the shares spread along the surface. A sleeve and the flank beside it
 * are close in space but far apart on the cloth, so neither pulls at the other.
 */
export function hang(sheet: Sheet, { holds, give, cell }: Garment) {
  const { positions, triangles } = sheet
  const count = positions.length / 3
  const names = [...new Set(holds.map(([bone]) => bone))]
  const width = names.length
  let shares = new Float32Array(count * width)
  for (let v = 0; v < count; v++) {
    let [best, least] = [0, Infinity]
    holds.forEach((hold, i) => {
      const d = distance(hold, positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!)
      if (d < least) [best, least] = [i, d]
    })
    shares[v * width + names.indexOf(holds[best]![0])] = 1
  }
  if (give > 0 && width > 1) {
    const ring = neighbours(count, triangles)
    for (let round = Math.round(2 * (give / cell) ** 2); round > 0; round--) shares = relax(shares, width, ring, 0.6)
  }

  const owners = new Uint8Array(count * 4)
  const parts = new Uint8Array(count * 4)
  for (let v = 0; v < count; v++) {
    const ranked = names
      .map((name, b) => [boneIndex[name], shares[v * width + b]!] as const)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
    const total = ranked.reduce((sum, [, share]) => sum + share, 0)
    let left = 255
    for (let i = ranked.length - 1; i >= 0; i--) {
      const [bone, share] = ranked[i]!
      const part = i === 0 ? left : Math.round((share / total) * 255)
      left -= part
      owners[v * 4 + i] = bone
      parts[v * 4 + i] = part
    }
  }
  return { owners, shares: parts }
}

/** Sew the whole rider. `fine` is 1 for a rider close to the camera, and 2 needs a quarter of the vertices. */
export function sew(fine: number): Body {
  const pieces = wardrobe(fine).flatMap(garment => {
    const sheet = skin(garment)
    const { owners, shares } = hang(sheet, garment)
    const piece = { ...sheet, owners, shares, stuff: garment.stuff }
    if (!garment.pair) return [piece]
    const flipped = (values: Float32Array) => values.map((n, i) => (i % 3 === 0 ? -n : n))
    const other = (i: number) => boneIndex[bones[i]!.replace(/R$/, "L") as Bone]
    return [
      piece,
      {
        ...piece,
        positions: flipped(sheet.positions),
        normals: flipped(sheet.normals),
        triangles: sheet.triangles.map((_, i, all) => all[i % 3 === 0 ? i + 1 : i % 3 === 1 ? i - 1 : i]!),
        owners: owners.map(other)
      }
    ]
  })
  for (const { stuff, bone, ...sheet } of board()) {
    const count = sheet.positions.length / 3
    const first = (value: number) => Uint8Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? value : 0))
    pieces.push({ ...sheet, stuff, owners: first(boneIndex[bone]), shares: first(255) })
  }
  pieces.sort((a, b) => a.stuff - b.stuff)
  const upTo = (last: Stuff) =>
    pieces.reduce((sum, piece) => sum + (piece.stuff <= last ? piece.positions.length / 3 : 0), 0)
  const count = upTo(Stuff.puck)
  const body = {
    count,
    shirt: upTo(Stuff.shirt),
    cloth: upTo(Stuff.jeans),
    positions: new Float32Array(count * 3),
    normals: new Float32Array(count * 3),
    stuff: new Uint8Array(count),
    owners: new Uint8Array(count * 4),
    shares: new Uint8Array(count * 4),
    triangles: new Uint32Array(pieces.reduce((sum, piece) => sum + piece.triangles.length, 0))
  }
  let [first, corner] = [0, 0]
  for (const piece of pieces) {
    body.positions.set(piece.positions, first * 3)
    body.normals.set(piece.normals, first * 3)
    body.stuff.fill(piece.stuff, first, first + piece.positions.length / 3)
    body.owners.set(piece.owners, first * 4)
    body.shares.set(piece.shares, first * 4)
    body.triangles.set(piece.triangles.map(v => v + first), corner)
    first += piece.positions.length / 3
    corner += piece.triangles.length
  }
  return body
}
