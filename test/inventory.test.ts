import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Option, Result, Schema } from "effect"
import { Input, Node, Player } from "arcadekit"
import { Component, Prefab, Query, World } from "arcadekit/ecs"
import { Crafting, Inventory } from "arcadekit/inventory"
import { Save } from "arcadekit/save"
import { Story } from "arcadekit/testing"
import { Brew, Deliver, MoonbrewGame, Satchel, coins } from "./fixtures/inventory/inventory.ts"
import { present } from "../packages/arcadekit/src/internal/kernel/players.js"
import { many, shared } from "./hosting.ts"

const items = { Clay: { stack: 4 }, Cup: { stack: 2 }, Mold: { stack: 1 }, Glass: { stack: 3 } }
const Bag = Inventory.define({ name: "Bag", slots: 4, items })
const Book = Crafting.define(Bag, {
  fire: { take: { Clay: 2 }, give: { Cup: 1 }, keep: { Mold: 1 } },
  recycle: { take: { Cup: 1 }, give: { Clay: 1, Glass: 1 } }
})
const ok = Result.getOrThrow
function failed<A, E>(result: Result.Result<A, E>) {
  assert.ok(Result.isFailure(result))
  assert.ok(Schema.is(Bag.failure)(result.failure))
  return result.failure
}

it("fill partial stacks before empty slots and consume later slots first, in canonical item order", () => {
  const state = Bag.initial({ Mold: 1, Clay: 5 })
  assert.deepEqual(state, Bag.initial({ Clay: 5, Mold: 1 }))
  assert.deepEqual(state.slots, [
    { item: "Clay", quantity: 4 }, { item: "Clay", quantity: 1 }, { item: "Mold", quantity: 1 }, null
  ])
  assert.equal(Bag.space(state, "Clay"), 7)
  assert.equal(Bag.space(state, "Mold"), 1)
  const moved = ok(Bag.move(state, 0, 3))
  const filled = ok(Bag.add(moved, { Clay: 4 }))
  assert.deepEqual(filled.slots.map(s => s?.quantity), [1, 4, 1, 4])
  assert.equal(Bag.count(filled, "Clay"), 9)
  const removed = ok(Bag.remove(filled, { Clay: 5 }))
  assert.deepEqual(removed.slots.map(s => s?.quantity), [1, 3, 1, undefined])
  assert.equal(removed.slots[2], state.slots[2])
  assert.equal(Bag.count(state, "Clay"), 5)
  assert.ok(Object.isFrozen(removed.slots) && Object.isFrozen(removed.slots[0]))
})

it("slot moves split, merge and swap whole stacks and never partially succeed", () => {
  const state = Bag.initial({ Clay: 4, Mold: 1 })
  const split = ok(Bag.move(state, 0, 2, 2))
  assert.deepEqual(split.slots.map(s => s?.quantity), [2, 1, 2, undefined])
  assert.deepEqual(ok(Bag.move(split, 2, 0)), state)
  const swap = ok(Bag.move(split, 0, 1))
  assert.deepEqual(swap.slots, [split.slots[1], split.slots[0], split.slots[2], null])
  assert.equal(ok(Bag.move(split, 0, 0)), split)
  assert.deepEqual(failed(Bag.move(split, 3, 1)), { _tag: "EmptySlot", slot: 3 })
  assert.deepEqual(failed(Bag.move(split, 0, 1, 1)), { _tag: "OccupiedSlot", slot: 1 })
  assert.deepEqual(failed(Bag.move(split, 2, 3, 3)), { _tag: "MissingItem", item: "Clay", needed: 3, available: 2 })
  const full = ok(Bag.add(split, { Clay: 2 }))
  assert.deepEqual(failed(Bag.move(full, 0, 2)), { _tag: "NoSpace", item: "Clay", needed: 4, available: 2 })
  assert.equal(Bag.count(full, "Clay"), 6)
  const less = ok(Bag.discard(split, 0, 1))
  assert.deepEqual(less.slots.map(s => s?.quantity), [1, 1, 2, undefined])
  assert.equal(ok(Bag.discard(less, 0)).slots[0], null)
  assert.equal(failed(Bag.discard(less, 0, 2))._tag, "MissingItem")
  assert.equal(failed(Bag.discard(less, 3))._tag, "EmptySlot")
  assert.throws(() => Bag.move(state, 0, undefined as never))
})

