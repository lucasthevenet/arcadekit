/**
 * A machine that joins a match with more geometry than fits in the packet that starts it. Real pages sit at one end of slow
 * links and a real room at the other. `parts.test.ts` has the packets by themselves.
 */
import { Effect, Option, Schema } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Node, Node3D, Player } from "arcadekit"
import { Shape } from "arcadekit/physics/3d"
import { Room } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"
import { isParts } from "../dist/server/parts.js"
import { type Coming, kb, kindOf, type Page, total, type Trip, visits } from "./visits.ts"

const key = "~arcadekit/Geometry"
const grounds = new Map<string, Shape.Mesh>()
/** A piece of ground with twice as many triangles as this times itself. The same seed makes the same one. */
const ground = (cells: number, seed: number) => {
  const made = grounds.get(`${cells} ${seed}`)
  if (made) return made
  const vertices: number[] = [], triangles: number[] = [], row = cells + 1
  for (let z = 0; z <= cells; z++) for (let x = 0; x <= cells; x++) vertices.push(x / 10, Math.sin(x * seed + z * z) / 4, z / 10)
  for (let z = 0; z < cells; z++) for (let x = 0; x < cells; x++) {
    const at = z * row + x
    triangles.push(at, at + row, at + 1, at + 1, at + row, at + row + 1)
  }
  const mesh = Shape.mesh({ vertices, triangles })
  grounds.set(`${cells} ${seed}`, mesh)
  return mesh
}
const nameOf = (cells: number, seed: number) => ground(cells, seed)[key]
/** The bytes of such a ground: three numbers for a vertex, three for a triangle, and two for how many there are. */
const bytesOf = (cells: number) => 4 * (3 * (cells + 1) ** 2 + 6 * cells ** 2 + 2)

class Raise extends Message.authority("Raise", { cells: Schema.Int, seed: Schema.Int, x: Schema.Finite }) {}
class Level extends Message.authority("Level", { x: Schema.Finite }) {}
class Put extends Message.authority("Put", { player: Schema.String, x: Schema.Finite }) {}
const Pad = Input.actions("Valley", { Go: Input.button() })
const own = { controls: [Input.bind(Pad, { Go: [Input.key("KeyG")] })] } as const

class Hill extends Node.Service<Hill>()("Hill", {
  make: Effect.fnUntraced(function*({ shape, x }: { readonly shape: Shape.Mesh; readonly x: number }) {
    yield* Node3D.place({ x, y: 0, z: 0 })
    return { x, name: shape[key] }
  })
}) {}
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.gen(function*() {
    const { id } = yield* Player.Me, place = yield* Node3D.place({ x: 0, y: 0, z: 0 }), here = yield* Node.state(false)
    yield* Node.connect(Node.told(Put), ({ player, x }) => player === id ? place.update(at => ({ ...at, x })) : Effect.void)
    yield* Node.process(Effect.flatMap(Player.here, here.set))
    return { id, here: here.get }
  })
}) {}
class Valley extends Node.Service<Valley>()("Valley", {
  make: Effect.gen(function*() {
    const walkers = yield* Player.each("Walkers", Walker)
    const hills = yield* Node.group("Hills", Hill), age = yield* Node.state(0), log = yield* Node.state<readonly string[]>([])
    yield* Node.connect(Node.told(Raise), ({ cells, seed, x }) => Effect.asVoid(hills.spawn({ shape: ground(cells, seed), x })))
    yield* Node.connect(Node.told(Level), ({ x }) => hills.free(hill => hill.x === x))
    yield* Node.connect(Player.joined, ({ id }) => log.update(all => [...all, `+${id}`]))
    yield* Node.connect(Player.left, ({ id }) => log.update(all => [...all, `-${id}`]))
    yield* Node.process(age.update(n => n + 1))
    return {
      age: age.get, log: log.get, hills: Effect.map(hills.all, all => all.map(({ name }) => name)),
      /** Those with somebody at the controls. */
      here: Effect.flatMap(walkers.all, all => Effect.map(Effect.filter(all, ({ here }) => here), some => some.map(({ id }) => id)))
    }
  })
}) {}
const rules = { input: [Pad], accepts: [Raise, Level, Put], players: 2 } as const
const ValleyGame = Node.simulation(Valley, rules), ServerValley = Node.simulation(Valley, { ...rules, authority: "server" })

/** A room in a valley, and the pages that come and go. */
const valley = (options: Partial<Room.Options> = {}, game = ValleyGame) => Effect.gen(function*() {
  const room = yield* Room.open(game, { name: "valley", seed: 7, ...options }), all = visits(game, room, [own, own])
  const raise = (...all: readonly (readonly [cells: number, seed: number, x?: number])[]) => Effect.gen(function*() {
    for (const [cells, seed, x = seed * 100] of all) yield* room.tell(new Raise({ cells, seed, x }))
    yield* beat(10)
  })
  const { beat } = all
  return { ...all, room, raise, hills: room.read(game => game.hills), log: room.read(game => game.log), here: room.read(game => game.here), age: room.read(game => game.age) }
})
/** What the link of a page says while it loads. */
const loadingOf = (page: Page) => Effect.map(page.link, link => link.status === "connecting" ? link.loading : undefined)

