/** `arcadekit/land`: calculate ground, ask it, dig in it, store it and load it from an image. */
import { crc32, deflateSync } from "node:zlib"
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Asset } from "arcadekit/assets"
import { Land } from "arcadekit/land"
import { Noise, Vec3 } from "arcadekit/math"
import { differing } from "../dist/land/value.js"
import { freezeState } from "../src/internal/data.js"
import { drawn, expected, found, load } from "./land.browser.ts"

const rolling: Noise.Pattern = { size: 60, octaves: 4 }
const hill = (x: number, z: number) => 14 * Noise.simplex(7, rolling, x, z)
const hills = Land.make({ width: 100, depth: 70, height: hill })
const flat = Land.make({ width: 100, depth: 70, height: () => 3 })
const heightAt = (land: Land.Land, x: number, z: number) => {
  const place = Land.placeAt(land, x, z)
  return place._tag === "Ground" ? place.height : place._tag
}
/** The height at each corner of a land with cells of 1. */
const corners = (land: Land.Land) => {
  const all: (number | string)[] = []
  for (let z = land.min.z; z <= land.max.z; z++) for (let x = land.min.x; x <= land.max.x; x++) all.push(heightAt(land, x, z))
  return all
}

describe("a land that is calculated", () => {
  it("lies around its middle and has the height of each corner, to a small part of its cell", () => {
    expect([hills.min, hills.max, hills.cell]).toEqual([{ x: -50, z: -35 }, { x: 50, z: 35 }, 1])
    for (let z = -35; z <= 35; z++) for (let x = -50; x <= 50; x++) expect(Math.abs(heightAt(hills, x, z) as number - hill(x, z))).toBeLessThan(1 / 16384)
    const moved = Land.make({ width: 6, depth: 10, at: { x: 100, z: -7 }, cell: 2, height: (x, z) => x + z })
    expect([moved.min, moved.max]).toEqual([{ x: 97, z: -12 }, { x: 103, z: -2 }])
    expect(heightAt(moved, 99, -4)).toBe(95)
  })

  it("asks for each corner once, and for no place outside", () => {
    const asked = new Set<string>()
    let count = 0
    Land.make({ width: 64, depth: 33, height: (x, z) => (count++, asked.add(`${x} ${z}`), 0) })
    expect([count, asked.size]).toEqual([65 * 34, 65 * 34])
  })

  it("gets the same numbers for the corners that two lands share, also with cells of 0.1", () => {
    const seen = (at: number) => {
      const places = new Set<number>()
      const land = Land.make({ width: 0.3, depth: 0.1, at: { x: at, z: 0 }, cell: 0.1, height: x => (places.add(x), x) })
      return { places: [...places].sort((a, b) => a - b), land }
    }
    // Also where the first corner is somewhere within a cell of the world.
    for (const first of [0, 0.05, 1000 / 3, 1420]) for (let i = 0; i < 40; i++) {
      const left = seen(first + i * 0.3), right = seen(first + (i + 1) * 0.3)
      expect(left.places).toHaveLength(4)
      expect(left.places.at(-1)).toBe(right.places[0])
      expect(left.land.max.x).toBe(right.land.min.x)
      expect(Land.placeAt(left.land, left.land.max.x, 0)._tag).toBe("Ground")
    }
  })

  it("says what is wrong with its size, its place and its heights", () => {
    const make = (options: Partial<Land.Calculated>) => () => Land.make({ width: 4, depth: 4, height: () => 0, ...options })
    expect(make({ width: 513, cell: 2 })).toThrow("Expected `width` to be a whole number of cells of 2, found 513")
    expect(make({ depth: Number.NaN })).toThrow("Expected `depth` to be a whole number of cells of 1, found NaN")
    expect(make({ width: 8192 })).toThrow("Expected 1 to 4096 cells along x, found 8192")
    expect(make({ depth: 0 })).toThrow("Expected 1 to 4096 cells along z, found 0")
    for (const cell of [0, -1, Number.NaN, Infinity, 1e300]) expect(make({ cell })).toThrow("Expected `cell` to be a finite distance above 0")
    expect(make({ at: { x: Infinity, z: 0 } })).toThrow("Expected `at` to have finite `x` and `z`")
    expect(make({ at: { x: 0, z: 1e30 } })).toThrow("Expected a land within 4294967296 cells of the origin")
    expect(make({ height: (x, z) => x === 1 && z === -2 ? Number.NaN : 0 })).toThrow("`height` gave NaN at x 1, z -2. Give a height, or `undefined` for a hole")
    // Kept in 32 bits, this height would come out below the ground.
    expect(make({ height: () => 131072 })).toThrow("`height` gave 131072 at x -2, z -2. With a `cell` of 1, a height is less than 131071.99993896484 from 0")
    expect(heightAt(make({ height: () => -131071 })(), 0, 0)).toBe(-131071)
  })
})