it("transfers commit both owners together and read quantities exactly once", () => {
  const source = Bag.initial({ Clay: 5, Mold: 1 })
  const target = Bag.initial({ Mold: 3 })
  assert.deepEqual(failed(Bag.transfer(source, target, { Clay: 4, Mold: 1 })),
    { _tag: "NoSpace", item: "Mold", needed: 1, available: 0 })
  assert.equal(Bag.count(source, "Clay"), 5)
  assert.equal(Bag.count(target, "Clay"), 0)
  let reads = 0
  const next = ok(Bag.transfer(source, target, { get Clay() { return ++reads } }))
  assert.equal(Bag.count(next.source, "Clay"), 4)
  assert.equal(Bag.count(next.target, "Clay"), 1)
  assert.equal(reads, 1)
  assert.equal(failed(Bag.transfer(target, source, { Clay: 2 }))._tag, "MissingItem")
})

it("crafting checks the final capacity, shares retained tools and never reuses output within a batch", () => {
  const full = Bag.initial({ Clay: 4, Glass: 6, Mold: 1 })
  assert.equal(Bag.space(full, "Cup"), 0)
  assert.deepEqual(failed(Book.craft(full, "fire")), { _tag: "NoSpace", item: "Cup", needed: 1, available: 0 })
  const cups = ok(Book.craft(full, "fire", 2))
  assert.equal(Bag.count(cups, "Cup"), 2)
  assert.equal(Bag.count(cups, "Mold"), 1)
  assert.equal(Bag.count(full, "Clay"), 4)
  assert.deepEqual(failed(Book.craft(Bag.initial({ Clay: 2 }), "fire")),
    { _tag: "MissingItem", item: "Mold", needed: 1, available: 0 })
  assert.equal(failed(Book.craft(cups, "recycle"))._tag, "NoSpace")
  assert.equal(Bag.count(cups, "Cup"), 2)
  const same = { take: { Cup: 1 }, give: { Cup: 2 } }
  assert.equal(failed(Bag.exchange(cups, same, 3))._tag, "MissingItem")
  assert.equal(failed(Bag.exchange(cups, { ...same, keep: { Cup: 2 } }))._tag, "MissingItem")
  assert.deepEqual(ok(Bag.exchange(full, { take: { Clay: 4 }, give: { Cup: 2 } })), cups)
})

it("compiled item limits and recipes are independent of their input objects", () => {
  const config = { Clay: { stack: 4 }, Cup: { stack: 1 } }
  const rules = { fire: { take: { Clay: 2 }, give: { Cup: 1 } } }
  const bag = Inventory.define({ name: "Pottery", slots: 2, items: config })
  const book = Crafting.define(bag, rules)
  config.Clay.stack = 99
  rules.fire.take.Clay = 99
  assert.equal(bag.limit("Clay"), 4)
  assert.equal(book.get("fire").take.Clay, 2)
  assert.ok(Object.isFrozen(book.get("fire").take))
  assert.equal(bag.count(ok(book.craft(bag.initial({ Clay: 2 }), "fire")), "Cup"), 1)
  assert.equal(Schema.is(book.recipe)("other"), false)
  assert.equal(Schema.is(bag.item)("other"), false)
  assert.equal(Schema.is(bag.slot)(2), false)
})