const mb = (bytes: number) => (bytes / 1e6).toFixed(1)

it.effect("gets what does not fit in one packet in small ones, and its player comes with the start behind them", () => Effect.gen(function*() {
  const { visit, beat, arrived, raise, same, list, hills, log, age } = yield* valley()
  const ada = yield* visit({ name: "ada" })
  yield* arrived(ada)
  yield* raise([159, 1])
  const bo = yield* visit({ name: "bo" }), from = yield* age, seen: { readonly got: number; readonly of: number }[] = []
  yield* beat(4)
  // His place is taken from the first moment on, and only then is the match full.
  const cy = yield* visit({ name: "cy" })
  yield* beat(4)
  expect(yield* cy.link).toMatchObject({ status: "refused", reason: "full" })
  const [trip] = bo.trips as [Trip]
  for (let beats = 0; !trip.told.includes("Start"); beats++, yield* beat()) {
    expect(beats).toBeLessThan(100)
    const loading = yield* loadingOf(bo)
    if (loading) seen.push(loading)
    // The match goes on, and he is not in it.
    expect([yield* list, yield* log, yield* bo.tick, yield* bo.mine]).toEqual([["0:ada"], ["+0"], 0, []])
  }
  expect((yield* age) - from).toBeGreaterThan(10)
  const bytes = bytesOf(159), sizes = seen.map(({ got }) => got)
  expect(seen.every(({ of }) => of === bytes)).toBe(true)
  expect(new Set(sizes).size).toBeGreaterThan(2)
  expect(sizes).toEqual(sizes.toSorted((a, b) => a - b))
  yield* beat(10)
  expect(yield* bo.link).toEqual({ status: "live", room: "valley", member: "1" })
  expect([yield* list, yield* log]).toEqual([["0:ada", "1:bo"], ["+0", "+1"]])
  expect(total(trip)).toBe(bytes)
  expect(Math.max(...trip.packets.map(({ size }) => size))).toBeLessThan(17 * kb)
  // The start comes once, behind all of it, and nothing but parts comes ahead of it.
  expect(trip.told.lastIndexOf("Parts") + 1).toBe(trip.told.indexOf("Start"))
  expect(trip.told.filter(kind => kind === "Start")).toHaveLength(1)
  expect(new Set(trip.told.slice(0, trip.told.indexOf("Start")))).toEqual(new Set(["Parts"]))
  // From here on the hash of each checked commit has to be right as well.
  yield* beat(130)
  expect(yield* hills).toEqual([nameOf(159, 1)])
  yield* same(ada)
  yield* same(bo)
}))

it.effect("starts at once when nothing is missing, or little", () => Effect.gen(function*() {
  const { visit, arrived, raise, same, beat } = yield* valley({ fill: 2 })
  const plain = yield* visit({ playing: [] }), soon = yield* arrived(plain)
  yield* beat(3)
  expect(plain.trips[0]!.told).toEqual(["Start", ...plain.trips[0]!.told.slice(1).map(() => "Commit")])
  expect(plain.trips[0]!.said).toEqual(["Greet"])
  yield* raise([12, 1], [12, 2])
  const little = yield* visit({ playing: [] })
  expect(yield* arrived(little)).toBe(soon)
  expect(little.trips[0]!.told.slice(0, 3)).toEqual(["Parts", "Start", "Commit"])
  yield* same(little)
}))

it.effect("gets what the match has made meanwhile, and does without what it has dropped", () => Effect.gen(function*() {
  const { room, visit, beat, until, raise, same, hills } = yield* valley()
  yield* raise([150, 1])
  const bo = yield* visit({ name: "bo", network: { latency: 5 } })
  yield* beat(15)
  const before = yield* loadingOf(bo)
  expect(before).toEqual({ got: 256 * kb, of: bytesOf(150) })
  yield* room.tell(new Level({ x: 100 }))
  yield* raise([140, 2])
  let most = 0
  yield* until(Effect.map(bo.link, link => {
    if (link.status === "connecting") most = Math.max(most, link.loading!.of)
    return link.status === "live"
  }))
  const [trip] = bo.trips as [Trip]
  expect(trip.names).toEqual([nameOf(140, 2)])
  // The end of the first one was not sent any more.
  expect(total(trip)).toBeLessThan(bytesOf(150) + bytesOf(140))
  expect(most).toBe(total(trip))
  expect(yield* hills).toEqual([nameOf(140, 2)])
  yield* beat(10)
  yield* same(bo)
}))

