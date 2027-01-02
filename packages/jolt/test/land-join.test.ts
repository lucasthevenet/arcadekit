/** Players who come to a room whose land has craters: they get the tiles that changed, in the packets of any other geometry. */
import { Effect, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { Input, Message, Node, Node3D, Player } from "arcadekit"
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Room } from "arcadekit/server"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { kb, kindOf, total, type Trip, visits } from "../../arcadekit/test/visits.ts"

/** Craters one after the other, over a square with this side around the origin. The same number is the same place. */
class Shelling extends Message.authority("Shelling", { from: Schema.Int, count: Schema.Int, side: Schema.Finite }) {}
class Put extends Message.authority("Put", { x: Schema.Finite, z: Schema.Finite }) {}
const spot = (n: number, side: number) => ({ x: ((n * 0.618034) % 1 - 0.5) * side, z: ((n * 0.754878) % 1 - 0.5) * side })
const key = "~arcadekit/Geometry"
const isChanged = Schema.is(Schema.Struct({ at: Schema.Array(Schema.Int), [key]: Schema.Array(Schema.String) }))
const Pad = Input.actions("Pad", { Go: Input.button() })

class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.gen(function*() {
    const place = yield* Node3D.place({ x: 0, y: 0, z: 0 })
    yield* Node.connect(Node.told(Put), ({ x, z }) => place.update(at => ({ ...at, x, z })))
  })
}) {}
class Crate extends Node.Service<Crate>()("Crate", {
  make: ({ x, z }: { readonly x: number; readonly z: number }) => Body3D.make(Body.dynamic({ shape: Shape.box(1, 1, 1) }), { x, y: 9, z })
}) {}
/** Every machine makes the land of its own. */
const front = (side: number) => Node.simulation(Node.Service<{ readonly Front: true }>()("Front", {
  make: () => Effect.gen(function*() {
    yield* Land.add("Land", Land.make({ width: side, depth: side, height: (x, z) => 4 * Noise.simplex(7, { size: 60, octaves: 2 }, x, z) }))
    yield* Player.each("Walkers", Walker)
    for (let i = 0; i < 6; i++) yield* Crate.add(`Crate${i}`, spot(i, 40))
    yield* Node.connect(Node.told(Shelling), ({ from, count, side }) => Effect.forEach(
      Array.from({ length: count }, (_, i) => spot(from + i, side)),
      at => Land.change({ ...at, radius: 3 }, (now, { distance }) => now === undefined ? now : now - 0.6 * (1 - distance / 3)), { discard: true }))
  })
}), { input: [Pad], accepts: [Shelling, Put], players: 4 })

/** What a match has changed in its land, as its save says it. */
const changesIn = (json: unknown): { readonly at: readonly number[]; readonly names: readonly string[] } => {
  const seen: { at: readonly number[]; names: readonly string[] }[] = []
  JSON.stringify(json, (_, value: unknown) => {
    if (isChanged(value)) seen.push({ at: value.at, names: value[key] })
    return value
  })
  return seen[0]!
}
/** The numbers of the tiles that some craters touch, on a land with this side. */
const tilesUnder = (places: readonly { readonly x: number; readonly z: number }[], side: number) => {
  const across = Math.floor(side / 32) + 1, all = new Set<number>()
  // Every corner inside a crater gets lower.
  for (const { x, z } of places) for (let i = Math.ceil(x - 3); i <= x + 3; i++) for (let j = Math.ceil(z - 3); j <= z + 3; j++) {
    if (Math.hypot(i - x, j - z) < 3) all.add(Math.floor((j + side / 2) / 32) * across + Math.floor((i + side / 2) / 32))
  }
  return all
}
const spots = (from: number, count: number, side: number) => Array.from({ length: count }, (_, i) => spot(from + i, side))

const opened = (side: number) => Effect.gen(function*() {
  const room = yield* Room.open(front(side), { name: "valley", seed: 7, grace: 5 })
  const pages = visits(front(side), room, [{ controls: [Input.bind(Pad, { Go: [Input.key("KeyG")] })] }], Jolt3D.layer)
  return { ...pages, shell: (from: number, count: number, wide: number) => room.tell(new Shelling({ from, count, side: wide })), put: (x: number, z: number) => room.tell(new Put({ x, z })) }
})
const solver = <A, E, R>(test: Effect.Effect<A, E, R>) => test.pipe(Effect.provide(Jolt3D.layer))