describe("a place of a land", () => {
  // One corner of the cell is 1 high, so its two triangles differ.
  const land = Land.make({ width: 2, depth: 2, height: (x, z) => x === 1 && z === 0 ? 1 : 0 })

  it("is on one of the two triangles of a cell, which meet from its first corner to the opposite one", () => {
    expect(heightAt(land, 0.75, 0.25)).toBe(0.5)
    expect(heightAt(land, 0.25, 0.75)).toBe(0)
    expect(heightAt(land, 0.5, 0.5)).toBe(0)
  })

  it("has the slope and the way up of its triangle", () => {
    const ramp = Land.make({ width: 40, depth: 40, cell: 2, height: (x, z) => 0.75 * x - z }), place = Land.placeAt(ramp, 3.3, -7.1)
    if (place._tag !== "Ground") throw new Error("Expected ground")
    expect(place.height).toBeCloseTo(0.75 * 3.3 + 7.1, 10)
    expect(place.slope).toBeCloseTo(Math.atan(1.25), 12)
    expect(Vec3.length(place.normal)).toBeCloseTo(1, 12)
    // The way up stands at a right angle to what the ground does along x and along z.
    expect(Vec3.dot(place.normal, { x: 1, y: 0.75, z: 0 })).toBeCloseTo(0, 12)
    expect(Vec3.dot(place.normal, { x: 0, y: -1, z: 1 })).toBeCloseTo(0, 12)
    expect(Land.placeAt(flat, 0, 0)).toEqual({ _tag: "Ground", height: 3, normal: { x: 0, y: 1, z: 0 }, slope: 0 })
  })

  it("is a hole where a corner of its triangle has no height, and outside beyond the border", () => {
    const pit = Land.make({ width: 4, depth: 4, height: (x, z) => x === 0 && z === 0 ? undefined : 0 })
    const holes = [[0.5, 0.6], [0.6, 0.5], [-0.5, 0.2], [0.2, -0.5], [-0.2, -0.3], [-0.3, -0.2]] as const
    for (const [x, z] of holes) expect(Land.placeAt(pit, x, z)).toEqual({ _tag: "Hole" })
    for (const [x, z] of [[-0.5, 0.6], [0.6, -0.5], [1.5, 0.5]] as const) expect(heightAt(pit, x, z)).toBe(0)
    for (const x of [-2, 2]) for (const z of [-2, 2]) expect(heightAt(pit, x, z)).toBe(0)
    for (const [x, z] of [[2.001, 0], [-2.001, 0], [0, 2.001], [0, -1e300]] as const) expect(Land.placeAt(pit, x, z)).toEqual({ _tag: "Outside" })
  })

  it("is the same at a corner beside a hole for cells of every size", () => {
    for (const cell of [1, 0.1, 0.7, 3]) {
      const heights = [undefined, 1, 2, undefined, 4, 5, undefined], width = 6 * cell
      const land = Land.make({ width, depth: width, cell, height: x => heights[Math.round(x / cell) + 3] })
      const found = heights.map((_, i) => Land.placeAt(land, (i - 3) * cell, 0)._tag)
      expect(found, `cells of ${cell}`).toEqual(["Hole", "Ground", "Hole", "Hole", "Ground", "Hole", "Hole"])
    }
  })

  it("takes finite places of a land that this library made", () => {
    expect(() => Land.placeAt(land, Number.NaN, 12)).toThrow("Expected x and z to be finite, found NaN, 12")
    expect(() => Land.placeAt({ ...land }, 0, 0)).toThrow("Expected a land from `Land.make`, `Land.image`, `Land.edit` or `Land.decode`")
  })
})

