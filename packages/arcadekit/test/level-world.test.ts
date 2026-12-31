/** `Level.world`: a game asks for the sections near its players, and is told their maps. */
import { Context, Effect, Layer, Logger, Option, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Known, Message, Node, Node2D, Player, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Level } from "arcadekit/level"
import { Bounds2, Bounds3, Vec2, Vec3 } from "arcadekit/math"
import { Replay } from "arcadekit/replay"
import { Room } from "arcadekit/server"
import { Story, TestNetwork } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { attend } from "../dist/server/attend.js"
import { greeting } from "./fixtures/greeting.ts"
import { joinHost } from "./hosting.ts"

const Ground = Level.define({ Gem: Schema.Struct({}) }, { tiles: ["Floor"] })
const source = (side = 2, gems = 1) => JSON.stringify({
  orientation: "orthogonal", tilewidth: 1, tileheight: 1,
  layers: [
    { type: "tilelayer", name: "Floor", width: side, height: side, data: Array.from({ length: side * side }, (_, i) => i % 9) },
    { type: "objectgroup", name: "Gems", objects: Array.from({ length: gems }, (_, i) => ({ id: i + 1, type: "Gem", x: i, y: 5 })) }
  ]
})
const map = Effect.runSync(Level.decode(Ground, "tiled", source()))
const url = (id: string) => `${id}.tmj`
const asset = (id: string) => Level.asset(Ground, "tiled", url(id))
/** Ten sections in a row, each ten wide. */
const bounds = (i: number) => Bounds2.make(Vec2.make(i * 10, 0), Vec2.make(i * 10 + 10, 10))
const row = Array.from({ length: 10 }, (_, i) => String(i))
const Land = Level.world("Land", Ground, Object.fromEntries(row.map((id, i) =>
  [id, { bounds: bounds(i), map: asset(id) }])))

const Pad = Input.actions("Walk", { X: Input.axis() })
class Go extends Message.player("Walk.Go", { x: Schema.Finite }) {}
class Gem extends Node.Service<Gem>()("Gem", { make: (at: Node2D.At) => Effect.as(Node2D.place(at), {}) }) {}
class Section extends Node.Service<Section>()("Section", {
  props: Schema.Struct({ ...Land.props, visit: Schema.Int }),
  make: Effect.fnUntraced(function*({ id, map, visit }) {
    yield* Level.add(map, { Gem: (item, at) => Gem.add(item.id, at) })
    return { id, visit, tiles: map.grids[0]!.data.length }
  })
}) {}
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(5)
    yield* Node.connect(Node.told(Go), to => x.set(to.x))
    yield* Node.process(Effect.flatMap(Input.read(Pad), ({ X }) => x.update(now => now + X)))
    return { x: x.get }
  })
}) {}
/** Everybody sees `reach` to both sides. */
const landOf = (reach: number) => {
  class Overworld extends Node.Service<Overworld>()("Overworld", {
    make: Effect.gen(function*() {
      const walkers = yield* Player.each("Walkers", Walker), visits = yield* Node.state(0)
      const sections = yield* Land.stream("Sections", Section, {
        around: Effect.flatMap(walkers.all, Effect.forEach(({ x }) => Effect.map(x, x => Bounds2.make(Vec2.make(x - reach, 5), Vec2.make(x + reach, 5))))),
        props: () => Effect.map(Effect.andThen(visits.update(n => n + 1), visits.get), visit => ({ visit }))
      })
      return {
        ids: Effect.map(sections.all, all => all.map(({ id }) => id).sort().join("")),
        seen: sections.all, of: sections.of, gems: Effect.map(Node.all(Gem), all => all.length)
      }
    })
  }) {}
  return Node.simulation(Overworld, { input: [Pad], players: 4, emits: [Land.Wanted], accepts: [Land.Arrived, Go] })
}
const Game = landOf(8)
const Wide = landOf(200)
const me = Player.Id.make("0")