it("definitions reject invalid quantities, malformed states and unknown items or recipes", () => {
  const state = Bag.initial({ Clay: 4 })
  const read = Schema.decodeUnknownSync(Bag.schema)
  assert.deepEqual(read(JSON.parse(JSON.stringify(state))), state)
  assert.throws(() => read({ ...state, inventory: "Other" }))
  assert.throws(() => read({ ...state, slots: state.slots.slice(1) }))
  for (const bad of [{ item: "Clay", quantity: 5 }, { item: "Cup", quantity: 0 },
    { item: "Gold", quantity: 1 }, { item: "Mold", quantity: 0.2 }]) {
    const corrupt = { ...state, slots: [bad, null, null, null] }
    assert.throws(() => read(corrupt))
    assert.throws(() => Bag.count(corrupt as never, "Mold"))
  }
  for (const value of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => Inventory.define({ name: "P", slots: value, items }))
    assert.throws(() => Inventory.define({ name: "P", slots: 1, items: { Gem: { stack: value } } }))
    assert.throws(() => Bag.add(state, { Clay: value }))
    assert.throws(() => Bag.move(state, 0, 1, value))
    assert.throws(() => Book.craft(state, "fire", value))
  }
  assert.throws(() => Inventory.define({ name: "", slots: 1, items }))
  assert.throws(() => Inventory.define({ name: "P", slots: 1, items: {} }))
  assert.throws(() => Bag.initial({ Mold: 5 }))
  assert.throws(() => Bag.move(state, 0, 4))
  assert.throws(() => Bag.add(state, { Unknown: 1 } as never))
  assert.throws(() => Crafting.define(Bag, { fire: { take: {}, give: { Cup: 1 } } }))
  assert.throws(() => Crafting.define(Bag, { fire: { take: { Wood: 1 } as never, give: { Cup: 1 } } }))
  assert.throws(() => Book.craft(state, "invalid" as never))
  assert.throws(() => Book.craft(state, "fire", Number.MAX_SAFE_INTEGER))
  assert.equal(failed(Bag.add(state, { Cup: Number.MAX_SAFE_INTEGER }))._tag, "NoSpace")
})

it.effect("ECS owners and durable profiles preserve exact slots on restore", () => Effect.gen(function*() {
  const backpack = Component.value("Backpack", Bag.schema)
  const owner = Prefab.make("Owner", { backpack })
  const query = Query.make({ read: { backpack } })
  const initial = ok(Bag.move(Bag.initial({ Clay: 3 }), 0, 3, 2))
  const Stalls = World.define({ components: [backpack] })
  class Market extends Node.Service<Market>()("Market", {
    make: Effect.fnUntraced(function*() {
      const stalls = yield* World.add("Stalls", Stalls, world => {
        world.spawn(owner, { backpack: initial })
        world.spawn(owner, { backpack: Bag.initial() })
      })
      const owners = Effect.map(stalls.view, world => world.rows(query))
      yield* Node.process(Effect.gen(function*() {
        const [a, b] = yield* owners
        const next = ok(Bag.transfer(a!.backpack, b!.backpack, { Clay: 1 }))
        yield* stalls.change(world => {
          world.set(a!.entity, backpack, next.source)
          world.set(b!.entity, backpack, next.target)
        })
      }))
      return { owners }
    })
  }) {}
  const Game = Node.simulation(Market)
  const story = yield* Story.simulate(Game)
  const start = story.checkpoint()
  const restored = yield* Story.simulate(Game)
  restored.restore(start)
  assert.deepEqual(restored.read(market => market.owners)[0]!.backpack, initial)
  restored.tick()
  story.tick()
  assert.equal(restored.checkpoint(), story.checkpoint())
  const profile = Save.define("pack", { version: 1, schema: Bag.schema })
  yield* Effect.gen(function*() {
    yield* profile.write({ slot: "a", value: initial, expectedRevision: 0 })
    const bag = Option.getOrThrow(yield* profile.read("a")).value
    assert.deepEqual(bag, initial)
    assert.deepEqual(ok(Bag.add(bag, { Mold: 1 })), ok(Bag.add(initial, { Mold: 1 })))
  }).pipe(Effect.provide(Save.memory))
}))

