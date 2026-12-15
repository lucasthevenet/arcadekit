import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Effect, Option, Result, Schema } from "effect"
import { Game, Scene, Tick } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Component, Prefab, Query, World } from "arcadekit/ecs"
import { Multiplayer } from "arcadekit/multiplayer"
import { Save } from "arcadekit/save"
import { Cancel, Cast, Skybloom, Spells } from "../examples/abilities.ts"

const Kit = Ability.define({
  name: "Flight",
  resources: { energy: 8, focus: 3 },
  groups: { wing: 4 },
  abilities: {
    Boost: { cooldown: 30, charges: { max: 2 } },
    Hop: { cooldown: 1, charges: { max: 3, recharge: 5 } },
    Lift: { cost: { energy: 3, focus: 1 }, group: "wing", cooldown: 2 },
    Glide: { group: "wing", windup: 1, recovery: 2 },
    Land: {
      target: Schema.Struct({ pad: Schema.FiniteFromString }), windup: 2, recovery: 2, cooldown: 9,
      channel: { pulses: 3, every: 2 }, charges: { max: 2, recharge: 6 }, cost: { energy: 2 }
    },
    Beacon: { target: Schema.String, windup: 2, interruptible: false }
  }
})
type State = typeof Kit.schema.Type
const ok = Result.getOrThrow
const use = (s: State, r: typeof Kit.request.Type) => ok(Kit.cast(s, r))
const refused = (s: State, r: typeof Kit.request.Type) => {
  const result = Kit.cast(s, r)
  assert.ok(Result.isFailure(result))
  assert.ok(Schema.is(Kit.failure)(result.failure))
  const status = Kit.status(s, r._tag)
  assert.equal(status.ready, false)
  assert.deepEqual(status.failure, result.failure)
  return result.failure
}
function advance(state: State, ticks: number) {
  for (let i = 0; i < ticks; i++) state = Kit.step(state).state
  return state
}
const boost = { _tag: "Boost" } as const
const land = { _tag: "Land", target: { pad: 7 } } as const
const hop = { _tag: "Hop" } as const

test("an instant boost cast on tick 1 is ready on tick 31, and finite charges require a grant", () => {
  const initial = Kit.initial()
  assert.equal(Kit.step(initial).state, initial)
  const cast = use(initial, boost)
  assert.deepEqual(refused(cast, boost), { _tag: "Busy", ability: "Boost", remaining: 1 })
  const first = Kit.step(cast)
  assert.deepEqual(first.pulse, { request: boost, index: 0, total: 1 })
  assert.equal(first.state.active, null)
  assert.equal(first.state.timers.Boost.charges, 1)
  assert.deepEqual(refused(first.state, boost), { _tag: "Cooldown", remaining: 29 })
  const before = advance(first.state, 28)
  assert.deepEqual(refused(before, boost), { _tag: "Cooldown", remaining: 1 })
  const ready = advance(before, 1)
  assert.equal(Kit.status(ready, "Boost").ready, true)
  const spent = advance(use(ready, boost), 30)
  assert.deepEqual(refused(spent, boost), { _tag: "NoCharges", remaining: null })
  assert.equal(Kit.grant(spent, "Boost", 10).timers.Boost.charges, 2)
  assert.equal(initial.timers.Boost.charges, 2)
  assert.equal(Kit.step(spent).state, spent)
})

test("shared cooldowns and multi-resource costs apply together, with explicit bounded gains", () => {
  const low = Kit.initial({ focus: 0 })
  assert.deepEqual(refused(low, { _tag: "Lift" }), {
    _tag: "InsufficientResource", resource: "focus", needed: 1, available: 0
  })
  assert.equal(low.resources.energy, 8)
  const paid = use(Kit.gain(low, "focus", 1), { _tag: "Lift" })
  assert.deepEqual(paid.resources, { energy: 5, focus: 0 })
  assert.equal(Kit.gain(paid, "energy", 20).resources.energy, 8)
  assert.equal(Kit.gain(low, "energy", 1), low)
  const next = advance(paid, 1)
  assert.deepEqual(refused(next, { _tag: "Lift" }), { _tag: "Cooldown", remaining: 1 })
  assert.deepEqual(refused(next, { _tag: "Glide" }), { _tag: "SharedCooldown", group: "wing", remaining: 3 })
  assert.equal(Kit.status(next, "Boost").ready, true)
  assert.equal(Kit.status(advance(next, 3), "Glide").ready, true)
})

