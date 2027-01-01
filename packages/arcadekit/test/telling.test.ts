/** What a room tells a page of a game with `authority: "server"`, from the commits of the server to those of the page. */
import { Context, Effect, Option, Random } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Known, Mode, Node, Node2D, Player } from "arcadekit"
import { Component, Field, Prefab, World } from "arcadekit/ecs"
import { Body2D } from "arcadekit/physics/2d"
import { Shape } from "arcadekit/physics/3d"
import { Sight2D } from "arcadekit/spatial"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { Transport } from "arcadekit/transport"
import type { State } from "../dist/internal/kernel/records.js"
import { attend } from "../dist/server/attend.js"
import { look } from "../dist/testing/twins.js"
import { hosted, type Play } from "./hosted.ts"
import { Cards, Drive, Pad, Shooter } from "./known-games.ts"

const drive: Play = (tick, id) => ({
  [Drive.Steer.id]: Math.sin(tick / 40 + Number(id)), [Drive.Gas.id]: 1, [Drive.Fire.id]: tick % 15 === Number(id) % 15
})

/** A game in which everything that a packet can tell of happens at random: nodes come, go, hide and hold others. */
const Heat = Component.struct("Heat", { heat: Field.f32() }), Hot = Prefab.make("Hot", { heat: Heat })
const Embers = World.define({ components: [Heat], systems: [] })
/** Whether chance comes from the match, which no page knows, or from the tick, so that a page can run ahead and be right. */
let fair = true
const luck = (salt: number) => Effect.suspend(() => fair ? Random.next : Effect.map(Node.tick, tick => {
  const wave = Math.sin(tick * 12.9898 + salt * 78.233) * 43758.5453
  return wave - Math.floor(wave)
}))
const pick = (from: number, to: number) => Effect.map(luck(to), one => from + Math.floor(one * (to - from)))
/** How likely something is in a tick. */
const maybe = <A, R>(chance: number, what: Effect.Effect<A, never, R>) =>
  Effect.flatMap(luck(chance), luck => luck < chance ? Effect.asVoid(what) : Effect.void)
/** Who may know it changes with a state that is any of these. */
const audience = (at: number) => at === 0 ? Known.everybody : at === 1 ? Known.those(({ slot }) => slot === 0) : at === 2 ? Known.those(({ slot }) => slot === 1) : Known.nobody