describe("an edit", () => {
  it("changes the corners in its circle and leaves the first land as it was", () => {
    const before = corners(hills), where = { x: 13.5, z: -2.25, radius: 9 }, given = new Map<string, number>()
    const dug = Land.edit(hills, where, (now, { x, z, distance }) => {
      expect(now).toBe(heightAt(hills, x, z))
      given.set(`${x} ${z}`, distance)
      return now! - 2
    })
    for (let z = -35; z <= 35; z++) for (let x = -50; x <= 50; x++) {
      const distance = Math.hypot(x - where.x, z - where.z), was = heightAt(hills, x, z) as number, inside = distance <= where.radius
      expect(given.has(`${x} ${z}`)).toBe(inside)
      if (inside) expect(given.get(`${x} ${z}`)).toBeCloseTo(distance, 12)
      expect(heightAt(dug, x, z)).toBe(inside ? was - 2 : was)
    }
    expect(corners(hills)).toEqual(before)
    expect([dug.min, dug.max, dug.cell]).toEqual([hills.min, hills.max, hills.cell])
  })

  it("digs holes and closes them", () => {
    const where = { x: 0, z: 0, radius: 1 }, open = Land.edit(flat, where, () => undefined)
    expect(heightAt(open, 0.5, 0.2)).toBe("Hole")
    const closed = Land.edit(open, where, (now, { x }) => (expect(now).toBeUndefined(), 3 + x))
    expect(heightAt(closed, 1, 0)).toBe(4)
    expect(heightAt(Land.edit(open, where, () => 3), 0, 0)).toBe(3)
  })

  it("is the same land when nothing changes, and may lie beside it", () => {
    expect(Land.edit(hills, { x: 0, z: 0, radius: 30 }, now => now)).toBe(hills)
    expect(Land.edit(hills, { x: 500, z: 0, radius: 30 }, () => 0)).toBe(hills)
    expect(Land.edit(hills, { x: 0.5, z: 0.5, radius: 0 }, () => 0)).toBe(hills)
    const corner = Land.edit(flat, { x: 60, z: 45, radius: 14.2 }, () => 0)
    expect([heightAt(corner, 50, 35), heightAt(corner, 49, 34)]).toEqual([0, 3])
    expect(corners(Land.edit(flat, { x: 0, z: 0, radius: 1e9 }, () => 5)).every(height => height === 5)).toBe(true)
  })

  it("says where it got no height, and what is wrong with its circle", () => {
    const edit = (where: Partial<Land.Circle>, height: Land.Height = () => 0) => () => Land.edit(flat, { x: 12, z: 0, radius: 0, ...where }, height)
    expect(edit({}, () => Number.NaN)).toThrow("`Land.edit` gave NaN at x 12, z 0, where the land was 3 high. Give a height, or `undefined` for a hole")
    expect(edit({ radius: -3 })).toThrow("Expected `radius` to be a finite distance of at least 0, found -3")
    expect(edit({ z: Infinity })).toThrow("Expected x and z to be finite, found 12, Infinity")
    const hole = Land.edit(flat, { x: 0, z: 0, radius: 0 }, () => undefined)
    expect(() => Land.edit(hole, { x: 0, z: 0, radius: 0 }, now => now! + 1)).toThrow("`Land.edit` gave NaN at x 0, z 0, in a hole")
  })
})

describe("the name of a land", () => {
  it("follows from its heights and from where it is", () => {
    const make = (options: Partial<Land.Calculated>) => Land.make({ width: 100, depth: 70, height: hill, ...options }).name
    expect(hills.name).toMatch(/^[\w-]{22}$/)
    expect(make({})).toBe(hills.name)
    const others = [
      make({ at: { x: 1, z: 0 } }), make({ at: { x: 0, z: 1 } }), make({ width: 98 }), make({ depth: 72 }), make({ width: 50, depth: 35, cell: 0.5 }),
      Land.edit(hills, { x: 50, z: 35, radius: 0 }, now => now! + 1e-4).name
    ]
    expect(new Set([hills.name, ...others]).size).toBe(7)
    const dug = Land.edit(hills, { x: 0, z: 0, radius: 9 }, () => 0)
    expect(Land.edit(dug, { x: 0, z: 0, radius: 9 }, (_, { x, z }) => hill(x, z)).name).toBe(hills.name)
  })

  it("is what two lands are compared by, and a state can hold a land", () => {
    const again = Land.make({ width: 100, depth: 70, height: hill })
    expect(again).toEqual(hills)
    expect(Land.edit(hills, { x: 0, z: 0, radius: 1 }, () => 0)).not.toEqual(hills)
    expect(freezeState({ land: again }).land).toBe(again)
    expect(heightAt(Land.edit(again, { x: 0, z: 0, radius: 0 }, () => 8), 0, 0)).toBe(8)
  })

  it("is the same on every machine", async () => {
    expect(await found()).toEqual(expected)
  })
})

