import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Effect, Option, Result, Schema } from "effect"
import { Game, Scene, Tick } from "arcadekit"
import { Component, Prefab, Query, World } from "arcadekit/ecs"
import { Crafting, Inventory } from "arcadekit/inventory"
import { Multiplayer } from "arcadekit/multiplayer"
import { Save } from "arcadekit/save"
import { Book as Orders, Brew, coins, Deliver, Moonbrew, Satchel } from "../examples/inventory.ts"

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

test("fill partial stacks before empty slots and consume later slots first, in canonical item order", () => {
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

test("slot moves split, merge and swap whole stacks and never partially succeed", () => {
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

test("transfers commit both owners together and read quantities exactly once", () => {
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

test("crafting checks the final capacity, shares retained tools and never reuses output within a batch", () => {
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

test("compiled item limits and recipes are independent of their input objects", () => {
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

test("definitions reject invalid quantities, malformed states and unknown items or recipes", () => {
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

test("ECS owners and durable profiles preserve exact slots on restore", async () => {
  const backpack = Component.value("Backpack", Bag.schema)
  const owner = Prefab.make("Owner", { backpack })
  const query = Query.make({ read: { backpack } })
  const initial = ok(Bag.move(Bag.initial({ Clay: 3 }), 0, 3, 2))
  const scene = Scene.define({
    name: "Market", clock: Tick.fixed(30), model: Schema.Int, world: World.define({ components: [backpack] })
  }).logic({
    init({ world }) {
      world.spawn(owner, { backpack: initial })
      world.spawn(owner, { backpack: Bag.initial() })
      return 0
    },
    step({ world, model }) {
      const rows = world.rows(query)
      const a = rows[0]!, b = rows[1]!
      const next = ok(Bag.transfer(a.backpack, b.backpack, { Clay: 1 }))
      world.set(a.entity, backpack, next.source)
      world.set(b.entity, backpack, next.target)
      return model + 1
    }
  })
  const state = scene.initial({})
  const restored = await Effect.runPromise(scene.restore(scene.checkpoint(state)))
  assert.deepEqual(restored.world.rows(query)[0]!.backpack, initial)
  assert.equal(scene.checkpoint(scene.step(restored).state), scene.checkpoint(scene.step(state).state))
  const profile = Save.define("pack", { version: 1, schema: Bag.schema })
  await Effect.runPromise(Effect.gen(function*() {
    yield* profile.write({ slot: "a", value: initial, expectedRevision: 0 })
    const bag = Option.getOrThrow(yield* profile.read("a")).value
    assert.deepEqual(bag, initial)
    assert.deepEqual(ok(Bag.add(bag, { Mold: 1 })), ok(Bag.add(initial, { Mold: 1 })))
  }).pipe(Effect.provide(Save.memory)))
})

test("random transfers and rearrangements conserve every item and agree with the capacity check", () => {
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

test("the same order cannot consume or pay twice, including multiple actions in one tick", () => {
  const brew = new Brew({ recipe: "Rose" }), deliver = new Deliver({ recipe: "Rose" })
  const frame = Moonbrew.step(Moonbrew.initial({}), { actions: [brew, brew, deliver, deliver, brew] })
  assert.deepEqual(frame.receipts.map(r => r._tag === "Accepted" ? r.events[0]!._tag : r.reason._tag),
    ["Brewed", "AlreadyBrewed", "Delivered", "Blocked", "AlreadyBrewed"])
  assert.equal(coins(frame.state.model), 15)
  assert.equal(Satchel.count(frame.state.model.bag, "Moonleaf"), 1)
  assert.equal(Satchel.count(frame.state.model.delivered, "Rose"), 1)
})

test("late multiplayer crafting rolls back a competing brew without spending the shared stock twice", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const rules = Multiplayer.define(Game.fromScene(Moonbrew), {
      players: ["first", "second"], input: {}, command: Orders.recipe, hashInterval: 1,
      batch: ({ order, players }) => ({
        actions: order.flatMap(player => players[player].commands.map(recipe => new Brew({ recipe })))
      })
    })
    const host = yield* Multiplayer.host(rules, {}, { match: "shop" })
    const snapshot = yield* host.snapshot
    const first = yield* Multiplayer.client(rules, "first", snapshot)
    const second = yield* Multiplayer.client(rules, "second", snapshot)
    const early = yield* second.step({ commands: ["Dew"] })
    yield* host.receive("second", early.packet)
    yield* host.step()
    assert.equal(yield* host.read(s => Satchel.count(s.predicted.model.bag, "Dew")), 1)
    const late = yield* host.receive("first", (yield* first.step({ commands: ["Rose"] })).packet)
    assert.deepEqual(late.rollback, { from: 1, through: 1 })
    const packet = yield* host.confirm()
    yield* first.receive(packet)
    yield* second.receive(packet)
    const expected = Moonbrew.step(Moonbrew.initial({}), { actions: [new Brew({ recipe: "Rose" }), new Brew({ recipe: "Dew" })] })
    assert.equal(expected.receipts[1]!._tag, "Rejected")
    assert.equal(Satchel.count(expected.state.model.bag, "Moonleaf"), 1)
    assert.equal(Satchel.count(expected.state.model.bag, "Dew"), 0)
    assert.equal(yield* host.checkpoint, Moonbrew.checkpoint(expected.state))
    assert.equal(yield* first.checkpoint, yield* host.checkpoint)
    assert.equal(yield* second.checkpoint, yield* host.checkpoint)
  }))))