it.effect("sends no more ahead of the answers than a window, and waits for a link that is slow to answer", () => Effect.gen(function*() {
  const { visit, beat, arrived, raise, same } = yield* valley()
  yield* raise([150, 1], [90, 2])
  // The answers overtake each other, as over WebRTC.
  const bo = yield* visit({ name: "bo", network: { latency: 20, upstream: { latency: 20, jitter: 15, reorder: true } } })
  yield* arrived(bo, 1000)
  expect(bo.trips[0]!.most).toBe(256 * kb)
  expect(total(bo.trips[0]!)).toBe(bytesOf(150) + bytesOf(90))
  yield* beat(100)
  yield* same(bo)
}))

describe("a page that comes back", () => {
  it.effect("gets only what it does not have from before", () => Effect.gen(function*() {
    const { visit, beat, arrived, raise, same } = yield* valley({ grace: 5 })
    yield* raise([80, 1], [90, 2])
    const bo = yield* visit({ name: "bo" }), trip = () => bo.trips.at(-1)!
    yield* arrived(bo)
    expect(trip().names).toHaveLength(2)
    yield* bo.cut
    yield* beat(2)
    expect(yield* bo.status).toBe("lost")
    yield* raise([70, 3])
    yield* bo.leave
    yield* bo.come()
    yield* arrived(bo)
    expect([trip().names, total(trip())]).toEqual([[nameOf(70, 3)], bytesOf(70)])
    yield* beat(10)
    yield* same(bo)
    // It is the same when the page leaves by itself.
    yield* bo.leave
    yield* beat(2)
    yield* bo.come()
    yield* arrived(bo)
    expect(trip().packets).toEqual([])
    yield* beat(10)
    yield* same(bo)
    // A match of another room begins without, and then the page has forgotten.
    yield* bo.leave
    yield* bo.come("hill")
    yield* beat(10)
    expect(yield* bo.link).toMatchObject({ status: "refused", reason: "closed" })
    yield* bo.leave
    yield* bo.come()
    yield* arrived(bo)
    expect(trip().names).toHaveLength(3)
  }))

  it.effect("goes on with the rest when it broke off halfway", () => Effect.gen(function*() {
    const { visit, beat, halfway, arrived, raise, same } = yield* valley()
    const all = [1, 2, 3, 4, 5].map(seed => [70, seed] as const)
    yield* raise(...all)
    const bo = yield* visit({ name: "bo", network: { latency: 4 } })
    yield* halfway(bo, 3 * bytesOf(70))
    const had = Math.floor((yield* loadingOf(bo))!.got / bytesOf(70))
    expect(had).toBeLessThan(5)
    const first = bo.trips[0]!.names.slice(0, had)
    yield* bo.cut
    yield* beat(2)
    yield* bo.leave
    yield* bo.come()
    yield* arrived(bo)
    const [, second] = bo.trips as [Trip, Trip]
    expect(total(second)).toBe((5 - had) * bytesOf(70))
    expect([...first, ...second.names].toSorted()).toEqual(all.map(([cells, seed]) => nameOf(cells, seed)).toSorted())
    yield* beat(10)
    yield* same(bo)
  }))
})