class Coin extends Node.Service<Coin>()("Coin", {
  make: Effect.fnUntraced(function*({ n, next }: { readonly n: number; readonly next: Node.Ref | null }) {
    const at = yield* Node.state(n % 4, { known: Known.nobody }), said = yield* Node.signal<number>()
    yield* Known.only(Effect.flatMap(at.get as Effect.Effect<number>, audience))
    const worth = yield* Node.state<{ readonly n: number; readonly all: readonly number[]; readonly next?: Node.Ref | null }>({ n, all: [n] })
    yield* Node.process(Known.wait(Effect.gen(function*() {
      yield* maybe(0.05, Effect.flatMap(pick(0, 4), at.set))
      yield* maybe(0.1, worth.update(({ n, all }) => ({ n: n + 0.5, all: all.length > 4 ? all.slice(2) : [...all, n], ...(n % 1 === 0 && { next }) })))
      yield* maybe(0.05, said.emit(n))
      yield* maybe(0.03, Node.free)
    })))
    return { self: yield* Node.self, worth: worth.get, said }
  })
}) {}
const slope = (height: number) => Shape.mesh({ vertices: [0, 0, 0, 0, 0, 1, 1, height, 0], triangles: [0, 1, 2] })
class Lid extends Node.Service<Lid>()("Lid", {
  make: Effect.gen(function*() {
    const open = yield* Node.state(false), sign = yield* Node.state(slope(1))
    yield* Node.after("300 millis", Node.free)
    // It can also end while nothing else of it changes. What it names stays, because its parent still holds it.
    yield* Node.process(Known.wait(maybe(0.05, Node.free)))
    yield* Node.process(Known.wait(maybe(0.1, Effect.flatMap(pick(2, 50), height => sign.set(slope(height))))))
    return { open: open.get }
  })
}) {}
/** A group in a member of a group, which goes with it. */
class Box extends Node.Service<Box>()("Box", {
  make: Effect.fnUntraced(function*({ size }: { readonly size: number }) {
    const coins = yield* Node.group("Coins", Coin)
    yield* Effect.forEach([1, 2], n => coins.spawn({ n: size + n, next: null }))
    yield* Node.process(Known.wait(Effect.andThen(maybe(0.1, coins.spawn({ n: size, next: null })), maybe(0.05, Node.free))))
  })
}) {}
class Crate extends Node.Service<Crate>()("Crate", {
  make: Effect.fnUntraced(function*({ size }: { readonly size: number }) {
    const at = yield* Node.state(size % 4, { known: Known.nobody }), slow = yield* Node.state(1), lid = yield* Node.state<Node.Ref | null>(null)
    yield* Known.only(Effect.flatMap(at.get as Effect.Effect<number>, audience))
    yield* Node.timeScale(slow.get)
    const fuse = yield* Node.timer("400 millis"), beat = yield* Node.state(0)
    const hush = yield* Node.timer("200 millis", Effect.void, { known: Known.those(({ slot }) => slot === 1) })
    yield* Node.every("70 millis", beat.update(n => n + 1))
    yield* Lid.add("Lid")
    const coins = yield* Node.group("Coins", Coin), boxes = yield* Node.group("Boxes", Box)
    // Each mode has something else in it.
    const mood = yield* Mode.make<{ Calm: void; Wild: { readonly by: number }; Tired: void }>()("Mood", "Calm", () => ({
      Calm: Effect.asVoid(Lid.add("Lid")),
      Wild: ({ by }) => Effect.gen(function*() {
        const wild = yield* Node.group("Wild", Coin)
        yield* wild.spawn({ n: by, next: null })
        yield* Node.state(by)
      }),
      Tired: Effect.void
    }))
    // What `make` adds to a group is there at once.
    for (let n = 0; n < size; n++) yield* Effect.flatMap(coins.spawn({ n, next: null }), coin => lid.set(coin.self))
    yield* Node.process(Known.wait(Effect.gen(function*() {
      yield* maybe(0.05, Effect.flatMap(pick(0, 4), at.set))
      yield* maybe(0.05, Effect.flatMap(pick(0, 3), n => slow.set(n / 2)))
      yield* maybe(0.08, fuse.start())
      yield* maybe(0.04, fuse.stop)
      yield* maybe(0.08, hush.start())
      yield* maybe(0.15, Effect.flatMap(lid.get, next => Effect.flatMap(coins.spawn({ n: size + 0.25, next }), coin => lid.set(coin.self))))
      yield* maybe(0.06, boxes.spawn({ size }))
      yield* maybe(0.05, mood.go("Wild", { by: size }))
      yield* maybe(0.045, mood.go("Calm"))
      yield* maybe(0.055, mood.go("Tired"))
      yield* maybe(0.02, Node.free)
    })))
    return { fuse: fuse.left, beat: beat.get, lid: lid.get }
  })
}) {}
class Yard extends Node.Service<Yard>()("Yard", {
  make: Effect.gen(function*() {
    const crates = yield* Node.group("Crates", Crate), embers = yield* World.add("Embers", Embers), deep = yield* Node.state({ a: 0, b: { c: 1 } })
    yield* crates.spawn({ size: 2 })
    yield* Node.process(Effect.gen(function*() {
      yield* maybe(0.15, Effect.flatMap(pick(0, 4), size => crates.spawn({ size })))
      yield* maybe(0.2, embers.change(world => { world.spawn(Hot, { heat: { heat: 1 } }) }))
      yield* maybe(0.2, deep.update(({ a, b }) => ({ a: a + 1, b: a % 2 === 0 ? b : { c: b.c - 1 } })))
    }))
    yield* Player.each("Seats", Lid)
    return { deep: deep.get }
  })
}) {}
const Wild = Node.simulation(Yard, { authority: "server" })