test("charges recharge serially and spending again never restarts a partially elapsed interval", () => {
  let s = Kit.initial()
  for (let i = 0; i < 3; i++) s = advance(use(s, hop), 1)
  assert.deepEqual(refused(s, hop), { _tag: "NoCharges", remaining: 2 })
  const granted = Kit.grant(s, "Hop")
  assert.deepEqual(granted.timers.Hop, { charges: 1, recharge: 2, cooldown: 0 })
  assert.deepEqual(Kit.grant(granted, "Hop", 2).timers.Hop, Kit.initial().timers.Hop)
  assert.deepEqual(advance(s, 2).timers.Hop, { charges: 1, recharge: 5, cooldown: 0 })
  assert.deepEqual(advance(s, 7).timers.Hop, { charges: 2, recharge: 5, cooldown: 0 })
  assert.deepEqual(advance(s, 12).timers.Hop, Kit.initial().timers.Hop)
})

test("windup, channel and recovery survive checkpoints before and after each pulse", () => {
  const encode = Schema.encodeSync(Kit.schema)
  const restore = Schema.decodeUnknownSync(Kit.schema)
  const raw = { _tag: "Land" as const, target: { pad: 7 } }
  let live = use(Kit.initial(), raw)
  raw.target.pad = 99
  const emitted = []
  for (let tick = 1; tick <= 10; tick++) {
    const wire = encode(live)
    if (tick <= 7) assert.deepEqual(wire.active?.request, { _tag: "Land", target: { pad: "7" } })
    const restored = restore(JSON.parse(JSON.stringify(wire)))
    const frame = Kit.step(live)
    assert.deepEqual(Kit.step(restored), frame)
    live = frame.state
    if (frame.pulse) {
      assert.deepEqual(frame.pulse.request, land)
      assert.equal(frame.pulse.total, 3)
      assert.ok(Schema.is(Kit.pulse)(frame.pulse))
      emitted.push([tick, frame.pulse.index])
    }
    if (tick === 7) assert.deepEqual(refused(live, boost), { _tag: "Recovering", remaining: 2 })
    if (tick === 8) assert.deepEqual(refused(live, land), { _tag: "Recovering", remaining: 1 })
    if (tick === 9) assert.equal(Kit.status(live, "Land").ready, true)
  }
  assert.deepEqual(emitted, [[3, 0], [5, 1], [7, 2]])
  assert.equal(live.resources.energy, 6)
  assert.ok(Object.isFrozen(live.timers.Land))
})

test("cancel stops remaining pulses without refunding costs, uses or cooldowns", () => {
  const cast = use(Kit.initial(), land)
  for (const elapsed of [0, 1, 3, 6]) {
    const mid = advance(cast, elapsed)
    const canceled = ok(Kit.cancel(mid))
    assert.equal(canceled.active, null)
    assert.equal(canceled.timers, mid.timers)
    assert.equal(canceled.resources.energy, 6)
    assert.equal(canceled.timers.Land.cooldown, 9 - elapsed)
    assert.equal(Kit.step(canceled).pulse, null)
    assert.deepEqual(Result.getFailure(Kit.cancel(canceled)), Option.some({ _tag: "Idle" }))
  }
  const beacon = use(Kit.initial(), { _tag: "Beacon", target: "east" })
  assert.deepEqual(Result.getFailure(Kit.cancel(beacon)), Option.some({ _tag: "Uninterruptible", ability: "Beacon" }))
  assert.equal(Kit.step(advance(beacon, 2)).pulse?.request._tag, "Beacon")
})

test("simple kits need no pools or groups, and definitions copy the caller's configuration", () => {
  const charges = { max: 2, recharge: 4 }
  const solo = Ability.define({ name: "Solo", abilities: { Leap: { charges } } })
  charges.max = 50
  assert.equal(solo.get("Leap").charges?.max, 2)
  const s = solo.initial()
  const fired = solo.step(ok(solo.cast(s, { _tag: "Leap" })))
  assert.equal(fired.state.timers.Leap.charges, 1)
  assert.deepEqual(Schema.decodeUnknownSync(solo.schema)(JSON.parse(JSON.stringify(fired.state))), fired.state)
  assert.ok(Schema.is(solo.id)("Leap"))
  assert.equal(Schema.is(solo.id)("Other"), false)
})