describe("a page that cannot get all of it", () => {
  const name = nameOf(100, 1), other = "A".repeat(22)
  const inBytes = (change: (packet: Uint8Array, count: number) => Uint8Array | undefined) => {
    let count = 0
    return (packet: Transport.Packet) => typeof packet === "string" ? packet : change(packet.slice(), ++count)
  }
  it.effect.each<[string, Coming, { readonly status: string; readonly reason: string; readonly detail?: string }]>([
    ["a byte of it is damaged", {
      spoil: inBytes((packet, count) => count === 2 ? packet.with(9000, packet[9000]! ^ 1) : packet)
    }, { status: "refused", reason: "geometry", detail: `The geometry ${name} arrived damaged` }],
    ["it has the name of another one", {
      spoil: inBytes(packet => {
        packet.set(new TextEncoder().encode(other), Buffer.from(packet).indexOf(name))
        return packet
      })
    }, { status: "refused", reason: "geometry", detail: `The geometry ${other} arrived damaged` }],
    ["the page said that it had it", { greets: said => ({ ...said, holds: [name] }) }, {
      status: "refused", reason: "geometry", detail: `The geometry ${name} is missing. It did not come along, and no \`make\` gives it`
    }],
    ["a piece of it is lost, which no link may do", { spoil: inBytes((packet, count) => count === 2 ? undefined : packet) },
      { status: "lost", reason: `TypeError: A piece of ${name} is missing` }]
  ])("hears why when %s, and nobody else does", ([, coming, why]) => Effect.gen(function*() {
    const { visit, beat, arrived, raise, same, list } = yield* valley()
    const ada = yield* visit({ name: "ada" })
    yield* arrived(ada)
    yield* raise([100, 1])
    const bo = yield* visit({ name: "bo", ...coming })
    yield* beat(20)
    expect(yield* bo.link).toMatchObject(why)
    yield* beat(10)
    expect([yield* ada.status, yield* list]).toEqual(["live", ["0:ada"]])
    yield* same(ada)
    // There is nothing wrong with the match, so the next one gets in.
    const cy = yield* visit({ name: "cy" })
    yield* arrived(cy)
    yield* same(cy)
  }))

  it.effect("waits for a link that still moves, and for ten seconds when nothing comes", () => Effect.gen(function*() {
    const { visit, beat, halfway, arrived, raise } = yield* valley(), all = bytesOf(260)
    const ada = yield* visit({ name: "ada" })
    yield* arrived(ada)
    yield* raise([260, 1])
    const bo = yield* visit({ name: "bo" })
    yield* halfway(bo)
    for (let i = 0; i < 4; i++) {
      yield* TestClock.adjust("9 seconds")
      yield* beat(6)
    }
    const { got } = (yield* loadingOf(bo))!
    expect(got).toBeLessThan(all)
    bo.trips[0]!.link.partition(true)
    yield* beat(3)
    yield* TestClock.adjust("9 seconds")
    expect(yield* bo.status).toBe("connecting")
    yield* TestClock.adjust("1 second")
    expect(yield* bo.link).toMatchObject({ status: "refused", reason: "geometry", detail: `${mb(got)} of ${mb(all)} MB arrived` })
    expect(yield* ada.status).toBe("live")
  }))

  it.effect("waits for as long as the start takes, once all parts are there", () => Effect.gen(function*() {
    const { visit, beat, raise } = yield* valley()
    yield* raise([100, 1])
    // A slow link takes a while to carry a large state in one packet.
    const bo = yield* visit({ name: "bo", spoil: packet => kindOf(packet) === "Parts" ? packet : undefined })
    yield* beat(20)
    yield* TestClock.adjust("1 minute")
    expect(yield* bo.link).toMatchObject({ status: "connecting", loading: { got: bytesOf(100), of: bytesOf(100) } })
  }))
})

