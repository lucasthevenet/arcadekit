/** What a page of a game with `authority: "server"` is told in the cases that seldom come up: order, odd texts, age, and references. */
import { Context, Effect, Random, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Known, Message, Node, Node2D, Player } from "arcadekit"
import { Avoidance } from "arcadekit/navigation"
import { Tween } from "arcadekit/timeline"
import { equal, Reader, Writer } from "../dist/internal/kernel/bytes.js"
import { hosted } from "./hosted.ts"

const none = Context.empty(), still = () => ({}), authority = "server"
type Page = ReturnType<ReturnType<typeof hosted>["page"]>
/** The props of the nodes of a class, in the order in which they joined and in that of their groups, on the server or on the page. */
const membersOf = (page: Page, key: string, on: "server" | "page", state: ReturnType<typeof hosted>["state"]) => {
  const view = on === "server" ? page.part.of(state.game) : page.showing.eye(page.ids)!.view
  const all = view.tree.lease(view).nodes().filter(({ kind }) => kind.key === key), n = ({ props }: typeof all[number]) => (props as { readonly n: number }).n
  return { listed: all.map(n), joined: [...all].sort((a, b) => a.seq - b.seq).map(n) }
}

class Gem extends Node.Service<Gem>()("Gem", { make: ({ n }: { readonly n: number }) => Effect.succeed({ n }) }) {}

