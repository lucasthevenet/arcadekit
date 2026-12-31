/**
 * A machine that joins a match with more geometry than fits in the packet that starts it. Real pages sit at one end of slow
 * links and a real room at the other. `parts.test.ts` has the packets by themselves.
 */
import { Effect, Exit, Layer, Option, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Node, Node3D, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Shape } from "arcadekit/physics/3d"
import { Room } from "arcadekit/server"
import { Story, TestNetwork } from "arcadekit/testing"
import type { Transport } from "arcadekit/transport"
import { Taking } from "../dist/server/parts.js"

const key = "~arcadekit/Geometry", kb = 1024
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
const ValleyGame = Node.simulation(Valley, { input: [Pad], accepts: [Raise, Level, Put], players: 2 })

/** One match of a page. The page can leave it and come again. */
class Visit extends Node.Service<Visit>()("Visit", {
  make: Effect.fnUntraced(function*({ room, playing, frozen }: { readonly room: string; readonly playing: readonly number[]; readonly frozen: () => boolean }) {
    const match = yield* Session.add("Valley", ValleyGame, {
      at: Session.room(room), playing: Effect.succeed(playing.map(seat => Seat.Id.make(seat))), frozen: Effect.sync(frozen)
    })
    return { link: match.link, tick: match.tick, mine: match.mine, save: match.checkpoint }
  })
}) {}

interface Coming {
  /** Whoever has the same name has the same key. */
  readonly name?: string
  readonly playing?: readonly number[]
  readonly admission?: Room.Admission
  readonly network?: TestNetwork.Options
  /** What becomes of a packet of the room on its way. It is lost when this gives nothing. */
  readonly spoil?: (packet: Transport.Packet) => Transport.Packet | undefined
  /** What the page says of itself in place of the truth. */
  readonly greets?: (greeting: Readonly<Record<string, unknown>>) => unknown
}
/** One link of a page to the room, from the first packet to the last. */
interface Trip {
  readonly link: TestNetwork.Link
  /** The size of each packet of parts, and the bytes of parts that it brought. */
  readonly packets: { readonly size: number; readonly bytes: number }[]
  /** The parts in the order in which they were whole. */
  readonly names: string[]
  /** The packets of the room and those of the page, by kind. */
  readonly told: string[]
  readonly said: string[]
  /** The most bytes of parts that were on their way at once. */
  most: number
}
const total = ({ packets }: Trip) => packets.reduce((sum, { bytes }) => sum + bytes, 0)

/** Let what waits for a packet run. */
const settle = Effect.gen(function*() { for (let i = 0; i < 12; i++) yield* Effect.yieldNow })
const kindOf = (packet: Transport.Packet) => typeof packet === "string" ? (JSON.parse(packet) as { readonly _tag: string })._tag : "Parts"

const visiting = (room: Room.Room<any, any, any>, { name, playing = [0], admission, network = {}, spoil = packet => packet, greets = said => said }: Coming) =>
  Effect.gen(function*() {
    const scope = yield* Effect.flatMap(Effect.scope, Scope.fork), trips: Trip[] = [], wishes = { frozen: false }
    const transport = Layer.succeed(Session.Transport)(Session.Transport.of({
      connect: () => Effect.gen(function*() {
        const link = yield* TestNetwork.pair({ capacity: 4096, latency: 2, maxPacketBytes: 256 * kb, ...network })
        const taking = new Taking(), trip: Trip = { link, packets: [], names: [], told: [], said: [], most: 0 }
        trips.push(trip)
        let sent = 0, got = 0
        const server: Transport.Connection = {
          ...link.server,
          receive: Effect.tap(link.server.receive, packet => Effect.sync(() => {
            const { _tag, bytes } = JSON.parse(String(packet)) as { readonly _tag: string; readonly bytes: number }
            if (_tag === "Got") got = Math.max(got, bytes)
          })),
          send: packet => Effect.suspend(() => {
            trip.told.push(kindOf(packet))
            if (typeof packet !== "string") {
              const { got: now, whole } = taking.take(packet)
              trip.packets.push({ size: packet.length, bytes: now - sent })
              trip.names.push(...whole.map(({ name }) => name))
              sent = now
              trip.most = Math.max(trip.most, sent - got)
            }
            const spoiled = spoil(packet)
            return spoiled === undefined ? Effect.void : link.server.send(spoiled)
          })
        }
        yield* Effect.forkScoped(Effect.ignore(Effect.flatMap(Room.greet(server), caller =>
          room.admit(caller, { ...(name !== undefined && { key: name }), ...admission }))))
        return {
          ...link.client, send: packet => {
            trip.said.push(kindOf(packet))
            return link.client.send(kindOf(packet) === "Greet" ? JSON.stringify(greets(JSON.parse(String(packet)))) : packet)
          }
        }
      })
    }))
    class Screen extends Node.Service<Screen>()("Screen", {
      make: Effect.gen(function*() {
        const visits = yield* Node.group("Visits", Visit)
        const come = (room = "valley") => Effect.asVoid(visits.spawn({ room, playing, frozen: () => wishes.frozen }))
        yield* come()
        return { come, leave: visits.free(), now: Effect.map(visits.all, all => all[0]!) }
      })
    }) {}
    const story = yield* Story.run(Browser.node(Screen, h => h.p("valley"))).pipe(
      Effect.provide([Input.layerSeats([own, own]), transport]), Scope.provide(scope))
    const link = story.read(screen => Effect.flatMap(screen.now, visit => visit.link))
    return {
      story, trips, wishes, link, close: Scope.close(scope, Exit.void),
      status: Effect.map(link, ({ status }) => status),
      tick: story.read(screen => Effect.flatMap(screen.now, visit => visit.tick)),
      mine: Effect.map(story.read(screen => Effect.flatMap(screen.now, visit => visit.mine)), all => all.map(({ player }) => player.id)),
      save: Effect.map(story.read(screen => Effect.flatMap(screen.now, visit => visit.save)), Option.getOrUndefined),
      /** The link breaks, as when a phone changes its network. */
      cut: Effect.suspend(() => trips.at(-1)!.link.client.close),
      leave: story.click(Screen, screen => screen.leave), come: (room?: string) => story.click(Screen, screen => screen.come(room))
    }
  })