describe("a place of somebody who is still on their way", () => {
  /** Something that takes many beats to get. */
  const large = [[159, 1], [159, 2]] as const

  it.effect("is that of a bot who stays as it is, until its new player comes with the start", () => Effect.gen(function*() {
    const { visit, beat, halfway, arrived, raise, same, list, log, here } = yield* valley({ fill: 2 })
    yield* raise(...large)
    const bo = yield* visit({ name: "bo" })
    yield* halfway(bo)
    expect([yield* list, yield* here]).toEqual([["0:bo?", "1:?"], []])
    // He changes his mind, and the match has not seen any of it.
    yield* bo.close
    yield* beat(3)
    expect([yield* list, yield* log]).toEqual([["0:?", "1:?"], ["+0", "+1"]])
    const [ada, cy] = [yield* visit({ name: "ada" }), yield* visit({ name: "cy" })]
    yield* arrived(ada)
    yield* arrived(cy)
    yield* beat(10)
    expect([yield* list, yield* log, yield* here]).toEqual([["0:ada", "1:cy"], ["+0", "+1"], ["0", "1"]])
    yield* same(ada)
  }))

  it.effect("is filled by a bot in their name when somebody else leaves", () => Effect.gen(function*() {
    const { visit, beat, halfway, arrived, raise, list, log } = yield* valley({ fill: 1 })
    const ada = yield* visit({ name: "ada" })
    yield* arrived(ada)
    yield* raise(...large)
    const bo = yield* visit({ name: "bo" })
    yield* halfway(bo)
    expect(yield* list).toEqual(["0:ada"])
    yield* ada.close
    yield* beat(3)
    expect(yield* list).toEqual(["1:bo?"])
    yield* arrived(bo)
    yield* beat(5)
    expect([yield* list, yield* log]).toEqual([["1:bo"], ["+0", "-0", "+1"]])
  }))

  it.effect("is free again when they leave, and is theirs when they come once more", () => Effect.gen(function*() {
    const { visit, beat, halfway, arrived, raise, same, list, log } = yield* valley()
    yield* raise(...large)
    const ada = yield* visit({ name: "ada" }), bo = yield* visit({ name: "bo" })
    yield* halfway(ada)
    // The same key on another machine, while the first one is still on its way.
    const phone = yield* visit({ name: "bo" })
    yield* beat(4)
    expect(yield* bo.link).toMatchObject({ status: "refused", reason: "closed", detail: "Somebody with the same key has joined since" })
    const cy = yield* visit({ name: "cy" })
    yield* beat(5)
    expect(yield* cy.link).toMatchObject({ status: "refused", reason: "full" })
    yield* ada.close
    yield* beat(2)
    const di = yield* visit({ name: "di" })
    yield* arrived(phone)
    yield* arrived(di)
    yield* beat(10)
    expect([yield* list, yield* log]).toEqual([["1:bo", "2:di"], ["+1", "+2"]])
    yield* same(phone)
    yield* same(di)
  }))

  it.effect("waits for them as long as the room says, also when they were in the match before", () => Effect.gen(function*() {
    const { visit, beat, halfway, arrived, raise, list, log } = yield* valley({ reserve: ["ada", null], grace: 1 })
    yield* raise(...large)
    const ada = yield* visit({ name: "ada" }), bo = yield* visit({ name: "bo" })
    yield* halfway(ada)
    expect(yield* list).toEqual(["0:ada?"])
    yield* ada.close
    yield* arrived(bo)
    yield* beat(5)
    expect(yield* list).toEqual(["0:ada?", "2:bo"])
    // It is a new page, so it gets all of it again. Its player is in the match all the time, and is not at the controls.
    yield* bo.close
    yield* beat(5)
    const again = yield* visit({ name: "bo" })
    yield* halfway(again)
    expect(yield* list).toEqual(["0:ada?", "2:bo?"])
    // Longer than the grace, which is for somebody without a link.
    yield* arrived(again)
    yield* beat(60)
    expect([yield* list, yield* log]).toEqual([["2:bo"], ["+0", "+2", "-0"]])
    yield* again.close
    yield* beat(70)
    expect(yield* list).toEqual([])
  }))

  it.effect("comes to somebody who waits for one, and is for each of the two at one machine", () => Effect.gen(function*() {
    const { visit, beat, halfway, arrived, raise, same, list, log } = yield* valley()
    yield* raise(...large)
    const two = yield* visit({ name: "two", playing: [0, 1], admission: { players: 2 } })
    const bo = yield* visit({ name: "bo", admission: { wait: true }, network: { latency: 8 } })
    yield* halfway(bo)
    expect(yield* list).toEqual([])
    yield* arrived(two)
    yield* beat(5)
    expect([yield* list, yield* two.mine]).toEqual([["0:two", "1:two"], ["0", "1"]])
    expect(yield* bo.status).toBe("connecting")
    yield* two.close
    yield* beat(2)
    expect(yield* list).toEqual([])
    yield* arrived(bo)
    yield* beat(20)
    expect([yield* list, yield* log]).toEqual([["2:bo"], ["+0", "+1", "-0", "-1", "+2"]])
    yield* same(bo)
  }))

  it.effect("is free when nothing arrives there for twenty seconds", () => Effect.gen(function*() {
    const { room, visit, beat, halfway, arrived, raise } = yield* valley()
    yield* raise(...large)
    const two = yield* visit({ name: "two", playing: [0, 1], admission: { players: 2 } }), { link } = (yield* halfway(two), two.trips[0]!)
    link.partition(true)
    const refused = Effect.gen(function*() {
      const page = yield* visit()
      yield* beat(6)
      return (yield* page.link).reason
    })
    expect(yield* refused).toBe("full")
    for (let i = 0; i < 1180; i++) yield* room.advance
    expect([yield* refused, link.closed]).toEqual(["full", false])
    yield* beat(10)
    expect(link.closed).toBe(true)
    yield* arrived(yield* visit())
  }))

  it.effect("is told of the pause that holds when they come, and goes on with the others", () => Effect.gen(function*() {
    const { visit, beat, halfway, arrived, raise, same, log, age } = yield* valley({ pause: { seconds: 10 } })
    yield* raise(...large)
    const ada = yield* visit({ name: "ada" })
    yield* arrived(ada)
    const bo = yield* visit({ name: "bo" })
    yield* halfway(bo)
    ada.wishes.frozen = true
    yield* arrived(bo)
    const still = yield* age
    yield* beat(10)
    expect([yield* age, yield* log, yield* bo.tick]).toEqual([still, ["+0"], yield* ada.tick])
    expect(yield* bo.link).toMatchObject({ status: "live", paused: { by: "0" } })
    ada.wishes.frozen = false
    yield* beat(20)
    expect([(yield* age) > still, yield* log]).toEqual([true, ["+0", "+1"]])
    expect(yield* bo.link).toEqual({ status: "live", room: "valley", member: "1" })
    yield* same(bo)
  }))

  it.effect("is saved only when they were in the match", () => Effect.gen(function*() {
    const { room, visit, beat, halfway, arrived, raise } = yield* valley({ grace: 5 })
    const ada = yield* visit({ name: "ada" })
    yield* arrived(ada)
    yield* raise(...large)
    const again = Effect.gen(function*() {
      const later = yield* valley({ resume: yield* room.save, grace: 5 })
      yield* later.beat()
      return yield* later.list
    })
    const bo = yield* visit({ name: "bo" })
    yield* halfway(bo)
    expect(yield* again).toEqual(["0:ada?"])
    yield* arrived(bo)
    yield* beat(10)
    yield* bo.close
    yield* halfway(yield* visit({ name: "bo" }))
    expect(yield* again).toEqual(["0:ada?", "1:bo?"])
  }))
})

