import { describe, expect, it } from "vitest"
import { boneIndex, bones } from "../src/world/rider/bones.ts"
import { open } from "../src/world/rider/outfit.ts"
import file from "../src/world/rider/rider.bin?url&inline"
import { pack } from "../src/world/riders.ts"

// The data of the riders, as the shader gets it.

const outfit = await open(await (await fetch(file)).arrayBuffer())
const { points, owners, shares, places, stuff, near, cloth } = outfit
const traits = new Uint8Array(pack(outfit).buffer)
const each = Array.from({ length: points }, (_, v) => v)
const grows = (v: number) => traits[v * 32 + 26]!
const thins = (v: number) => traits[v * 32 + 27]!
const share = (v: number, held: (bone: number) => boolean) =>
  [0, 1, 2, 3].reduce((sum, i) => sum + (held(owners[v * 4 + i]!) ? shares[v * 4 + i]! : 0), 0) / 255

describe("the riders' data", () => {
  it("names the bone with the greatest share first, because the blend of the others is signed by it", () => {
    for (const v of each) expect(shares[v * 4]).toBe(Math.max(...shares.subarray(v * 4, v * 4 + 4)))
  })

  it("leaves the board as it is for a taller, thinner body", () => {
    const board = each.filter(v => share(v, bone => bone >= boneIndex.deck) > 0)
    expect(board.length).toBeGreaterThan(1000)
    for (const v of board) expect([grows(v), thins(v)]).toEqual([0, 0])
    for (const v of each) if (share(v, bone => bone >= boneIndex.deck) === 0) expect(grows(v)).toBe(255)
  })

  it("does not thin hands, shoes and the head, but thins the shirt", () => {
    const firm = each.filter(v => share(v, bone => /^(head|hand|fingers|foot|toes)/.test(bones[bone]!)) === 1)
    expect(firm.length).toBeGreaterThan(5000)
    for (const v of firm) expect(thins(v)).toBe(0)
    const shirt = each.filter(v => stuff[v] === 0)
    expect(shirt.reduce((sum, v) => sum + thins(v), 0) / shirt.length).toBeGreaterThan(200)
  })

  it("has a whole face below the helmet", () => {
    const key = (v: number) => [0, 1, 2].map(axis => Math.round(places[v * 3 + axis]! * 1e4)).join()
    const face = each
      .filter(v => stuff[v] === 2 && places[v * 3 + 1]! > 1.6)
      .map(v => places.subarray(v * 3, v * 3 + 3))
    expect(Math.min(...face.map(p => p[2]!))).toBeLessThan(-0.165)
    const uses = new Map<string, number[]>()
    for (let i = 0; i < near.length; i += 3) {
      if (stuff[near[i]!] !== 2) continue
      for (let k = 0; k < 3; k++) {
        const edge = [near[i + k]!, near[i + ((k + 1) % 3)]!]
        const name = edge.map(key).sort().join(" ")
        uses.set(name, [...(uses.get(name) ?? []), edge[0]!])
      }
    }
    const open = [...uses.values()].filter(ends => ends.length === 1).map(([v]) => places.subarray(v! * 3, v! * 3 + 3))
    const seen = open.filter(([x, y, z]) => {
      if (z! > -0.08 || y! < 1.6 || y! > 1.73 || Math.abs(x!) > 0.06) return false
      // The nose and the mouth end inside the head, behind the face.
      return !face.some(p => Math.abs(p[0]! - x!) < 0.007 && Math.abs(p[1]! - y!) < 0.007 && p[2]! < z! - 0.012)
    })
    expect(seen).toEqual([])
  })

  it("has a fold for every point of cloth in every pose", () => {
    expect(outfit.folds.length).toBe(cloth * outfit.poses.length)
    for (const pose of outfit.poses) expect(pose.turns.length).toBe(bones.length)
  })
})