it("says which tiles differ between any two of its versions", () => {
  // Four tiles along x and three along z.
  const dig = (land: Land.Land, x: number, z: number, depth: number) => Land.edit(land, { x, z, radius: 4 }, now => now! - depth)
  const first = Land.make({ width: 127, depth: 95, at: { x: 63.5, z: 47.5 }, height: (x, z) => Math.round(x / 9) + z })
  const one = dig(dig(first, 10, 10, 1), 40, 10, 2), other = dig(dig(dig(one, 64, 64, 1), 10, 50, 3), 100, 80, 1)
  // One crater is filled again, so whoever has the version before it lacks nothing there.
  const later = dig(dig(other, 100, 80, -1), 40, 10, 1)
  expect([differing(one, first), differing(first, one), differing(one, one)]).toEqual([[0, 1], [0, 1], []])
  expect(differing(other, one)).toEqual([4, 5, 6, 9, 10, 11])
  expect(differing(later, other)).toEqual([1, 11])
  expect(differing(later, one)).toEqual([1, 4, 5, 6, 9, 10])
})

describe("the bytes of a land", () => {
  const decode = (bytes: Uint8Array) => Effect.runSync(Land.decode(bytes))
  const reason = (bytes: Uint8Array) => Effect.runSync(Effect.flip(Land.decode(bytes))).message
  const bytes = Land.encode(hills)

  it("give the same land again, whatever its heights are", () => {
    let drawn = 5
    const random = () => (drawn = Math.imul(drawn, 1664525) + 1013904223 >>> 0) / 2 ** 32
    const kinds: readonly Land.Calculated["height"][] = [
      hill, () => 0, () => undefined, () => -131071.9999, () => (random() - 0.5) * 262143, () => random() < 0.5 ? undefined : (random() - 0.5) * 262143,
      () => random() < 0.001 ? 131071 : 0, (x, z) => Math.hypot(x, z) < 20 ? undefined : hill(x, z), x => x < 0 ? undefined : 40, () => random() < 0.03 ? 7 : undefined
    ]
    for (const height of kinds) for (const [width, depth, cell] of [[1, 1, 1], [31, 32, 1], [32, 31, 1], [70, 33, 1], [35, 70, 0.7]] as const) {
      const land = Land.make({ width: width * cell, depth: depth * cell, at: { x: 7, z: -900 }, cell, height: (x, z) => {
        const y = height(x, z)
        return y === undefined ? y : y * cell
      } })
      const again = decode(Land.encode(land))
      expect([again.name, again.min, again.max, again.cell]).toEqual([land.name, land.min, land.max, land.cell])
    }
    expect(corners(decode(bytes))).toEqual(corners(hills))
    // A part of a larger file.
    const file = new Uint8Array(bytes.length + 7)
    file.set(bytes, 7)
    expect(decode(file.subarray(7)).name).toBe(hills.name)
  })

  it("are less than two for each height of hills, and next to none for level ground", () => {
    const wide = { width: 255, depth: 255 }
    expect(Land.encode(Land.make({ ...wide, height: hill })).length / 256 ** 2).toBeLessThan(1.8)
    expect(Land.encode(Land.make({ ...wide, height: () => 3 })).length).toBeLessThan(2000)
  })

  it("say what is wrong with them", () => {
    expect(reason(new Uint8Array(0))).toBe("InvalidLand: these bytes are not a land")
    expect(reason(new TextEncoder().encode("a file of something else, long enough"))).toBe("InvalidLand: these bytes are not a land")
    expect(reason(bytes.slice(0, 40))).toBe("InvalidLand: the bytes end within tile 1 of 12")
    expect(reason(bytes.slice(0, -1))).toBe("InvalidLand: the bytes end within tile 12 of 12")
    expect(reason(Uint8Array.of(...bytes, 1, 2, 3))).toBe("InvalidLand: 3 bytes are left after the last tile")
    const other = (at: number, ...values: number[]) => {
      const copy = bytes.slice()
      copy.set(values, at)
      return copy
    }
    expect(reason(other(4, 9))).toBe("InvalidLand: these bytes have format 9, and this arcadekit reads format 1")
    // A cell of 0, one that is no number, and a size beyond the most.
    expect(reason(other(5, 0, 0))).toBe("InvalidLand: these bytes are not a land")
    expect(reason(other(5, 0x7f, 0xf8))).toBe("InvalidLand: these bytes are not a land")
    // Cells so large that the border is not finite.
    expect(reason(other(5, 0x7f, 0xe0))).toBe("InvalidLand: these bytes are not a land")
    expect(reason(other(29, 0xff, 0xff))).toBe("InvalidLand: these bytes are not a land")
  })

  it("never do anything but fail or give a land when they are damaged", () => {
    let drawn = 11
    const random = (below: number) => (drawn = Math.imul(drawn, 1664525) + 1013904223 >>> 0) % below
    let refused = 0
    const small = Land.encode(Land.make({ width: 33, depth: 2, height: (x, z) => x === 3 ? undefined : hill(x, z) }))
    for (let i = 0; i < 3000; i++) {
      const copy = small.slice()
      copy[random(copy.length)]! ^= 1 << random(8)
      const result = Effect.runSync(Effect.result(Land.decode(copy)))
      if (result._tag === "Failure") refused++
      // What is taken is a whole land: it has a name, and goes through bytes again.
      else expect(decode(Land.encode(result.success)).name).toBe(result.success.name)
    }
    expect(refused).toBeGreaterThan(300)
  })
})