it.effect("gets what is nearest to its players first, and goes by the names where they are not in the match yet", () => Effect.gen(function*() {
  const { room, visit, beat, arrived, raise } = yield* valley({ grace: 5 })
  // The first ground is in two places. The seventh is farther than the sixth, and reaches farther.
  yield* raise([60, 1, 209], [60, 1, 0], [60, 2, 300], [60, 3, 100], [60, 4, 197], [60, 5, -390], [60, 6, 230], [100, 7, 234])
  const all = [1, 2, 3, 4, 5, 6].map(seed => nameOf(60, seed)), wide = nameOf(100, 7)
  const coming = { name: "two", playing: [0, 1], admission: { players: 2 } }, first = yield* visit(coming)
  yield* arrived(first)
  expect(first.trips[0]!.names).toEqual([...all, wide].toSorted())
  yield* beat(5)
  yield* room.tell(new Put({ player: "0", x: 210 }))
  yield* room.tell(new Put({ player: "1", x: -400 }))
  yield* beat(10)
  yield* first.close
  const page = yield* visit(coming)
  yield* arrived(page)
  expect(page.trips[0]!.names).toEqual([all[0], all[4], all[3], wide, all[5], all[1], all[2]])
}))

describe("a page of a game with server authority", () => {
  const served = valley({ seed: "ab".repeat(16) as never }, ServerValley)
  /** The names of the hills on a page. It cannot say so before it had one. */
  const hillsOf = (page: Page) => page.read(root => Effect.catchCause(root.hills as Effect.Effect<readonly string[]>, () => Effect.succeed([])))
  const liveLoading = (page: Page) => Effect.map(page.link, link => link.status === "live" ? link.loading : undefined)

  it.effect("gets a mesh while it plays, says how far that is, and gets no more than it lacks when it comes back", () => Effect.gen(function*() {
    const { visit, beat, until, arrived, raise } = yield* served, bo = yield* visit({ name: "bo" }), names = [1, 2, 3].map(seed => nameOf(70, seed))
    yield* arrived(bo)
    expect(yield* bo.link).toEqual({ status: "live", room: "valley", member: "0" })
    const [first] = bo.trips as [Trip], from = yield* bo.tick
    yield* raise([70, 1], [70, 2], [70, 3])
    expect((yield* liveLoading(bo))!.of).toBe(3 * bytesOf(70))
    yield* until(Effect.map(liveLoading(bo), loading => loading!.got >= bytesOf(70)))
    // The match went on meanwhile. Which hills there are is not confirmed before all of them are here.
    expect(yield* bo.read(root => root.hills)).toBeUndefined()
    expect(yield* bo.tick).toBeGreaterThan(from + 10)
    const had = first.names.slice()
    yield* bo.cut
    yield* beat(2)
    yield* bo.leave
    yield* bo.come()
    yield* arrived(bo)
    yield* until(Effect.map(hillsOf(bo), hills => hills.length === 3))
    expect(yield* hillsOf(bo)).toEqual(names)
    const [, second] = bo.trips as [Trip, Trip]
    expect(second.names.length).toBeLessThan(3)
    expect(new Set([...had, ...second.names])).toEqual(new Set(names))
    expect(total(second)).toBe(second.names.length * bytesOf(70))
    expect(yield* liveLoading(bo)).toBeUndefined()
  }))

  const sizeOf = (mesh: Shape.Mesh) => Shape.read(mesh).triangles.length
  /** A mesh that is another one each time, with a number that changes together with it. */
  class Sheet extends Node.Service<Sheet>()("Sheet", {
    make: Effect.gen(function*() {
      const mesh = yield* Node.state(ground(2, 1)), edition = yield* Node.state(1)
      yield* Node.connect(Node.told(Raise), ({ cells, seed }) => Effect.andThen(mesh.set(ground(cells, seed)), edition.update(n => n + 1)))
      return { mesh: mesh.get, edition: edition.get }
    })
  }) {}
  class Atlas extends Node.Service<Atlas>()("Atlas", {
    make: Effect.gen(function*() {
      const walkers = yield* Player.each("Walkers", Walker), sheets = yield* Node.group("Sheets", Sheet), hills = yield* Node.group("Hills", Hill)
      yield* sheets.spawn()
      yield* Node.connect(Node.told(Raise), ({ cells, seed, x }) => Effect.asVoid(hills.spawn({ shape: ground(cells, seed), x })))
      const none = Effect.succeed([]), sheet = Effect.map(sheets.all, all => all[0]!)
      return {
        age: Node.tick, log: none, hills: Effect.map(hills.all, all => all.map(({ name }) => name)), here: Effect.map(walkers.all, all => all.map(({ id }) => id)),
        sheet: Effect.flatMap(sheet, ({ mesh, edition }) => Effect.all([Effect.map(mesh, sizeOf), edition]))
      }
    })
  }) {}
  const atlas = valley({}, Node.simulation(Atlas, { ...rules, authority: "server", shows: { model: Schema.Tuple([Schema.Int, Schema.Int]), read: ({ sheet }: any) => sheet } }) as never)
  /** It reads the triangles itself, as a renderer does: in a process, and when somebody asks. */
  class SheetView extends Node.Service<SheetView>()("SheetView", {
    make: ({ mesh, edition }: Node.Observed<typeof Sheet>) => Effect.gen(function*() {
      const last = yield* Node.state(0), size = Effect.map(mesh, sizeOf)
      yield* Node.process(Effect.flatMap(size, last.set))
      return { last: last.get, size, edition, sure: Node.confirmed(Effect.all([size, edition])) }
    })
  }) {}
  class Flag extends Node.Service<Flag>()("Flag", { make: (name: Node.Reading<string>) => Effect.succeed({ name }) }) {}
  class AtlasView extends Node.Service<AtlasView>()("AtlasView", {
    make: ({ hills }: Node.Observed<typeof Atlas>) => Effect.as(Node.each("Flags", Flag, hills, name => name), { flags: Effect.map(Node.all(Flag), all => all.length) })
  }) {}
  const draws = (match: any) => Effect.gen(function*() {
    yield* Node.follow(Sheet, SheetView, { in: match })
    yield* Node.follow(Atlas, AtlasView, { in: match })
    return Effect.gen(function*() {
      const [sheet, atlas] = [(yield* Node.all(SheetView))[0], (yield* Node.all(AtlasView))[0]]
      return sheet && atlas && { drawn: [yield* sheet.last, yield* sheet.size, yield* sheet.edition], flags: yield* atlas.flags, sure: yield* sheet.sure, model: Option.getOrUndefined(yield* match.model) }
    })
  })
  // Who plays nobody has one picture for what is drawn and for what is confirmed.
  for (const [who, playing] of [["a player", [0]], ["somebody who only watches", []]] as const) {
    it.effect(`draws for ${who} what was there while a mesh is on its way, and confirms nothing of it`, () => Effect.gen(function*() {
      const { visit, beat, until, arrived, raise } = yield* atlas, page = yield* visit({ name: "bo", playing, draws }), seen: unknown[] = []
      const look = Effect.gen(function*() {
        const { drawn, flags, sure, model } = yield* page.drawn(what => what), now = { drawn, flags, confirmed: [sure, yield* page.read(root => root.sheet), model] }
        if (JSON.stringify(seen.at(-1)) !== JSON.stringify(now)) seen.push(now)
      })
      yield* arrived(page)
      yield* beat(5)
      yield* look
      yield* raise([70, 1])
      yield* until(Effect.andThen(look, Effect.map(liveLoading(page), loading => loading === undefined)))
      yield* beat(5)
      yield* look
      const [small, large] = [sizeOf(ground(2, 1)), sizeOf(ground(70, 1))]
      expect(seen).toEqual([
        { drawn: [small, small, 1], flags: 0, confirmed: [[small, 1], [small, 1], [small, 1]] },
        { drawn: [small, small, 2], flags: 0, confirmed: [undefined, undefined, undefined] },
        { drawn: [large, large, 2], flags: 1, confirmed: [[large, 2], [large, 2], [large, 2]] }
      ])
    }))
  }

  class Tower extends Node.Service<Tower>()("Tower", {
    make: (_: { readonly shape: Shape.Mesh }) => Effect.andThen(Node3D.place({ x: 4, y: 0, z: 0 }), Effect.map(Node.self, self => ({ self })))
  }) {}
  class Lookout extends Node.Service<Lookout>()("Lookout", {
    make: Effect.gen(function*() {
      const walkers = yield* Player.each("Walkers", Walker), towers = yield* Node.group("Towers", Tower), last = yield* Node.state<Node.Ref | null>(null)
      yield* Node.connect(Node.told(Raise), ({ cells, seed }) => Effect.gen(function*() {
        yield* last.set((yield* towers.spawn({ shape: ground(cells, seed) })).self)
      }))
      const none = Effect.succeed([])
      return { age: Node.tick, log: none, hills: none, here: Effect.map(walkers.all, all => all.map(({ id }) => id)), last: last.get }
    })
  }) {}
  class LookoutView extends Node.Service<LookoutView>()("LookoutView", {
    make: ({ last }: Node.Observed<typeof Lookout>) => Effect.gen(function*() {
      const seen = yield* Node.state<readonly unknown[]>([])
      const x: Effect.Effect<unknown, never, Node.Current> = Effect.gen(function*() {
        const ref = yield* last
        return ref && ((yield* Node3D.poseOf(ref))?.x ?? "gone")
      })
      yield* Node.process(Effect.flatMap(Effect.all([x, Node.confirmed(x)]), now =>
        seen.update(all => JSON.stringify(all.at(-1)) === JSON.stringify(now) ? all : [...all, now])))
      return { seen: seen.get }
    })
  }) {}
  it.effect("does not confirm that a node is gone which it waits for", () => Effect.gen(function*() {
    const { visit, beat, until, arrived, raise } = yield* valley({}, Node.simulation(Lookout, { ...rules, authority: "server" }) as never)
    const page = yield* visit({
      name: "bo", draws: (match: any) => Effect.as(Node.follow(Lookout, LookoutView, { in: match }), Effect.flatMap(Node.all(LookoutView), ([view]) => view?.seen ?? Effect.succeed([])))
    })
    yield* arrived(page)
    yield* beat(5)
    yield* raise([70, 1])
    yield* until(Effect.map(liveLoading(page), loading => loading === undefined))
    yield* beat(5)
    // What is drawn, and what is confirmed.
    expect(yield* page.drawn(seen => seen)).toEqual([[null, null], ["gone", undefined], [4, 4]])
  }))

  /** A game that names a mesh itself, so a page has nothing to show before it has that. */
  class Basin extends Node.Service<Basin>()("Basin", {
    make: Effect.gen(function*() {
      const walkers = yield* Player.each("Walkers", Walker), floor = yield* Node.state<Shape.Mesh | null>(null)
      yield* Node.connect(Node.told(Raise), ({ cells, seed }) => floor.set(ground(cells, seed)))
      const none = Effect.succeed([])
      return { age: Node.tick, log: none, hills: none, here: Effect.map(walkers.all, all => all.map(({ id }) => id)) }
    })
  }) {}
  const basin = valley({}, Node.simulation(Basin, { ...rules, players: 1, authority: "server" }) as never)
  /** Somebody who got some of the mesh, and then their link brings nothing any more. */
  const stuck = Effect.gen(function*() {
    const all = yield* basin
    yield* all.raise([260, 1])
    const bo = yield* all.visit({ name: "bo" })
    yield* all.halfway(bo)
    for (let i = 0; i < 3; i++) {
      yield* TestClock.adjust("9 seconds")
      yield* all.beat(6)
    }
    expect((yield* loadingOf(bo))!.got).toBeGreaterThan(0)
    bo.trips[0]!.link.partition(true)
    return { ...all, bo }
  })

  it.effect("waits ten seconds for geometry without which it has nothing to show, when nothing comes", () => Effect.gen(function*() {
    const { bo, beat } = yield* stuck
    yield* beat(3)
    yield* TestClock.adjust("9 seconds")
    expect(yield* bo.status).toBe("connecting")
    const { got } = (yield* loadingOf(bo))!
    yield* TestClock.adjust("1 second")
    expect(yield* bo.link).toMatchObject({ status: "refused", reason: "geometry", detail: `${mb(got)} of ${mb(bytesOf(260))} MB arrived` })
  }))

  it.effect("keeps no place when nothing arrives there for twenty seconds", () => Effect.gen(function*() {
    const { bo, room, beat, visit, arrived } = yield* stuck, [{ link }] = bo.trips as [Trip]
    for (let i = 0; i < 1180; i++) yield* room.advance
    expect(link.closed).toBe(false)
    yield* beat(30)
    expect(link.closed).toBe(true)
    yield* arrived(yield* visit({ name: "cy" }))
  }))

  it.effect("hears why when a part is damaged, and nobody else does", () => Effect.gen(function*() {
    let count = 0
    const spoil = (packet: Transport.Packet) => typeof packet !== "string" && isParts(packet) && ++count === 2 ? packet.with(500, packet[500]! ^ 1) : packet
    const { visit, beat, arrived, raise, until, list } = yield* served, ada = yield* visit({ name: "ada" }), bo = yield* visit({ name: "bo", spoil })
    yield* arrived(ada)
    yield* arrived(bo)
    yield* raise([70, 1])
    yield* until(Effect.map(hillsOf(ada), hills => hills.length === 1))
    yield* beat(10)
    expect(yield* bo.link).toMatchObject({ status: "refused", reason: "geometry", detail: `The geometry ${nameOf(70, 1)} is damaged` })
    expect([yield* ada.status, yield* list]).toEqual(["live", ["0:ada"]])
  }))
})