/** The same land, where a page may know only what is near its own player. */
class Wild extends Node.Contract<Wild, {
  readonly near: (id: string) => Effect.Effect<readonly Player.Id[]>
  readonly ids: Effect.Effect<string>
  readonly of: (id: string) => Effect.Effect<boolean, Known.Unknown>
}>()("Wild") {}
class Hiker extends Node.Service<Hiker>()("Hiker", {
  make: Effect.gen(function*() {
    yield* Known.only(Known.owner)
    const { id, slot } = yield* Player.Me, x = yield* Node.state(5 + 80 * slot)
    yield* Node.process(Effect.flatMap(Input.read(Pad), ({ X }) => x.update(now => now + X)))
    return { id, sight: Effect.map(x.get, x => Bounds2.make(Vec2.make(x - 8, 5), Vec2.make(x + 8, 5))) }
  })
}) {}
class Patch extends Node.Service<Patch>()("Patch", {
  props: Schema.Struct(Land.props),
  make: Effect.fnUntraced(function*({ id, map }) {
    yield* Known.only(Effect.flatMap(Wild, wild => wild.near(id)))
    yield* Level.add(map, { Gem: (item, at) => Gem.add(item.id, at) })
    return { id }
  })
}) {}
const Hidden = Node.simulation(Node.implement(Wild, {
  make: Effect.gen(function*() {
    const hikers = yield* Player.each("Hikers", Hiker)
    const patches = yield* Land.stream("Patches", Patch, { around: Effect.flatMap(hikers.all, Effect.forEach(({ sight }) => sight)) })
    return {
      near: (id: string) => Effect.flatMap(hikers.known, all => Effect.map(
        Effect.filter(all, ({ sight }) => Effect.map(sight, sight => Bounds2.intersects(sight, bounds(Number(id))))),
        near => near.map(({ id }) => id)
      )),
      ids: Effect.map(patches.known, all => all.map(({ id }) => id).sort().join("")),
      of: (id: string) => Effect.map(patches.of(id), Option.isSome)
    }
  })
}), { input: [Pad], players: 4, emits: [Land.Wanted], accepts: [Land.Arrived], authority: "server" })

/** A match that the test answers itself. */
const alone = (game = Game) => Effect.map(Story.simulate(game, { roster: [me] }), story => {
  let heard = 0
  return {
    story,
    ids: () => story.read(land => land.ids),
    waiting: () => {
      const all = story.emitted.slice(heard).map(({ message }) => (message as typeof Land.Wanted.Type).ids.join(""))
      heard = story.emitted.length
      return all.join(" ")
    },
    bring(...ids: readonly string[]) {
      for (const id of ids) story.submit(new Land.Arrived({ id, map }))
      story.tick()
    },
    go(x: number) {
      story.raise(me, new Go({ x }))
      story.tick()
    }
  }
})