type Page = Effect.Success<ReturnType<typeof visiting>>

/** A room in a valley, and the pages that come and go. */
const valley = (options: Partial<Room.Options> = {}) => Effect.gen(function*() {
  const room = yield* Room.open(ValleyGame, { name: "valley", seed: 7, ...options }), pages: Page[] = []
  /** A tick of the links and of the pages, without the room. */
  const flow = (those: readonly Page[]) => Effect.gen(function*() {
    for (const { story, trips } of those) {
      trips.at(-1)?.link.advance()
      yield* settle
      yield* story.tick()
    }
    yield* settle
  })
  const beat = (times = 1) => Effect.gen(function*() {
    for (let i = 0; i < times; i++) {
      yield* flow(pages)
      yield* room.advance
      yield* settle
    }
  })
  const visit = (coming: Coming = {}) => Effect.gen(function*() {
    const page = yield* visiting(room, coming)
    pages.push(page)
    return page
  })
  /** Beat until this is so. Answers with how many beats that took. */
  const until = (what: Effect.Effect<boolean>, most = 200) => Effect.gen(function*() {
    let beats = 0
    for (; beats < most && !(yield* what); beats++) yield* beat()
    expect(beats).toBeLessThan(most)
    return beats
  })
  /** Beat until this page is in the match. */
  const arrived = (page: Page, most?: number) => Effect.gen(function*() {
    const beats = yield* until(Effect.map(page.status, status => status !== "connecting"), most)
    expect(yield* page.link).toMatchObject({ status: "live" })
    return beats
  })
  /** Beat until this page has got that many bytes, and is still on its way. */
  const halfway = (page: Page, least = 1) => Effect.gen(function*() {
    yield* until(Effect.map(page.link, link => link.status !== "connecting" || (link.loading?.got ?? 0) >= least))
    expect(yield* page.status).toBe("connecting")
  })
  const raise = (...all: readonly (readonly [cells: number, seed: number, x?: number])[]) => Effect.gen(function*() {
    for (const [cells, seed, x = seed * 100] of all) yield* room.tell(new Raise({ cells, seed, x }))
    yield* beat(10)
  })
  /** The page has the same match as the room, once all that is on its way has come. */
  const same = (page: Page) => Effect.gen(function*() {
    const { checkpoint } = JSON.parse(yield* room.save) as { readonly checkpoint: string }
    const { tick } = JSON.parse(checkpoint) as { readonly tick: number }
    for (let i = 0; i < 60 && (yield* page.tick) < tick; i++) yield* flow([page])
    expect((yield* page.save) === checkpoint).toBe(true)
  })
  /** Each player as `id:key`, with a `?` for one who is away. */
  const list = Effect.map(room.members, all => all.map(({ id, key, here }) => `${id}:${key ?? ""}${here ? "" : "?"}`))
  return { room, visit, beat, until, arrived, halfway, raise, same, list, hills: room.read(game => game.hills), log: room.read(game => game.log), here: room.read(game => game.here), age: room.read(game => game.age) }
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