it.effect("sends whoever joins the tiles that changed, whatever the size of the land and however many craters there are", () => solver(Effect.gen(function*() {
  const sizes = []
  for (const [side, craters] of [[512, 500], [2048, 500], [512, 5000]] as const) {
    const { visit, beat, arrived, same, shell } = yield* opened(side), starts: number[] = []
    for (let from = 0; from < craters; from += 500) {
      yield* shell(from, 500, 300)
      yield* beat()
    }
    const ada = yield* visit({ name: "ada", spoil: packet => (kindOf(packet) === "Start" && starts.push(packet.length), packet) })
    yield* arrived(ada)
    const [trip] = ada.trips as [Trip]
    // The rest of the match goes on, and the hash of each checked commit has to be right as well.
    yield* shell(9000, 20, 300)
    yield* beat(130)
    yield* same(ada)
    expect(trip.names).toHaveLength(tilesUnder(spots(0, craters, 300), side).size)
    expect(trip.told.filter(kind => kind === "Parts" || kind === "Start")).toEqual([...trip.packets.map(() => "Parts"), "Start"])
    sizes.push({ bytes: total(trip), start: starts[0]! })
  }
  const [small, large, many] = sizes as [typeof sizes[0], typeof sizes[0], typeof sizes[0]]
  expect(large.bytes).toBe(small.bytes)
  expect(small.bytes).toBeLessThan(150_000)
  // The same tiles are only harder to pack.
  expect(many.bytes).toBeLessThan(small.bytes * 1.2)
  // The start has numbers and names, and no heights.
  for (const { start } of sizes) expect(start).toBeLessThan(10_000)
  // Three lands and a match on each, one of them with four million corners, are seconds of work on any machine.
})), 30_000)

it.effect("goes on with the craters while somebody loads, and sends whoever comes back only what changed since", () => solver(Effect.gen(function*() {
  const { visit, beat, arrived, halfway, same, shell } = yield* opened(1024)
  yield* shell(0, 900, 900)
  yield* beat()
  const bo = yield* visit({ name: "bo", network: { latency: 6 } }), trip = () => bo.trips.at(-1)!
  yield* halfway(bo, 100 * kb)
  // One of these tiles has gone to him already, so it goes once more.
  yield* shell(0, 40, 900)
  yield* arrived(bo)
  yield* beat(20)
  yield* same(bo)
  const had = new Set(trip().names)
  yield* bo.leave
  yield* beat(2)
  yield* shell(2000, 5, 200)
  yield* beat()
  yield* bo.come()
  yield* arrived(bo)
  expect(trip().names).toHaveLength(tilesUnder(spots(2000, 5, 200), 1024).size)
  expect(trip().names.some(name => had.has(name))).toBe(false)
  yield* beat(20)
  yield* same(bo)
  // Without a change nothing goes at all.
  yield* bo.leave
  yield* beat(2)
  yield* bo.come()
  yield* arrived(bo)
  expect(trip().packets).toEqual([])
})))

it.effect("sends the tiles around the player of somebody who comes back first", () => solver(Effect.gen(function*() {
  const { visit, beat, arrived, put, shell } = yield* opened(1024), ada = yield* visit({ name: "ada" })
  yield* arrived(ada)
  yield* put(300, -300)
  yield* beat(4)
  yield* ada.close
  yield* shell(0, 900, 900)
  yield* beat(2)
  const again = yield* visit({ name: "ada" })
  yield* arrived(again)
  yield* beat(10)
  const save = JSON.parse((yield* again.save)!) as { readonly tree: unknown }
  const { at, names } = changesIn(save.tree), away = again.trips[0]!.names.map(name => {
    const tile = at[names.indexOf(name)]!, x = tile % 33 * 32 - 512, z = Math.floor(tile / 33) * 32 - 512
    return Math.hypot(Math.max(x - 300, 0, 300 - x - 32), Math.max(z + 300, 0, -300 - z - 32))
  })
  expect(away.length).toBeGreaterThan(500)
  // The ground is up to a few metres above or below the player.
  away.reduce((before, now) => (expect(now).toBeGreaterThan(before - 6), Math.max(before, now)), 0)
  expect(away.slice(0, 9).every(far => far < 60)).toBe(true)
})))

it.effect("refuses a page that says it has a tile and has it not, by the name of the tile", () => solver(Effect.gen(function*() {
  const { visit, beat, arrived, same, shell } = yield* opened(512)
  yield* shell(3, 1, 40)
  yield* beat()
  const ada = yield* visit({ name: "ada" })
  yield* arrived(ada)
  const [name] = ada.trips[0]!.names
  expect(name).toMatch(/^t:.{22}$/)
  const bo = yield* visit({ name: "bo", greets: said => ({ ...said, holds: [name] }) })
  yield* beat(10)
  expect(yield* bo.link).toMatchObject({
    status: "refused", reason: "geometry", detail: `The geometry ${name} is missing. It did not come along, and no \`make\` gives it`
  })
  yield* same(ada)
})))