describe("a game that streams a world", () => {
  it.effect("asks for what is near and has it from the tick its map arrives in until nobody is near", () => Effect.gen(function*() {
    const { story, ids, waiting, bring, go } = yield* alone()
    story.tick()
    // The edge of a section belongs to both.
    expect(waiting()).toBe("01")
    story.tick(5)
    expect([ids(), waiting(), story.read(land => land.of("0"))]).toEqual(["", "", Option.none()])
    bring("1")
    expect(ids()).toBe("1")
    bring("0")
    expect(story.read(land => land.of("0"))).toEqual(Option.some({ id: "0", visit: 2, tiles: 4 }))
    expect(story.read(land => land.gems)).toBe(2)
    go(29)
    expect([ids(), waiting(), story.read(land => land.gems)]).toEqual(["", "23", 0])
    bring("3", "2")
    expect(ids()).toBe("23")
    // Touching is enough.
    go(12)
    expect(waiting()).toBe("01")
    go(-8)
    expect(ids()).toBe("")
  }))

  it.effect("waits for four maps at a time and asks for the rest as they come", () => Effect.gen(function*() {
    const { story, ids, waiting, bring } = yield* alone(landOf(200))
    story.tick(3)
    expect(waiting()).toBe("0123")
    bring("2")
    expect(waiting()).toBe("4")
    bring("0", "1", "3")
    expect(waiting()).toBe("567")
    bring("4", "5", "6", "7")
    bring("8", "9")
    story.tick(1000)
    expect([ids(), waiting()]).toEqual(["0123456789", "89"])
  }))

  it.effect("asks again after ten seconds, and what never came waits behind the others", () => Effect.gen(function*() {
    const { story, ids, waiting, bring, go } = yield* alone(landOf(200))
    story.tick()
    waiting()
    story.tick(599)
    expect(waiting()).toBe("")
    story.tick()
    expect(waiting()).toBe("4567")
    bring("4", "5", "6", "7")
    expect(waiting()).toBe("8901")
    bring("0", "1", "8", "9")
    expect([ids(), waiting()]).toEqual(["01456789", "23"])
    // The first answer was only late, and the second one is of no use.
    bring("2")
    const { visit } = Option.getOrThrow(story.read(land => land.of("2")))
    bring("2", "3")
    expect(Option.getOrThrow(story.read(land => land.of("2"))).visit).toBe(visit)
    expect(ids()).toBe("0123456789")
    // Nobody asks again for a section that nobody is near.
    go(300)
    waiting()
    story.tick(1300)
    expect([ids(), waiting()]).toEqual(["9", ""])
  }))

  it.effect("drops a map when nobody is near its section any more, and takes it when somebody came back", () => Effect.gen(function*() {
    const { story, ids, waiting, bring, go } = yield* alone()
    story.tick()
    go(95)
    bring("0")
    expect([ids(), waiting()]).toEqual(["", "01 89"])
    go(5)
    bring("1")
    expect([ids(), waiting()]).toEqual(["1", "0"])
    // Nothing was made of the first map, not even for a moment.
    expect(story.read(land => land.of("1"))).toEqual(Option.some({ id: "1", visit: 1, tiles: 4 }))
    go(95)
    story.tick(700)
    go(5)
    expect(waiting()).toBe("89 01")
    bring("7")
    expect(ids()).toBe("")
  }))

  it.effect("asks for `props` once for each section that comes in, and saves the answer with it", () => Effect.gen(function*() {
    const { story, bring, go } = yield* alone(), visits = () => story.read(land => Effect.map(land.seen, all => all.map(({ id, visit }) => [id, visit])))
    story.tick()
    bring("0", "1")
    story.tick(5)
    expect(visits()).toEqual([["0", 1], ["1", 2]])
    const saved = story.checkpoint()
    go(29)
    go(5)
    bring("0", "1")
    expect(visits()).toEqual([["0", 3], ["1", 4]])
    const end = yield* Story.simulate(Game, { roster: [me] })
    end.restore(saved)
    expect(end.read(land => Effect.map(land.seen, all => all.map(({ visit }) => visit)))).toEqual([1, 2])
    expect(end.checkpoint()).toBe(saved)
  }))

  it.effect("goes on from any checkpoint to the same bytes, also while it waits for a map", () => Effect.gen(function*() {
    const play = (story: Effect.Success<ReturnType<typeof alone>>["story"], from: number, saves: string[]) => {
      for (let tick = from; tick < 120; tick++) {
        saves[tick] = story.checkpoint()
        story.hold(me, Pad.X, tick < 70 ? 1 : -1)
        // Every map takes seven ticks.
        if (tick % 7 === 0) for (const id of row) story.submit(new Land.Arrived({ id, map }))
        story.tick()
      }
      return story.checkpoint()
    }
    const saves: string[] = [], end = play((yield* alone()).story, 0, saves)
    for (const from of [1, 6, 8, 33, 71, 110]) {
      const { story } = yield* alone()
      story.restore(saves[from]!)
      expect(play(story, from, [])).toBe(end)
    }
  }))
})