describe("a page that is told of what seldom comes up", () => {
  it("has the members of a group in their order when `make` gives one of them a random prop", () => {
    class Bag extends Node.Service<Bag>()("Bag", { make: Effect.gen(function*() {
      const gems = yield* Node.group("Gems", Gem)
      yield* gems.spawn({ n: yield* Random.next })
      yield* gems.spawn({ n: 2 })
      yield* Gem.add("Last", { n: 3 })
    }) }) {}
    class Shop extends Node.Service<Shop>()("Shop", { make: Effect.gen(function*() {
      const bags = yield* Node.group("Bags", Bag)
      yield* Node.after("100 millis", Effect.asVoid(bags.spawn()))
    }) }) {}
    const match = hosted(Node.simulation(Shop, { authority }), none, ["0"], {}, still), page = match.page(["0"])
    for (let i = 0; i < 20; i++) {
      match.tick()
      page.take()
    }
    const here = membersOf(page, "Gem", "page", match.state)
    expect(here).toEqual(membersOf(page, "Gem", "server", match.state))
    expect(here.joined).toEqual([expect.any(Number), 2, 3])
  })

  it.each([[0, 1, "oldest"], [0, 1, "youngest"], [12, 1, "oldest"], [12, 100, "oldest"]])("has nodes in their order that come into sight later than younger ones, with %i parts and %i at a time, the %s first", (parts, atOnce, first) => {
    class Leaf extends Node.Service<Leaf>()("Leaf", { make: Effect.void }) {}
    class Mole extends Node.Service<Mole>()("Mole", { make: Effect.fnUntraced(function*({ n }: { readonly n: number }) {
      const up = yield* Node.state(n === 60)
      yield* Known.only(Effect.flatMap(up.get, up => up ? Known.everybody : Known.nobody))
      for (let i = 0; i < parts; i++) yield* Leaf.add(`Leaf${i}`)
      yield* Node.process(Effect.flatMap(Node.tick, tick => tick > 5 + (first === "oldest" ? n : 59 - n) / atOnce ? up.set(true) : Effect.void))
    }) }) {}
    class Field extends Node.Service<Field>()("Field", { make: Effect.gen(function*() {
      const moles = yield* Node.group("Moles", Mole)
      yield* Node.connect(Player.joined, () => Effect.forEach(Array.from({ length: 61 }, (_, n) => n), n => moles.spawn({ n }), { discard: true }))
    }) }) {}
    const match = hosted(Node.simulation(Field, { authority }), none, ["0"], {}, still), page = match.page(["0"])
    for (let i = 0; i < 80; i++) {
      match.tick()
      page.take()
      expect(membersOf(page, "Mole", "page", match.state)).toEqual(membersOf(page, "Mole", "server", match.state))
    }
    expect(membersOf(page, "Mole", "page", match.state).listed).toHaveLength(61)
  })

  it("is not told since when a node is there that comes into sight", () => {
    const packets = (born: number) => {
      class Mole extends Node.Service<Mole>()("Mole", { make: Effect.gen(function*() {
        const up = yield* Node.state(false, { known: Known.nobody })
        yield* Known.only(Effect.flatMap(up.get as Effect.Effect<boolean>, up => up ? Known.everybody : Known.nobody))
        yield* Node2D.place({ x: 0, y: 0 })
        yield* Node.timeScale(1)
        yield* Tween.make(1)
        yield* Node.process(Effect.flatMap(Node.tick, tick => tick > 20 ? up.set(true) : Effect.void))
      }) }) {}
      class Field extends Node.Service<Field>()("Field", { make: Effect.gen(function*() {
        const moles = yield* Node.group("Moles", Mole)
        yield* Node.process(Effect.flatMap(Node.tick, tick => tick === born ? Effect.asVoid(moles.spawn()) : Effect.void))
      }) }) {}
      const match = hosted(Node.simulation(Field, { authority }), none, ["0"], {}, still), page = match.page(["0"])
      const all = Array.from({ length: 30 }, () => {
        match.tick()
        return Buffer.from(page.take()!).toString("hex")
      })
      return { all, moles: page.showing.eye(["0"])!.view.tree.nodes().filter(({ kind }) => kind.key === "Mole").length }
    }
    const early = packets(3)
    expect(early.moles).toBe(1)
    expect(packets(9)).toEqual(early)
  })

  it("is not told the number or the age of a unit that walks", () => {
    class Guard extends Node.Service<Guard>()("Guard", { make: Effect.gen(function*() {
      yield* Node2D.place({ x: 0, y: 0 })
      yield* Avoidance.unit({ radius: 1 })
    }) }) {}
    class Yard extends Node.Service<Yard>()("Yard", { make: Effect.gen(function*() {
      const guards = yield* Node.group("Guards", Guard)
      yield* Node.after("100 millis", Effect.asVoid(guards.spawn()))
    }) }) {}
    const match = hosted(Node.simulation(Yard, { authority }), none, ["0"], {}, still)
    for (let i = 0; i < 10; i++) match.tick()
    const guard = match.state.game.tree.lease(match.state.game).nodes().find(({ kind }) => kind.key === "Guard")!
    const { rank } = (guard.cells.find(cell => typeof cell === "object" && cell !== null && "turn" in cell) as { readonly turn: { readonly rank: number } }).turn
    for (const size of [2 ** 16, 2 ** 32]) {
      expect(rank % size).not.toBe(guard.id % size)
      expect(Math.floor(rank / size)).not.toBe(guard.born!.tick)
    }
  })

  it.each([false, true])("hears what a node says as it ends, and of whom (told late: %s)", late => {
    class Mole extends Node.Service<Mole>()("Mole", { make: Effect.gen(function*() {
      const died = yield* Node.signal<{ readonly who: Node.Ref }>()
      yield* Node.process(Effect.gen(function*() {
        if ((yield* Node.tick) !== 10) return
        yield* died.emit({ who: yield* Node.self })
        yield* Node.free
      }))
    }) }) {}
    class Field extends Node.Service<Field>()("Field", { make: Effect.gen(function*() {
      const moles = yield* Node.group("Moles", Mole)
      yield* Node.connect(Player.joined, () => moles.spawn())
    }) }) {}
    const match = hosted(Node.simulation(Field, { authority }), none, ["0"], {}, still), page = match.page(["0"]), kept = []
    let mole = 0
    for (let i = 1; i <= 12; i++) {
      match.tick()
      if (late && i > 7) kept.push(...match.news)
      else page.take()
      if (i === 7) mole = page.showing.eye(["0"])!.view.tree.nodes().find(({ kind }) => kind.key === "Mole")!.id
    }
    if (late) {
      page.telling.hear(kept, ["0"], match.state)
      page.showing.read(page.telling.packet(match.state)!)
    }
    expect(page.showing.beat().all[0]!.echoes.map(({ value }) => value)).toEqual([{ who: { node: mole } }])
  })

  it("names a node by a number that is never given to another one, and that is good on its own link alone", () => {
    class Flag extends Message.player("Flag", { at: Schema.Unknown }) {}
    class Mole extends Node.Service<Mole>()("Mole", { make: Node.after("200 millis", Node.free) }) {}
    class Field extends Node.Service<Field>()("Field", { make: Effect.gen(function*() {
      const moles = yield* Node.group("Moles", Mole)
      yield* Node.process(Effect.asVoid(moles.spawn()))
    }) }) {}
    const match = hosted(Node.simulation(Field, { accepts: [Flag], authority }), none, ["0"], {}, still), page = match.page(["0"])
    const given = new Map<number, number>()
    for (let i = 0; i < 60; i++) {
      match.tick()
      page.take()
      const moles = page.showing.eye(["0"])!.view.tree.nodes().filter(({ kind, freed }) => kind.key === "Mole" && !freed)
      const real = match.state.game.tree.lease(match.state.game).nodes().filter(({ kind }) => kind.key === "Mole")
      const meant = moles.map(({ id }) => page.telling.meant(page.showing.named(id)!))
      expect(meant).toEqual(real.map(({ id }) => id))
      moles.forEach(({ id }, at) => {
        const name = page.showing.named(id)!
        expect(given.get(name) ?? meant[at]).toBe(meant[at])
        given.set(name, meant[at]!)
      })
      // One that is gone means nothing, and neither does its real number.
      for (const [name, id] of given) if (!meant.includes(id)) expect(page.telling.meant(name)).toBeUndefined()
      for (const { id } of real) expect(page.telling.meant(id)).toBeUndefined()
    }
    expect(given.size).toBeGreaterThan(40)
  })

  it("gets every text as it is, also one that is no proper text", () => {
    const names = new Map<string, number>(), theirs: string[] = []
    const first = { "\ud800": 1, "\ud801": "\udc00x\ud83d", plain: "\ufeffgrüße 🎲", "": "" }, next = { ...first, plain: "\ud83d" }
    const whole = new Writer(names), change = new Writer(names)
    whole.value(first)
    change.change(first, next)
    const here = new Reader(whole.done(), theirs).value()
    expect(equal(here, first)).toBe(true)
    expect(equal(new Reader(change.done(), theirs).value(here), next)).toBe(true)
  })

  it("does not keep every name that players come up with", () => {
    const names = new Map<string, number>(), theirs: string[] = []
    for (let i = 0; i < 10_000; i += 100) {
      const value = Object.fromEntries(Array.from({ length: 100 }, (_, n) => [`name ${i + n}`, n])), to = new Writer(names)
      to.value(value)
      expect(new Reader(to.done(), theirs).value()).toEqual(value)
    }
    expect(names.size).toBe(4096)
    expect(theirs).toEqual([...names.keys()])
  })
})