describe("a page that is told of a game with server authority", () => {
  it.effect("knows of a card game what its player may know", () => Effect.sync(() => {
    const match = hosted(Cards, Context.empty(), ["0", "1"], {}, (tick, id) => ({ [Pad.Draw.id]: tick % 4 === Number(id), [Pad.Show.id]: tick === 14 && id === "1" }))
    const pages = [match.page(["0"]), match.page(["1"]), match.page([])]
    for (let tick = 1; tick <= 20; tick++) {
      match.tick()
      for (const page of pages) {
        page.take()
        expect(page.differs(), `tick ${tick}`).toBeUndefined()
      }
    }
  }))

  it.effect("knows of tanks in fog what its player may know, also when it is told late", () => Effect.gen(function*() {
    const services = yield* Effect.context<never>(), players = Array.from({ length: 8 }, (_, i) => String(i))
    const match = hosted(Shooter, services, players, { squad: 2 }, drive)
    const pages = [match.page(["0"]), match.page(["5"]), match.page(["2"])]
    for (let tick = 1; tick <= 400; tick++) {
      match.tick()
      for (const [i, page] of pages.entries()) {
        if (i === 2 && tick % 7 !== 0) continue
        page.take()
        expect(page.differs(), `tick ${tick}, page ${i}`).toBeUndefined()
      }
    }
  }).pipe(Effect.provide(Jolt2D.layer)))

  it.effect("answers rays by the bodies that it knows, as the server would answer them for its player", () => Effect.gen(function*() {
    const services = yield* Effect.context<never>(), players = Array.from({ length: 8 }, (_, i) => String(i))
    const match = hosted(Shooter, services, players, { squad: 2 }, drive), page = match.page(["0"]), met = new Map<string, number>()
    for (let tick = 1; tick <= 200; tick++) {
      match.tick()
      page.take()
      if (tick % 20 !== 0) continue
      const views = [page.part.of(match.state.game), page.showing.eye(["0"])!.view], known = views.map(view => look(view))
      for (let i = 0; i < 64; i++) {
        const angle = i / 32 * Math.PI
        const answers = views.map((view, side) => view.read(() => Effect.gen(function*() {
          const { tree } = view, own = tree.lease(view).nodes().find(({ kind, owner }) => kind.key === "Tank" && owner!.id === "0")!
          const from = own.cells[own.place!.cell!] as Node2D.Pose
          const hit = yield* Body2D.raycast(from, { x: Math.cos(angle), y: Math.sin(angle) }, 200, { exclude: { node: own.id } })
          return Option.map(hit, ({ node, distance }) => ({ place: known[side]!.places.get(node.node), distance: Math.round(distance * 100) }))
        }) as never)) as Option.Option<{ readonly place: string }>[]
        expect(answers[1]).toEqual(answers[0])
        const place = Option.getOrThrow(answers[0]!).place.split("/")[1]!
        met.set(place, (met.get(place) ?? 0) + 1)
      }
    }
    // Walls and tanks were hit.
    expect(met.size).toBeGreaterThan(1)
  }).pipe(Effect.provide(Jolt2D.layer)))

  /** Every number that these packets hold, read as each kind of number that a packet can have, from every byte on. */
  const numbersIn = (packet: Uint8Array) => {
    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength), found = new Set<number>()
    for (let at = 0; at < packet.length; at++) {
      if (at + 4 <= packet.length) found.add(view.getFloat32(at))
      if (at + 8 <= packet.length) found.add(view.getFloat64(at))
      let whole = 0
      for (let i = at, by = 1; i < packet.length && i < at + 8; i++, by *= 128) {
        whole += packet[i]! % 128 * by
        if (packet[i]! < 128) {
          found.add(whole)
          break
        }
      }
    }
    return found
  }

  it.effect("holds no place of a tank that is not seen, no number of a node, and not the secret", () => Effect.gen(function*() {
    const services = yield* Effect.context<never>(), players = Array.from({ length: 8 }, (_, i) => String(i)), secret = "cd".repeat(32)
    const match = hosted(Shooter, services, players, { squad: 2 }, drive, secret), page = match.page(["0"])
    let unseenPlaces = 0, seenPlaces = 0, ids = 0
    for (let tick = 1; tick <= 200; tick++) {
      match.tick()
      const packet = page.take()!, numbers = numbersIn(packet), known = page.part.at(match.state.game)
      expect(Buffer.from(packet).toString("latin1")).not.toContain(secret)
      for (const node of match.state.game.tree.lease(match.state.game).nodes()) {
        ids++
        if (node.id > 1) expect(numbers.has(node.id), `the number of ${node.kind.key}`).toBe(false)
        if (node.kind.key !== "Tank" && node.kind.key !== "Shell") continue
        const { x, y } = node.cells[node.place!.cell!] as Node2D.Pose
        // A tank that stands where it began is where everybody expects one.
        if (tick < 5 || Number.isInteger(x) || Number.isInteger(y)) continue
        if (known.has(node.id)) seenPlaces += Number(numbers.has(x) && numbers.has(y))
        else {
          unseenPlaces++
          expect(numbers.has(x) || numbers.has(y), `the place of ${node.kind.key} ${node.owner?.id}`).toBe(false)
        }
      }
    }
    // The search finds what is there, so it would find what must not be.
    expect(seenPlaces).toBeGreaterThan(400)
    expect(unseenPlaces).toBeGreaterThan(400)
    expect(ids).toBeGreaterThan(1000)
  }).pipe(Effect.provide(Jolt2D.layer)))

  it.effect("gets the same bytes in two matches that differ only in what its player may not know", () => Effect.sync(() => {
    // The two seeds shuffle other cards, and only the other player draws.
    const packets = ["ab".repeat(32), "cd".repeat(32)].map(seed => {
      const match = hosted(Cards, Context.empty(), ["0", "1"], {}, (tick, id) => ({ [Pad.Draw.id]: id === "1" && tick % 5 === 0 }), seed)
      const page = match.page(["0"]), all: string[] = []
      let deck: unknown
      for (let tick = 1; tick <= 30; tick++) {
        match.tick()
        if (tick === 1) deck = match.state.game.image.root.cells[0]
        all.push(Buffer.from(page.take()!).toString("hex"))
      }
      return { all, deck }
    })
    expect(packets[0]!.deck).not.toEqual(packets[1]!.deck)
    expect(packets[0]!.all).toEqual(packets[1]!.all)
  }))

  // A game can name a class like the node that holds an ECS world.
  it.effect.each(["Table", "World"])("keeps what a node hides, and what its state refers to, when its class is called %s", name => Effect.sync(() => {
    class Mole extends Node.Service<Mole>()("Mole", { make: Effect.andThen(Known.only(Known.nobody), Node.self) }) {}
    class Board extends Node.Service<Board>()(name, {
      make: Effect.gen(function*() {
        const deck = yield* Node.state("the-hidden-deck", { known: Known.nobody }), turn = yield* Node.state(0)
        const moles = yield* Node.group("Moles", Mole), mole = yield* Node.state<Node.Ref | null>(null)
        yield* Node.connect(Player.joined, () => Effect.flatMap(moles.spawn(), mole.set))
        yield* Node.process(turn.update(n => n + 1))
        return { deck: deck.get, turn: turn.get, mole: mole.get }
      })
    }) {}
    class Hall extends Node.Service<Hall>()("Hall", { make: Board.add("Board") }) {}
    const match = hosted(Node.simulation(Hall, { authority: "server" }), Context.empty(), ["0"], {}, () => ({})), page = match.page(["0"])
    for (let tick = 1; tick <= 5; tick++) {
      match.tick()
      expect(Buffer.from(page.take()!).toString("latin1")).not.toContain("the-hidden-deck")
      const { view } = page.showing.eye(["0"])!
      const read = (what: "deck" | "turn" | "mole") => view.read(board => Effect.catch(
        (board as Record<typeof what, Effect.Effect<unknown, Known.Unknown>>)[what], () => Effect.succeed("unknown")) as Effect.Effect<unknown>)
      expect([read("deck"), read("turn"), read("mole")]).toEqual(["unknown", tick, { node: 0 }])
      expect(page.differs()).toBeUndefined()
    }
  }))

  it.effect("knows its own part when the game fills one set again for each answer", () => Effect.gen(function*() {
    const those = new Set<Player.Id>()
    const only = (slot: number) => Effect.map(Player.all, all => {
      those.clear()
      for (const player of all) if (player.slot === slot) those.add(player.id)
      return those
    })
    class Card extends Node.Service<Card>()("Card", {
      make: Effect.fnUntraced(function*({ of }: { readonly of: number }) {
        yield* Known.only(only(of))
        return { of, n: (yield* Node.state(of, { known: only(of) })).get }
      })
    }) {}
    class Lamp extends Node.Service<Lamp>()("Lamp", {
      make: Effect.fnUntraced(function*({ of }: { readonly of: number }) {
        yield* Sight2D.eye({ range: 5, for: only(of) })
        yield* Node2D.place({ x: of * 100, y: 0 })
      })
    }) {}
    class Moth extends Node.Service<Moth>()("Moth", {
      make: Effect.fnUntraced(function*({ of }: { readonly of: number }) {
        yield* Known.only(Sight2D.near)
        yield* Node2D.place({ x: of * 100 + 1, y: 0 })
        return { of }
      })
    }) {}
    class Desk extends Node.Service<Desk>()("Desk", {
      make: Effect.gen(function*() {
        const cards = yield* Node.group("Cards", Card), lamps = yield* Node.group("Lamps", Lamp), moths = yield* Node.group("Moths", Moth)
        for (const of of [0, 1]) {
          yield* cards.spawn({ of })
          yield* lamps.spawn({ of })
        }
        // Each lamp is asked again after the other one.
        for (const of of [0, 1, 0, 1]) yield* moths.spawn({ of })
        const slots = (all: Effect.Effect<readonly { readonly of: number }[]>) => Effect.map(all, all => all.map(({ of }) => of))
        return { cards: slots(cards.known), moths: slots(moths.known) }
      })
    }) {}
    const match = hosted(Node.simulation(Desk, { authority: "server" }), Context.empty(), ["0", "1"], {}, () => ({}))
    const pages = [match.page(["0"]), match.page(["1"])]
    for (let tick = 1; tick <= 3; tick++) {
      match.tick()
      for (const [slot, page] of pages.entries()) {
        page.take()
        const { sure } = page.showing.eye(page.ids)!
        expect(sure.read((desk: any) => Effect.all([desk.cards, desk.moths]) as Effect.Effect<unknown>), `page ${slot}`).toEqual([[slot], [slot, slot]])
      }
    }
  }))

  it("says whose eyes these are when others took the seat twice before the link had a packet", () => {
    const match = hosted(Cards, Context.empty(), ["0", "1"], {}, (tick, id) => ({ [Pad.Draw.id]: tick % 4 === Number(id) })), page = match.page(["0"])
    for (let tick = 0; tick < 5; tick++) match.tick()
    page.take()
    for (const playing of [["1"], ["0"], ["0"]]) {
      match.tick()
      page.telling.hear(match.news, playing, match.state)
    }
    for (let i = 0; i < 4; i++) {
      page.take()
      match.tick()
    }
    page.take()
    expect(page.differs()).toBeUndefined()
  })

  it.effect("fails by a packet that was damaged on its way, and by nothing worse", () => Effect.sync(() => {
    const match = hosted(Cards, Context.empty(), ["0", "1"], {}, tick => ({ [Pad.Draw.id]: tick === 3 }))
    match.tick()
    const packets: Uint8Array[] = []
    const good = match.page(["0"])
    packets.push(good.take()!)
    for (let tick = 2; tick <= 6; tick++) {
      match.tick()
      packets.push(good.take()!)
    }
    const more = new Uint8Array([...packets[0]!, 0])
    expect(() => match.page(["0"]).showing.read(more)).toThrow()
    let refused = 0
    for (let which = 0; which < packets.length; which++) for (let at = 0; at < packets[which]!.length; at++) {
      const fresh = match.page(["0"]).showing, broken = packets[which]!.slice()
      for (const packet of packets.slice(0, which)) fresh.read(packet)
      broken[at]! ^= 0xff
      try {
        fresh.read(broken)
      } catch (cause) {
        refused++
        expect(cause).toBeInstanceOf(Error)
      }
      for (const cut of [at]) expect(() => match.page(["0"]).showing.read(packets[0]!.slice(0, Math.min(cut, packets[0]!.length - 1)))).toThrow()
    }
    expect(refused).toBeGreaterThan(100)
  }))

  it.effect.each([[0, "dice"], [2, "dice"], [4, "dice"], [6, "dice"], [8, "dice"], [10, "dice"], [0, "tick"], [2, "tick"], [4, "tick"], [6, "tick"]] as const)("knows what its player may know, whatever comes, goes, hides and changes, from seed %i on, by the %s", ([first, by]) => Effect.sync(() => {
    fair = by === "dice"
    let most = 0, total = 0, right = 0
    type Page = ReturnType<ReturnType<typeof hosted>["page"]>
    /** The places of the nodes that joined a group, in the order in which they joined. */
    const orders = (page: Page, game?: State["game"]) => {
      const view = game ? page.part.of(game) : page.showing.eye(page.ids)!.sure, { places } = look(view)
      return view.tree.lease(view).nodes().filter(({ parent }) => parent?.join).sort((a, b) => a.seq - b.seq).map(({ id }) => places.get(id))
    }
    for (let seed = first; seed < first + 2; seed++) {
      const match = hosted(Wild, Context.empty(), ["0", "1"], {}, () => ({}), String(seed).padStart(64, "0"))
      const pages = [match.page(["0"]), match.page(["1"]), match.page([]), match.page(["0", "1"]), match.page(["1"]), match.page(["0"])]
      // Some get only a part of the packets, and each of those tells of several ticks. All share what is worked out for them.
      const every = [1, 4, 1, 1, 4, 3]
      const heard = pages.map(() => 0)
      for (let tick = 1; tick <= 150; tick++) {
        match.tick()
        pages.forEach((page, i) => {
          if (tick % every[i]! !== 0) return void page.telling.hear(match.news, page.ids, match.state)
          page.take()
          // Two of them run ahead, each by another time. What the room tells is the same for those.
          if (i !== 2) page.ahead(i === 0 ? 5 : 2)
          expect(page.differs(), `seed ${seed}, tick ${tick}, page ${i}`).toBeUndefined()
          most = Math.max(most, page.showing.eye(page.ids)!.sure.tree.nodes().length)
          const { all } = page.showing.beat(), said = all.find(({ sure }) => sure === page.showing.eye(page.ids)!.sure)!.echoes
          heard[i]! += said.length
          expect(orders(page)).toEqual(orders(page, match.state.game))
          if (every[i] === 1) expect(said.map(({ value }) => value)).toEqual(match.news.flatMap(({ before, now }) =>
            now.game.echoes.flatMap(echo => page.part.heard(before.game, now.game, echo))).map(({ value }) => value))
        })
      }
      total += heard[0]!
      const { confirmed, mispredicted } = pages[0]!.showing.progress()
      right += confirmed - mispredicted
    }
    // By the tick it is often right, and then nothing has to run again. By the dice it seldom is, because nodes come at random.
    if (by === "tick") expect(right).toBeGreaterThan(200)
    fair = true
    expect(most).toBeGreaterThan(30)
    expect(total).toBeGreaterThan(5)
  }))

  it.effect("compares its guess of a world that has ended", () => Effect.sync(() => {
    class Kiln extends Node.Service<Kiln>()("Kiln", {
      make: Effect.gen(function*() {
        const embers = yield* World.add("Embers", Embers)
        yield* Node.process(Effect.gen(function*() {
          yield* embers.change(world => { world.spawn(Hot, { heat: { heat: 1 } }) })
          if ((yield* Node.tick) === 20) yield* Node.free
        }))
      })
    }) {}
    class Shed extends Node.Service<Shed>()("Shed", { make: Effect.asVoid(Kiln.add("Kiln")) }) {}
    const match = hosted(Node.simulation(Shed, { authority: "server" }), Context.empty(), ["0"], {}, () => ({}))
    const page = match.page(["0"])
    for (let tick = 1; tick <= 40; tick++) {
      match.tick()
      page.take()
      page.ahead(4)
      expect(page.differs()).toBeUndefined()
    }
    expect(page.showing.progress().mispredicted).toBe(0)
  }))

  it.effect("goes on with the room while its page stands still", () => Effect.gen(function*() {
    const match = hosted(Cards, Context.empty(), ["0"], {}, tick => ({ [Pad.Draw.id]: tick === 90 })), { telling } = match.page(["0"])
    const [here, there] = yield* Transport.pair({ capacity: 512 })
    const tell = Effect.suspend(() => {
      match.tick()
      telling.hear(match.news, ["0"], match.state)
      return there.send(telling.packet(match.state)!)
    })
    yield* tell
    const page = yield* attend(Cards, here, Context.empty(), { match: "table" })
    for (let i = 0; i < 20; i++) yield* Effect.andThen(tell, Effect.yieldNow)
    // It takes what has come when its page asks, and not before, for as long as the page runs.
    expect(page.beat().tick).toBe(1)
    for (let i = 0; i < 100; i++) yield* Effect.andThen(tell, Effect.yieldNow)
    for (let i = 0; i < 20; i++) yield* Effect.yieldNow
    // Nothing has asked it, and it has all of it, so it does not have to catch up when the page returns.
    expect(page.beat().tick).toBe(match.state.tick)
  }))

  it.effect("shows none of a class that it has never seen, and a rule that runs ahead waits for the room", () => Effect.sync(() => {
    class Mole extends Node.Service<Mole>()("Mole", { make: Known.only(Known.nobody) }) {}
    class Bush extends Node.Service<Bush>()("Bush", { make: Effect.void }) {}
    class Garden extends Node.Service<Garden>()("Garden", {
      make: Effect.gen(function*() {
        const moles = yield* Node.group("Moles", Mole), bushes = yield* Node.group("Bushes", Bush)
        const ticks = yield* Node.state(0), calm = yield* Node.state(0)
        yield* Node.connect(Player.joined, () => Effect.andThen(moles.spawn(), bushes.spawn()))
        yield* Node.process(ticks.update(n => n + 1))
        yield* Node.process(Known.wait(Effect.flatMap(moles.all, all => all.length === 0 ? calm.update(n => n + 1) : Effect.void)))
        const count = <A>(all: Effect.Effect<readonly unknown[], A>) => Effect.map(all as Effect.Effect<readonly unknown[]>, all => all.length)
        return {
          moles: count(moles.all), found: Effect.map(moles.find(() => true) as Effect.Effect<Option.Option<unknown>>, Option.isSome),
          bushes: count(bushes.all), known: count(moles.known), ticks: ticks.get, calm: calm.get
        }
      })
    }) {}
    const match = hosted(Node.simulation(Garden, { authority: "server" }), Context.empty(), ["0"], {}, () => ({})), page = match.page(["0"])
    match.tick()
    page.take()
    page.ahead(3)
    const { view, sure } = page.showing.eye(["0"])!
    for (const at of [view, sure]) {
      expect(at.read((garden: any) => Effect.all([garden.moles, garden.found, garden.bushes, garden.known]) as Effect.Effect<unknown>)).toEqual([0, false, 1, 0])
    }
    // The mole is there, so a page that acts as if there were none would be wrong.
    expect(view.read((garden: any) => Effect.all([garden.ticks, garden.calm]) as Effect.Effect<unknown>)).toEqual([4, 0])
  }))

  it.effect("says so when its game is made in another way than the one of the room", () => Effect.sync(() => {
    const garden = (more: boolean) => {
      class Shed extends Node.Service<Shed>()("Shed", { make: Effect.gen(function*() {
        yield* Node.state(1)
        if (more) yield* Node.state(2)
      }) }) {}
      return Node.simulation(Shed, { authority: "server" })
    }
    const theirs = hosted(garden(true), Context.empty(), [], {}, () => ({})), mine = hosted(garden(false), Context.empty(), [], {}, () => ({}))
    theirs.tick()
    const packet = theirs.page([]).take()!
    expect(() => mine.page([]).showing.read(packet)).toThrow("made in another way here than in its room")
  }))
})