/** Lets the loads of this moment finish, which are promises. */
const settle = Effect.promise(() => new Promise<void>(done => { setImmediate(done) }))
type Maps = (id: string) => Response | Promise<Response>
/** Keeps what a room logs, and serves the maps. */
const serving = (maps: Maps = () => new Response(source())) => {
  const lines: string[] = [], loads: string[] = []
  return {
    lines, loads,
    layer: Layer.mergeAll(
      Asset.layer({
        maxEntries: 0,
        fetch: (at: string) => {
          loads.push(at)
          return Promise.resolve(maps(at.replace(".tmj", "")))
        }
      }),
      Logger.layer([Logger.make(({ message }) => { lines.push(String([message].flat()[0])) })])
    )
  }
}
type LandRoom = Room.Room<never, Asset.Store, Shape>
type Shape = typeof Game extends { readonly "~arcadekit/Game": { readonly shape?: infer S } } ? NonNullable<S> : never
const idsIn = (room: Pick<LandRoom, "read">) => room.read(land => land.ids)

/** A machine that joins a room and plays somebody. */
const come = (room: LandRoom, key: string, game = Game) => Effect.gen(function*() {
  const link = yield* TestNetwork.pair({ capacity: 1024, latency: 1 })
  yield* link.client.send(greeting(game, "land"))
  link.advance(2)
  yield* Effect.forkScoped(Effect.flatMap(Room.greet(link.server), caller => room.admit(caller, { key })), { startImmediately: true })
  link.advance(2)
  yield* settle
  const client = yield* joinHost(game, link.client, { match: "land" })
  link.shape({ latency: 3 })
  return { client, link }
})
type Machine = Effect.Success<ReturnType<typeof come>>
/** One tick of the room and of everybody in it, who all walk the same way. */
const beat = (room: LandRoom, all: readonly Machine[] = [], x = 0) => Effect.gen(function*() {
  for (const { client } of all) yield* client.advance({ actions: { [Pad.X.id]: x }, groups: [] })
  yield* settle
  yield* room.advance
  yield* settle
  for (const { link } of all) link.advance()
  yield* settle
})
/** A page of a game with `authority: "server"`, and all that the room sent it. */
const attending = (room: Room.Room<never, Asset.Store, any>) => Effect.gen(function*() {
  const [here, there] = yield* Transport.pair({ capacity: 1024 }), packets: string[] = []
  yield* here.send(greeting(Hidden, "land"))
  yield* Effect.forkScoped(Effect.flatMap(Room.greet({
    ...there, send: packet => {
      packets.push(typeof packet === "string" ? packet : new TextDecoder().decode(packet))
      return there.send(packet)
    }
  }), caller => room.admit(caller)), { startImmediately: true })
  yield* settle
  yield* room.advance
  const page = yield* attend(Hidden, here, Context.empty(), { match: "land" })
  /** What the page knows of the world, and "?" for what only the server can say. */
  const see = <A>(what: (land: Context.Service.Shape<typeof Wild>) => Effect.Effect<A, Known.Unknown, Node.Current>) =>
    page.beat().of(undefined)!.view.read(land => Effect.catch(what(land as never), () => Effect.succeed("?" as const)) as Effect.Effect<A | "?">)
  return { page, packets, see }
})
const beats = (n: number, room: LandRoom, all: readonly Machine[] = [], x = 0) =>
  Effect.forEach(Array.from({ length: n }), () => beat(room, all, x), { discard: true })