it("random transfers and rearrangements conserve every item and agree with the capacity check", () => {
  let seed = 468
  const pick = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor(seed * n / 0x100000000)
  }
  let a = Bag.initial({ Clay: 5, Glass: 2 })
  let b = Bag.initial({ Mold: 1, Clay: 2, Cup: 3 })
  const total = (item: typeof Bag.item.Type) => Bag.count(a, item) + Bag.count(b, item)
  const start = Bag.items.map(total)
  const valid = Schema.is(Bag.schema)
  for (let i = 0; i < 2000; i++) {
    const item = Bag.items[pick(Bag.items.length)]!
    const quantity = pick(3) + 1
    const fits = quantity <= Bag.count(a, item) && quantity <= Bag.space(b, item)
    const result = Bag.transfer(a, b, { [item]: quantity })
    assert.equal(Result.isSuccess(result), fits)
    if (Result.isSuccess(result)) {
      a = result.success.source
      b = result.success.target
    }
    const moved = Bag.move(a, pick(4), pick(4), pick(2) ? 1 : undefined)
    if (Result.isSuccess(moved)) a = moved.success
    assert.ok(valid(a) && valid(b))
    assert.deepEqual(Bag.items.map(total), start)
    const swap = b
    b = a
    a = swap
  }
})


const me = Player.Id.make("first")
const rival = Player.Id.make("second")

it.effect("the same order cannot consume or pay twice, including twice in one tick", () => Effect.gen(function*() {
  const story = yield* Story.simulate(MoonbrewGame, { roster: [me] })
  const brew = new Brew({ recipe: "Rose" }), deliver = new Deliver({ recipe: "Rose" })
  for (const inputs of [[brew, brew], [deliver, deliver], [brew]]) {
    for (const input of inputs) story.raise(me, input)
    story.tick()
  }
  assert.deepEqual(story.emitted.map(fact => fact.tag),
    ["Brewed", "AlreadyBrewed", "Delivered", "Blocked", "AlreadyBrewed"])
  const shop = story.read(moonbrew => moonbrew.stock)
  assert.equal(coins(shop), 15)
  assert.equal(Satchel.count(shop.bag, "Moonleaf"), 1)
  assert.equal(Satchel.count(shop.delivered, "Rose"), 1)
}))

it.effect("a late brew rolls back a competing one without spending the shared stock twice", () => Effect.gen(function*() {
  const empty: Input.Frame = { actions: {}, groups: [] }
  const roster = [me, rival]
  const open = () =>
    shared(many(MoonbrewGame, { room: "shop", seats: 2 }))

  /** The frame each apprentice sends on tick 1, as it looks once it has crossed a network. */
  const asked = (player: Player.Id, recipe: "Rose" | "Dew") => Effect.gen(function*() {
    const source = yield* open()
    source.tell(player, new Brew({ recipe }))
    return JSON.parse(JSON.stringify(source.outgoing(player, empty))) as Input.Frame
  })
  const mine = yield* asked(me, "Rose")
  const theirs = yield* asked(rival, "Dew")

  const clean = yield* open()
  clean.line.enroll(1, present(roster))
  clean.line.submit(1, me, mine)
  clean.line.submit(1, rival, theirs)
  clean.line.advance()
  yield* clean.confirm(1)

  const bag = (game: typeof late) => game.read(shop => shop.stock).bag

  // The rival's brew lands first and is predicted on its own, then the frame that beats it to the stock arrives.
  const late = yield* open()
  late.line.enroll(1, present(roster))
  late.line.submit(1, rival, theirs)
  late.line.advance()
  assert.equal(Satchel.count(bag(late), "Dew"), 1)
  late.line.submit(1, me, mine)
  yield* late.confirm(1)

  assert.ok(late.progress().rollbacks > 0)
  assert.equal(late.checkpoint(), clean.checkpoint())
  // The first slot of the roster is served first, so the Rose takes the Moonleaf and the Dew goes short.
  assert.deepEqual(late.heard.map(fact => fact.tag), ["Brewed", "Blocked"])
  assert.equal(Satchel.count(bag(late), "Moonleaf"), 1)
  assert.equal(Satchel.count(bag(late), "Dew"), 0)
  assert.equal(Satchel.count(bag(late), "Rose"), 1)
}))