test("invalid definitions, impossible timers, unsafe numbers and malformed targets are rejected", () => {
  const bad = (rules: object) => Ability.define({ name: "Def", abilities: { A: rules } })
  for (const rule of [
    { cooldown: -1 }, { windup: 1.2 }, { recovery: Infinity }, { charges: { max: 0 } },
    { charges: { max: 1, recharge: 0 } }, { group: "missing" }, { cost: { mana: 1 } },
    { channel: { pulses: 0, every: 5 } }, { channel: { pulses: 2, every: 0 } },
    { target: 12 }, { cost: null }, { cost: 1 },
    { channel: { pulses: 3, every: Number.MAX_SAFE_INTEGER } }, { interruptible: 0 }
  ]) assert.throws(() => bad(rule))
  assert.throws(() => Ability.define({ name: "Def", abilities: {} }))
  assert.throws(() => Ability.define({ name: "Def", resources: { mana: 1 }, abilities: { A: { cost: { mana: 2 } } } }))
  assert.throws(() => Kit.initial({ energy: -1 }))
  assert.throws(() => Kit.initial({ energy: 9 }))
  assert.throws(() => Kit.initial({ missing: 1 } as never))
  const s = Kit.initial()
  assert.throws(() => Kit.gain(s, "focus", NaN))
  assert.throws(() => Kit.grant(s, "Glide"))
  assert.throws(() => Kit.grant(s, "Hop", 0))
  assert.throws(() => Kit.status(s, "missing" as never))
  for (const request of [{ _tag: "Land" }, { _tag: "Beacon", target: 7 }, { _tag: "Glide", target: null }, { _tag: "Other" }]) {
    assert.throws(() => Kit.cast(s, request as never))
  }
  const wire = Schema.encodeSync(Kit.schema)(use(s, land))
  const read = Schema.decodeUnknownSync(Kit.schema, { onExcessProperty: "error" })
  for (const patch of [
    { name: "Other" }, { resources: { focus: 0 } }, { resources: { ...wire.resources, focus: 4 } },
    { groups: { wing: 5 } }, { active: { ...wire.active, elapsed: 7 } }, { recovery: 1 },
    { active: null, recovery: 3 }, { timers: {} }
  ]) assert.throws(() => read({ ...wire, ...patch }))
  for (const patch of [{ charges: 3 }, { charges: null }, { recharge: 0 }, { recharge: 7 }, { cooldown: 4 }]) {
    assert.throws(() => read({ ...wire, timers: { ...wire.timers, Land: { ...wire.timers.Land, ...patch } } }))
  }
  assert.throws(() => Kit.step({ ...s, recovery: -1 }))
  assert.throws(() => Kit.step({ ...s, resources: { ...s.resources, extra: 10 } } as State))
  assert.throws(() => Kit.step({ ...s, active: { request: { _tag: "Glide", target: "extra" }, elapsed: 0 } } as State))
  assert.equal(Schema.is(Kit.pulse)({ request: land, index: 3, total: 3 }), false)
  assert.equal(Schema.is(Kit.pulse)({ request: land, index: 1, total: 2 }), false)
})

test("ECS actors keep separate timers and typed targets in checkpoint and durable save codecs", async () => {
  const powers = Component.value("Powers", Kit.schema)
  const player = Prefab.make("Player", { powers })
  const actors = Query.make({ read: { powers } })
  const flight = Scene.define({
    name: "Formation", clock: Tick.fixed(60), model: Schema.Int, world: World.define({ components: [powers] })
  }).logic({
    init({ world }) {
      world.spawn(player, { powers: use(Kit.initial(), land) })
      world.spawn(player, { powers: Kit.initial() })
      return 0
    },
    step({ model, world }) {
      let total = model
      for (const row of world.rows(actors)) {
        const { state, pulse } = Kit.step(row.powers)
        if (pulse?.request._tag === "Land") total += pulse.request.target.pad
        world.set(row.entity, powers, state)
      }
      return total
    }
  })
  let live = flight.initial({})
  for (let i = 0; i < 4; i++) live = flight.step(live).state
  assert.equal(live.model, 7)
  const mid = live.world.rows(actors)[0]!.powers
  assert.equal(live.world.rows(actors)[1]!.powers.resources.energy, 8)
  let restored = await Effect.runPromise(flight.restore(flight.checkpoint(live)))
  for (let i = 0; i < 8; i++) {
    live = flight.step(live).state
    restored = flight.step(restored).state
    assert.equal(flight.checkpoint(live), flight.checkpoint(restored))
  }
  assert.equal(restored.model, 21)
  const profile = Save.define("flight", { version: 1, schema: Kit.schema })
  await Effect.runPromise(Effect.gen(function*() {
    yield* profile.write({ slot: "A", expectedRevision: 0, value: mid })
    const saved = Option.getOrThrow(yield* profile.read("A")).value
    assert.deepEqual(Kit.step(saved), Kit.step(mid))
  }).pipe(Effect.provide(Save.memory)))
})