describe("a room with a world", () => {
  it.effect("gives every machine the same sections, also one that joins late", () => {
    const { layer, loads } = serving()
    return Effect.gen(function*() {
      const room = yield* Room.open(Game, { name: "land", policies: [Land.load(Game)], record: true })
      const first = yield* come(room, "ada")
      yield* beats(40, room, [first], 1)
      expect(yield* idsIn(room)).not.toBe("01")
      const second = yield* come(room, "bo")
      yield* beats(30, room, [first, second], -1)
      yield* beats(20, room, [first, second])
      const there = yield* idsIn(room)
      expect(there.length).toBeGreaterThan(1)
      for (const { client } of [first, second]) {
        expect(client.session.read(land => land.ids)).toBe(there)
        // The newest fingerprint of the room matched, or the machine would have left.
        expect(client.session.progress().confirmed).toBeGreaterThan(80)
      }
      expect(first.client.session.progress().rollbacks).toBeGreaterThan(0)
      const before = loads.length, tape = yield* Replay.decode(Replay.encode(Option.getOrThrow(yield* room.recording)))
      expect((yield* Replay.run(Game, tape)).diverged).toEqual([])
      expect(loads).toHaveLength(before)
    }).pipe(Effect.provide(layer))
  })

  it.effect("drops a map that comes when the player has left its section", () => {
    let arrive = () => {}
    const { layer } = serving(id => id === "1" ? new Promise(done => { arrive = () => done(new Response(source())) }) : new Response(source()))
    return Effect.gen(function*() {
      const room = yield* Room.open(Game, { name: "land", policies: [Land.load(Game)] }), ada = yield* come(room, "ada")
      yield* beats(30, room, [ada], 1)
      expect(yield* idsIn(room)).toBe("")
      arrive()
      yield* beats(12, room, [ada], 1)
      expect(yield* idsIn(room)).not.toMatch(/[01]/)
      expect((yield* idsIn(room)).length).toBeGreaterThan(1)
    }).pipe(Effect.provide(layer))
  })

  it.effect("logs a load that fails, goes on, and loads it at the third try", () => {
    let tries = 0
    const { layer, lines, loads } = serving(id => id === "0" && ++tries < 3 ? new Response("", { status: 503 }) : new Response(source()))
    return Effect.gen(function*() {
      const room = yield* Room.open(Game, { name: "land", policies: [Land.load(Game)], fill: 1 })
      yield* beats(620, room)
      expect([yield* idsIn(room), lines]).toEqual(["1", Array(2).fill("The section 0 of Land did not load")])
      yield* beats(620, room)
      expect(yield* idsIn(room)).toBe("01")
      expect(loads.filter(at => at === url("0"))).toHaveLength(3)
    }).pipe(Effect.provide(layer))
  })

  it.effect("gets a map that was on its way when its server stopped", () => {
    const { layer } = serving()
    return Effect.gen(function*() {
      const saved = yield* Effect.scoped(Effect.gen(function*() {
        const stuck = serving(() => new Promise(() => {}))
        const room = yield* Room.open(Game, { name: "land", policies: [Land.load(Game)], fill: 1 }).pipe(Effect.provide(stuck.layer))
        yield* beats(10, room as LandRoom).pipe(Effect.provide(stuck.layer))
        expect(stuck.loads).toHaveLength(2)
        return yield* room.save
      }))
      const room = yield* Room.open(Game, { name: "land", policies: [Land.load(Game)], fill: 1, resume: saved })
      yield* beats(580, room)
      expect(yield* idsIn(room)).toBe("")
      yield* beats(30, room)
      expect(yield* idsIn(room)).toBe("01")
    }).pipe(Effect.provide(layer))
  })

  it.effect("logs a map that no packet holds and goes on without it, and has it when no machine gets every map", () => {
    const { layer, lines } = serving(id => new Response(id === "0" ? source(300) : source()))
    return Effect.gen(function*() {
      const room = yield* Room.open(Game, { name: "land", policies: [Land.load(Game)] }), ada = yield* come(room, "ada")
      yield* beats(20, room, [ada])
      expect([yield* idsIn(room), ada.client.session.read(land => land.ids)]).toEqual(["1", "1"])
      expect(lines).toEqual([expect.stringMatching(/^The section 0 of Land has a map of 18\d{4} characters, and a packet of this room holds 139264\./)])
      const wide = yield* Room.open(Hidden, { name: "land", policies: [Land.load(Hidden)], fill: 1 })
      yield* Effect.forEach(Array.from({ length: 5 }), () => Effect.andThen(wide.advance, settle), { discard: true })
      expect(yield* wide.read(land => land.ids)).toBe("01")
      // A game on one machine has no packets.
      const solo = yield* Session.run(Game, { policies: [Land.load(Game)] })
      yield* Effect.forEach(Array.from({ length: 5 }), () => Effect.andThen(solo.tick(), settle), { discard: true })
      expect(solo.read(land => land.ids)).toBe("01")
      expect(lines).toHaveLength(1)
    }).pipe(Effect.provide(layer))
  })

  it.effect("spreads maps over as many ticks as they need", () => {
    const { layer, lines } = serving(() => new Response(source(180)))
    return Effect.gen(function*() {
      const room = yield* Room.open(Wide, { name: "land", policies: [Land.load(Wide)] }), ada = yield* come(room, "ada", Wide)
      const counts: number[] = []
      for (let i = 0; i < 40; i++) {
        yield* beat(room, [ada])
        counts.push((yield* idsIn(room)).length)
      }
      expect(counts.at(-1)).toBe(10)
      expect(ada.client.session.read(land => land.ids)).toBe("0123456789")
      // Two of these maps fit into one packet.
      expect(Math.max(...counts.map((n, i) => n - (counts[i - 1] ?? 0)))).toBe(2)
      expect(lines).toEqual([])
    }).pipe(Effect.provide(layer))
  })

  it.effect("gives each machine the maps around its own player, in a game with server authority", () => {
    const { layer } = serving()
    return Effect.gen(function*() {
      const room = yield* Room.open(Hidden, { name: "land", policies: [Land.load(Hidden)] })
      const [ada, ben] = [yield* attending(room), yield* attending(room)]
      const play = (ticks: number, x = 0) => Effect.forEach(Array.from({ length: ticks }), () => Effect.gen(function*() {
        yield* ada.page.advance([{ actions: { [Pad.X.id]: x }, groups: [] }])
        yield* ben.page.advance([Input.neutral])
        yield* settle
        yield* room.advance
        yield* settle
      }), { discard: true })
      yield* play(10)
      expect(yield* room.read(land => land.ids)).toBe("01789")
      expect([ada.see(land => land.ids), ben.see(land => land.ids)]).toEqual(["01", "789"])
      expect(ada.see(() => Effect.map(Node.known(Gem), all => all.length))).toBe(2)
      // That a section is not there is for the server to say.
      expect([ada.see(land => land.of("0")), ada.see(land => land.of("8"))]).toEqual([true, "?"])
      // Neither a map of the other player nor the question for it came to this machine, and nothing else says where they are.
      const told = () => ada.packets.join("")
      expect(told()).toContain("Floor")
      expect(told()).not.toMatch(/\b[89]\b|Wanted|Arrived/)
      yield* play(20, 1)
      yield* play(10)
      expect(ada.see(land => land.ids)).toBe("123")
      expect(ben.see(land => land.ids)).toBe("789")
    }).pipe(Effect.provide(layer))
  })
})