describe("a land from an image", () => {
  const options: Land.Drawn = { heights: [-20, 140], cell: 2 }
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  function png(head: { width: number; height: number; depth?: number; kind?: number; lace?: number }, rows: Uint8Array, more: readonly [string, Uint8Array][] = []) {
    const { width, height, depth = 16, kind = 0, lace = 0 } = head, start = Buffer.alloc(13)
    start.writeUInt32BE(width, 0)
    start.writeUInt32BE(height, 4)
    start.set([depth, kind, 0, 0, lace], 8)
    const chunk = ([name, data]: readonly [string, Uint8Array]) => {
      const body = Buffer.concat([Buffer.from(name, "latin1"), data]), out = Buffer.alloc(body.length + 8)
      out.writeUInt32BE(data.length, 0)
      out.set(body, 4)
      out.writeUInt32BE(crc32(body), body.length + 4)
      return out
    }
    const packed = deflateSync(rows), half = packed.length >> 1
    // Programs split the pixels into as many chunks as they like.
    const chunks: (readonly [string, Uint8Array])[] = [["IHDR", start], ...more, ["IDAT", packed.subarray(0, half)], ["IDAT", packed.subarray(half)], ["IEND", Buffer.alloc(0)]]
    return Buffer.concat([Uint8Array.from(signature), ...chunks.map(chunk)])
  }
  /** Rows of 16-bit values, each with the filter that `kind` gives for it. */
  function rows(values: readonly (readonly number[])[], step: number, kind: (row: number) => number) {
    const plain = values.map(row => Buffer.concat(row.map(value => Buffer.from([value >> 8, value & 255]))))
    return Buffer.concat(plain.map((row, j) => {
      const filter = kind(j), up = plain[j - 1]
      return Buffer.from([filter, ...row.map((byte, i) => {
        const a = row[i - step] ?? 0, b = up?.[i] ?? 0, c = up?.[i - step] ?? 0, p = a + b - c
        const nearest = [a, b, c].reduce((best, one) => Math.abs(p - one) < Math.abs(p - best) ? one : best)
        return byte - [0, a, b, a + b >> 1, nearest][filter]!
      })])
    }))
  }
  const why = async (bytes: Uint8Array, more: Partial<Land.Drawn> = {}) => {
    const error = await load(Land.image("/valley.png", { ...options, ...more }), bytes).then(() => undefined, (error: Asset.LoadError) => error)
    expect(error).toMatchObject({ _tag: "AssetLoadError", stage: "decode", url: "/valley.png" })
    return (error!.cause as Error).message
  }

  it("has a corner for each pixel, black at the first height and white at the second", async () => {
    const land = await load(Land.image("/valley.png", { ...options, at: { x: 100, z: 0 } }), drawn)
    expect([land.min, land.max, land.cell]).toEqual([{ x: 98, z: -1 }, { x: 102, z: 1 }, 2])
    const heights = [-1, 1].map(z => [98, 100, 102].map(x => heightAt(land, x, z) as number))
    expect(heights.map(row => row.map(Math.round))).toEqual([[-20, 12, 44], [76, 108, 140]])
  })

  it("keeps the options that it was given, whatever becomes of them while the file loads", async () => {
    const heights: [number, number] = [-20, 140], at = { x: 0, z: 0 }, ref = Land.image("/valley.png", { heights, at })
    heights[1] = 1e7
    at.x = 500
    const land = await load(ref, drawn)
    expect([land.min.x, Math.round(heightAt(land, 1, 0.5) as number)]).toEqual([-1, 140])
  })

  it("undoes each way that a PNG packs its rows, and has a hole where it is clear", async () => {
    let r = 3
    const next = () => (r = Math.imul(r, 1664525) + 1013904223 >>> 0) >>> 16
    const values = Array.from({ length: 21 }, () => Array.from({ length: 9 }, next)), scale: Land.Drawn = { heights: [0, 65535], cell: 4 }
    const check = (land: Land.Land, hole: (value: number) => boolean) => values.forEach((row, j) => row.forEach((value, i) => {
      const height = heightAt(land, land.min.x + i * 4, land.min.z + j * 4)
      if (hole(value)) expect(height).toBe("Hole")
      else if (height !== "Hole") expect(Math.abs(height as number - value)).toBeLessThan(1e-3)
    }))
    const size = { width: 9, height: 21 }
    for (const kind of [0, 1, 2, 3, 4]) check(await load(Land.image("/a.png", scale), png(size, rows(values, 2, () => kind))), () => false)
    check(await load(Land.image("/a.png", scale), png(size, rows(values, 2, j => j % 5))), () => false)
    const one = values[4]![4]!
    check(await load(Land.image("/a.png", scale), png(size, rows(values, 2, j => j % 5), [["tRNS", Buffer.from([one >> 8, one & 255])]])), value => value === one)
    const clear = values.map(row => row.flatMap(value => [value, value === one ? 0 : 65535]))
    check(await load(Land.image("/a.png", scale), png({ ...size, kind: 4 }, rows(clear, 4, j => j % 5))), value => value === one)
  })

  it("says what kind of file it needs", async () => {
    const size = { width: 3, height: 2 }, plain = rows([[1, 2, 3], [4, 5, 6]], 2, () => 0)
    expect(await why(new TextEncoder().encode("<!doctype html><title>Not found</title>"))).toBe("/valley.png: expected a PNG")
    expect(await why(png({ ...size, depth: 8 }, plain)))
      .toBe("/valley.png: expected grey with 16 bits a pixel, found 8. With 8 bits, land has steps of 0.63 between -20 and 140")
    for (const kind of [2, 3, 6]) expect(await why(png({ ...size, kind }, plain))).toBe("/valley.png: expected grey with 16 bits a pixel, found colors")
    expect(await why(png({ ...size, lace: 1 }, plain))).toBe("/valley.png: expected a PNG without interlacing")
    expect(await why(png({ width: 5000, height: 2 }, plain))).toBe("/valley.png: Expected 1 to 4096 cells along x, found 4999")
    expect(await why(png({ width: 3, height: 1 }, plain))).toBe("/valley.png: Expected 1 to 4096 cells along z, found 0")
  })

  it("finds damage", async () => {
    const size = { width: 3, height: 2 }, plain = rows([[1, 2, 3], [4, 5, 6]], 2, () => 0), whole = png(size, plain)
    expect(await why(whole.subarray(0, 50))).toBe("/valley.png: the file ends early")
    expect(await why(whole.subarray(0, -12))).toBe("/valley.png: the file ends early")
    expect(await why(png(size, plain.subarray(0, -1)))).toBe("/valley.png: the file has fewer pixels than its size says")
    expect(await why(png(size, Buffer.alloc(1e6)))).toBe("/valley.png: the file has more pixels than its size says")
    expect(await why(png(size, rows([[1, 2, 3], [4, 5, 6]], 2, () => 0).fill(9)))).toBe("/valley.png: the pixels are damaged")
    const broken = Buffer.from(whole)
    broken.fill(0xff, 43, 47)
    expect(await why(broken)).toBe("/valley.png: the pixels are damaged")
  })

  it("refuses options before it loads anything", () => {
    const image = (more: Partial<Land.Drawn>) => () => Land.image("/valley.png", { ...options, ...more })
    expect(image({ heights: [140, -20] })).toThrow("Expected `heights` to go from low to high, found 140 to -20")
    expect(image({ heights: [0, Infinity] })).toThrow("Expected `heights` within 262143.9998779297 of 0, found 0 to Infinity")
    expect(image({ cell: 0 })).toThrow("Expected `cell` to be a finite distance above 0")
    expect(image({ at: { x: Number.NaN, z: 0 } })).toThrow("Expected `at` to have finite `x` and `z`")
    expect(image({ sha256: "abc" })).toThrow("Expected a SHA-256 hex digest")
    expect(image({ sha256: "0".repeat(64) })().source.sha256).toBe("0".repeat(64))
  })
})