test("restarting a partly completed channel awards light only for new growth", () => {
  const rain = new Cast({ request: { _tag: "Rain", target: 1 } })
  const beam = new Cast({ request: { _tag: "Sunbeam", target: 1 } })
  let state = Skybloom.initial({})
  const step = (...actions: Array<Cast | Cancel>) => {
    const frame = Skybloom.step(state, { actions })
    state = frame.state
    return frame.receipts.map(r => r._tag === "Accepted" ? r.events[0]!._tag :
      r.reason._tag === "Blocked" ? r.reason.reason._tag : r.reason._tag)
  }
  assert.deepEqual(step(beam, rain, rain), ["InvalidTarget", "Started", "Busy"])
  while (state.tick < 36) step()
  step(beam)
  while (state.tick < 72) step()
  assert.equal(state.model.trees[1].growth, 1)
  assert.deepEqual(step(new Cancel(), beam), ["Interrupted", "Started"])
  // At tick 130 the second pulse finishes the tree. The third pulse at 157 has no work left.
  while (state.tick < 130) step()
  assert.equal(state.model.spells.resources.light, 3)
  assert.equal(state.model.spells.active?.request._tag, "Sunbeam")
  while (state.tick < 165) step()
  assert.equal(state.model.trees[1].grewAt, 130)
  assert.equal(state.model.spells.resources.light, 3)
  assert.deepEqual(step(beam), ["InvalidTarget"])
})

test("a late cancellation rolls back predicted growth and light for the host and both players", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const rules = Multiplayer.define(Game.fromScene(Skybloom), {
      players: ["keeper", "wind"], input: {}, hashInterval: 1,
      command: Schema.Union([Spells.request, Schema.TaggedStruct("Cancel", {})]),
      batch: ({ order, players }) => ({
        actions: order.flatMap(p => players[p].commands.map(request =>
          request._tag === "Cancel" ? new Cancel() : new Cast({ request })))
      })
    })
    const host = yield* Multiplayer.host(rules, {}, { match: "garden" })
    const snapshot = yield* host.snapshot
    const keeper = yield* Multiplayer.client(rules, "keeper", snapshot)
    const wind = yield* Multiplayer.client(rules, "wind", snapshot)
    let reference = Skybloom.initial({})
    for (let tick = 1; tick <= 60; tick++) {
      const commands: Array<typeof Spells.request.Type> = tick === 1 ? [{ _tag: "Rain", target: 0 }] :
        tick === 37 ? [{ _tag: "Sunbeam", target: 0 }] : []
      reference = Skybloom.step(reference, { actions: commands.map(request => new Cast({ request })) }).state
      yield* host.receive("keeper", (yield* keeper.step({ commands })).packet)
      yield* host.step()
      const packet = yield* host.confirm()
      yield* keeper.receive(packet)
      yield* wind.receive(packet)
    }
    let delayed
    for (let tick = 61; tick <= 70; tick++) {
      const cancel = tick === 64
      reference = Skybloom.step(reference, { actions: cancel ? [new Cancel()] : [] }).state
      const { packet } = yield* wind.step({ commands: cancel ? [{ _tag: "Cancel" }] : [] })
      if (cancel) delayed = packet
      yield* keeper.step()
      yield* host.step()
    }
    assert.ok(delayed)
    const predicted = yield* host.read(s => s.predicted.model)
    assert.equal(predicted.spells.resources.light, 1)
    assert.equal(predicted.trees[0].growth, 1)
    const correction = yield* host.receive("wind", delayed)
    assert.deepEqual(correction.rollback, { from: 64, through: 70 })
    const corrected = yield* host.read(s => s.predicted.model)
    assert.equal(corrected.spells.resources.light, 0)
    assert.equal(corrected.trees[0].growth, 0)
    for (let i = 0; i < 10; i++) {
      const packet = yield* host.confirm()
      yield* keeper.receive(packet)
      yield* wind.receive(packet)
    }
    const expected = Skybloom.checkpoint(reference)
    assert.equal(yield* host.checkpoint, expected)
    assert.equal(yield* keeper.checkpoint, expected)
    assert.equal(yield* wind.checkpoint, expected)
  }))))