it("a world with volumes is asked with volumes, and refuses what it does not know", () => {
  const cube = (z: number) => Bounds3.make(Vec3.make(0, 0, z), Vec3.make(1, 1, z + 1))
  const Sky = Level.world("Sky", Ground, { low: { bounds: cube(0), map: asset("low") }, high: { bounds: cube(1), map: asset("high") } })
  class Cloud extends Node.Service<Cloud>()("Cloud", { props: Schema.Struct(Sky.props), make: ({ id }) => Effect.succeed({ id }) }) {}
  class Air extends Node.Service<Air>()("Air", {
    make: Effect.asVoid(Sky.stream("Clouds", Cloud, { around: Effect.succeed([Bounds3.point(Vec3.make(0, 0, 1.5))]) }))
  }) {}
  const story = Effect.runSync(Story.simulate(Node.simulation(Air, { emits: [Sky.Wanted], accepts: [Sky.Arrived] })))
  story.tick()
  expect(story.emitted.map(({ message }) => message)).toMatchObject([{ ids: ["high"] }])
  expect(() => Schema.decodeUnknownSync(Sky.props.id)("lake")).toThrow(/Sky has no section "lake"/)
  expect(() => Level.world("Sky", Ground, {
    low: { bounds: cube(0), map: asset("low") }, flat: { bounds: Bounds2.point(Vec2.zero) as never, map: asset("flat") }
  })).toThrow(/finite/)
})
