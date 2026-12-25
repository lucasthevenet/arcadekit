/** Rules: the order they run in, what a definition refuses, and what `$` keeps from outliving its rule. */
import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Behavior, Component, Entity, Field, Input, Query, Resource, Scene, Session, System, World } from "arcadekit"
import { Story } from "arcadekit/testing"
import { RecordDelivery, Delivered, Drift, Frozen, Movers, Position, Velocity } from "./fixtures/couriers/couriers.ts"

const Particle = Entity.make("Particle", { has: { p: Position, v: Velocity }, can: { frozen: Frozen } })
const data = (x: number) => ({ p: { x, y: -x }, v: { x: 1, y: 2 } })
const nothing = () => {}
const planOf = (entities: readonly Entity.Any[], systems: readonly System.Any[] = []) => World.make({ entities, systems }).plan

it("rules run by phase, then by the order somebody chose, then writers before changers before readers", () => {
  const motion = { phase: "motion", queries: { movers: Movers } } as const
  const Later = System.make("Later", { ...motion, after: [Drift], step: nothing })
  const Third = System.make("Third", { ...motion, after: [Later], step: nothing })
  const Cleanup = System.make("Cleanup", { phase: "cleanup", step: nothing })
  const Bend = Behavior.make("Bend", { change: { v: Velocity }, phase: "motion", step: nothing })
  const Push = Behavior.make("Push", { write: { v: Velocity }, phase: "motion", step: nothing })
  const parts = { p: Position, v: Velocity }
  const Mover = Entity.make("Mover", { has: { ...parts, drift: Drift, bend: Bend, push: Push }, phase: "motion", step: nothing })
  assert.deepEqual(planOf([Mover]), ["Push", "Bend", "Drift", "Mover"])
  const Plain = Entity.make("Plain", { has: { ...parts, drift: Drift } })
  // The order of the lists does not matter.
  for (const systems of [[Cleanup, Third, Later], [Later, Third, Cleanup]]) {
    assert.deepEqual(planOf([Plain], systems), ["Drift", "Later", "Third", "Cleanup"])
  }

  const Rival = System.make("Rival", { ...motion, step: nothing })
  assert.throws(() => planOf([Plain], [Rival]), /both write Position in motion, in no order\. Use change/)
  assert.throws(() => planOf([Plain], [Later, Later]), /Later is listed twice/)
  assert.throws(() => planOf([Plain], [System.make("Early", { phase: "cleanup", before: [Drift], step: nothing })]),
    /Early runs in cleanup, so it cannot come before Drift in motion/)
  const Chicken: System.Any = System.make("Chicken", { before: [Cleanup], after: [Cleanup], step: nothing })
  assert.throws(() => planOf([Plain], [Chicken, Cleanup]), /cannot come before|comes before itself/)
  const Loop = System.make("Loop", { ...motion, before: [Third], after: [Third], step: nothing })
  assert.throws(() => planOf([Plain], [Third, Later, Loop]), /comes before itself/)
  assert.throws(() => System.make("Never", { every: 0, step: nothing }), /cannot step every 0 ticks/)
  assert.throws(() => planOf([Plain, Entity.make("Plain", {})]), /Two different parts of this world are called Plain/)
  // Two rules that work on different kinds of entity never meet.
  const Other = Entity.make("Other", { has: { p: Position, v: Velocity } })
  const Only = System.make("Only", {
    phase: "motion", queries: { others: { write: { p: Position }, with: [Other] } }, step: nothing
  })
  assert.deepEqual(planOf([Plain, Other], [Only]).toSorted(), ["Drift", "Only"])
})

it("a definition says what is wrong with it", () => {
  const Bare = Entity.make("Bare", { has: { p: Position, drift: Drift } } as never) as Entity.Any
  assert.throws(() => planOf([Bare]), /Drift needs Velocity\. Add it to has of Bare/)
  assert.throws(() => Behavior.make("Odd", { write: { state: Position } } as never), /calls a part state, which is a name of \$/)
  assert.throws(() => Behavior.make("Odd", { read: { a: Position }, write: { a: Velocity } }), /calls two parts a/)
  assert.throws(() => Behavior.make("Odd", { write: { frozen: Frozen } } as never), /writes the mark Frozen/)
  assert.throws(() => Behavior.make("Odd", { accepts: [Delivered] } as never), /accepts Delivered and does not handle it in on/)
  assert.throws(() => Behavior.make("Odd", { on: { Boo: nothing } } as never), /handles Boo/)
  assert.throws(() => Behavior.make("Odd", { stpe: nothing } as never), /unknown option stpe/)
  assert.throws(() => Behavior.make("Odd", { step: nothing, chunk: nothing } as never), /both a step and a chunk/)
  assert.throws(() => Query.make({ with: [Frozen], without: [Frozen] }), /asks for Frozen and refuses it/)
  assert.throws(() => Query.make({ read: { entity: Velocity } }), /entity/)
  const Lost = System.make("Lost", { queries: { lost: { with: [Component.make("Nowhere")] } }, step: nothing })
  assert.throws(() => planOf([Particle], [Lost]), /Lost looks for lost, and no entity of this scene can be one/)
})

it("a scene has to say what it does with the messages of its rules", () => {
  const Tell = System.make("Tell", { emits: [Delivered], step: nothing })
  assert.throws(() => Scene.simulation({ name: "Deaf", systems: [Tell] } as never).logic({} as never), /Delivered/)
})

it.effect("what a rule and a scene were given expires, and nothing that is read can be set", () => Effect.gen(function*() {
  const Global = Resource.make("Global", Schema.Int, () => 2)
  const captured: Array<() => unknown> = []
  const Inspect = System.make("Inspect", {
    phase: "motion", queries: { movers: Movers }, read: { n: Global },
    step: $ => {
      $.queries.movers.forEach(row => {
        const { p, v, entity } = row
        assert.throws(() => Reflect.set(v, "x", 9), /Cannot set/)
        assert.throws(() => Reflect.set($, "n", 4), /Cannot set Global/)
        p.x++
        captured.push(() => p.x, () => v.y, () => $.despawn(entity))
      })
      captured.push(() => $.n, () => $.queries.movers.forEach(() => {}), () => $.random())
    }
  })
  const Look = Behavior.make("Look", {
    read: { v: Velocity }, step: $ => {
      assert.throws(() => Reflect.set($.v, "x", 9), /Cannot set/)
      captured.push(() => $.v.x, () => $.entity, () => $.despawn())
    }
  })
  const Watched = Entity.make("Watched", { has: { p: Position, v: Velocity, look: Look } })
  const Test = Scene.simulation({ name: "Test", entities: [Watched], systems: [Inspect] })
  const story = yield* Story.simulate(Test.logic({
    init({ world }) {
      world.spawn(Watched, data(1))
      captured.push(() => world.spawn(Watched, data(3)))
    },
    step: $ => $.tick === 1 ? $.write(world => { captured.push(() => world.spawn(Watched, data(4))) }) : $
  }))
  story.tick()
  assert.equal(captured.length, 11)
  for (const access of captured) assert.throws(access, /expired|only valid|is over/)
  assert.equal(story.world(Test)!.rows(Movers)[0]!.p.x, 2)
}))

it.effect("chunks and steps agree on holes, multiple blocks and a tail without exposing live buffers", () => Effect.gen(function*() {
  let leaked: Int32Array | undefined
  let readEntity: (() => unknown) | undefined
  const Bulk = Behavior.make("Bulk", {
    read: { v: Velocity }, write: { p: Position }, without: [Frozen], phase: "motion",
    chunk: ({ p, v, length, entity }) => {
      assert.equal(p.x.length, length)
      assert.equal(entity(0).index, p.x[0])
      for (let i = 0; i < length; i++) {
        p.x[i] = p.x[i]! + v.x[i]!
        p.y[i] = p.y[i]! + v.y[i]!
      }
      leaked = p.x
      readEntity = () => entity(0)
      ;(v.x as Int32Array).fill(9)
    }
  })
  const simulate = (rule: typeof Drift | typeof Bulk) => Effect.gen(function*() {
    const Mote = Entity.make("Mote", { has: { p: Position, v: Velocity, rule }, can: { frozen: Frozen } })
    const Test = Scene.simulation({ name: "Motes", entities: [Mote] })
    const story = yield* Story.simulate(Test.logic({
      init({ world }) {
        for (let i = 0; i < 8300; i++) {
          world.spawn(Mote, { ...data(i), ...(i === 0 || i === 3 || i >= 8280 && i % 2 === 0) && { frozen: true } })
        }
      }
    }))
    const initial = story.world(Test)!
    story.tick()
    leaked?.fill(-1)
    assert.equal(initial.rows(Movers)[0]!.p.x, 1)
    return story.world(Test)!.rows(Query.make({ read: { pos: Position, vel: Velocity } }))
  })
  const result = yield* simulate(Bulk)
  assert.ok(readEntity)
  assert.throws(readEntity, /only valid/)
  assert.deepEqual(result, yield* simulate(Drift))
  assert.equal(result[0]!.pos.x, 0)
  assert.equal(result[1]!.pos.x, 2)
  assert.equal(result[1]!.vel.x, 1)
}))

it.effect("a rule that throws leaves no partial updates and the session keeps its last checkpoint", () => Effect.gen(function*() {
  const Break = System.make("Break", {
    queries: { movers: Movers },
    step: ({ queries }) => {
      queries.movers.forEach(({ p }) => { p.x++ })
      throw new Error("simulated failure")
    }
  })
  const Test = Scene.simulation({ name: "Test", entities: [Particle], systems: [Break] })
  const TestLogic = Test.logic({ init: ({ world }) => { world.spawn(Particle, data(42)) } })
  const story = yield* Story.simulate(TestLogic)
  const saved = story.checkpoint()
  assert.throws(() => story.tick(), /simulated failure/)
  assert.equal(story.checkpoint(), saved)
  const session = yield* Session.run(Session.local(TestLogic, { seats: 2 }))
  const start = session.checkpoint()
  const error = yield* Effect.flip(session.tick())
  assert.ok(error instanceof Session.TickFailed)
  assert.equal(error.tick, 1)
  assert.equal(session.checkpoint(), start)
  assert.equal(session.world(Test)!.rows(Movers)[0]!.p.x, 42)
}))

it.effect("fields are checked when they are set, and a rule cannot wait", () => Effect.gen(function*() {
  const Flags = Component.make("Flags", { n: Field.u8(), x: Field.f32(), on: Field.bool(false) })
  const Bits = Entity.make("Bits", { has: { flags: Flags }, can: { frozen: Frozen } })
  const world = World.make({ entities: [Bits] })
  const state = world.initial(w => { w.spawn(Bits, { flags: { n: 255, x: 0.1 }, frozen: true }) })
  const id = state.rows(Query.make({ with: [Frozen] }))[0]!.entity
  assert.deepEqual(state.get(id, Flags), { n: 255, x: Math.fround(0.1), on: false })
  assert.throws(() => world.edit(state, w => { w.set(id, Flags, { n: 256 }) }), /u8/)
  assert.throws(() => world.edit(state, w => { w.set(id, Flags, { x: Infinity }) }), /finite/)
  assert.throws(() => world.edit(state, w => { w.set(id, Flags, { on: 1 as never }) }), /true or false/)
  assert.throws(() => world.initial(w => { w.spawn(Bits, { flags: { n: 1 } } as never) }), /Bits\.flags: Flags needs a value for x/)
  // Attached again, a part starts afresh, and one that is taken away and given back in one phase stays.
  assert.ok(world.edit(state, w => { w.detach(id, Frozen); w.attach(id, Frozen) }).has(id, Frozen))
  assert.ok(world.edit(state, w => { w.attach(id, Frozen) }).has(id, Frozen))
  assert.throws(() => world.edit(state, w => { w.detach(id, Flags) }), /Bits cannot gain or lose Flags\. Add it to can/)
  const Late = System.make("Late", { step: (() => Promise.resolve()) as never })
  const story = yield* Story.simulate(Scene.simulation({ name: "Bad", systems: [Late] }).logic({}))
  assert.throws(() => story.tick(), /cannot wait/)
}))

it.effect("the scene hears what a rule tells it in order, once the rule is through", () => Effect.gen(function*() {
  let running = false
  const Tell = System.make("Tell", {
    phase: "contacts", emits: [Delivered, RecordDelivery],
    step: ({ emit, tick }) => {
      running = true
      emit(new RecordDelivery({ parcel: "first" }))
      emit(new Delivered({ parcel: "second", tick }))
      emit(new RecordDelivery({ parcel: "third" }))
      running = false
    }
  })
  const Test = Scene.simulation({ name: "Test", systems: [Tell], accepts: [RecordDelivery], emits: [Delivered] })
  const story = yield* Story.simulate(Test.logic({
    on: {
      RecordDelivery($, { parcel }) {
        assert.equal(running, false)
        return $.emit(new Delivered({ parcel, tick: $.tick }))
      }
    }
  }))
  story.tick()
  assert.deepEqual(story.emitted.map(fact => (fact.body as Delivered).parcel), ["first", "second", "third"])
}))

it.effect("the step of the scene runs after every phase, on a model nobody can change in place", () => Effect.gen(function*() {
  const Late = System.make("Late", {
    phase: "cleanup", emits: [RecordDelivery], step: ({ emit }) => { emit(new RecordDelivery({ parcel: "box" })) }
  })
  const Test = Scene.simulation({
    name: "Test", accepts: [RecordDelivery], model: Schema.Struct({ n: Schema.Int }), systems: [Late]
  })
  const story = yield* Story.simulate(Test.logic({
    init: () => ({ n: 4 }), step: $ => $.evolve({ n: n => n * 2 }),
    on: {
      RecordDelivery: $ => {
        assert.ok(Object.isFrozen($.model))
        return $.evolve({ n: n => n + 1 })
      }
    }
  }))
  story.tick()
  assert.deepEqual(story.model(Test), { n: 10 })
}))

it.effect("packed chunks use native integer widths and reject numbers that are not finite", () => Effect.gen(function*() {
  const Signal = Component.make("Signal", { sequence: Field.u8(), level: Field.f32(), ["__proto__"]: Field.i16() })
  const Advance = Behavior.make("Advance", {
    write: { s: Signal },
    chunk: ({ s, tick }) => {
      assert.ok(s.sequence instanceof Uint8Array)
      assert.ok(s.level instanceof Float32Array)
      assert.ok(Object.hasOwn(s, "__proto__"))
      s.sequence[0] = s.sequence[0]! + 1
      s.level[0] = tick === 1 ? 0.1 : Infinity
      s.__proto__[0] = -42
    }
  })
  const Sample = Entity.make("Sample", { has: { signal: Signal, advance: Advance } })
  const Test = Scene.simulation({ name: "Test", entities: [Sample] })
  const story = yield* Story.simulate(Test.logic({
    init: ({ world }) => { world.spawn(Sample, { signal: { sequence: 255, level: 0, ["__proto__"]: 1 } }) }
  }))
  story.tick()
  const value = story.world(Test)!.rows(Sample)[0]!.signal
  assert.equal(value.sequence, 0)
  assert.equal(value.level, Math.fround(0.1))
  assert.equal(value.__proto__, -42)
  assert.throws(() => story.tick(), /not finite/)
  assert.deepEqual(story.world(Test)!.rows(Sample)[0]!.signal, value)
}))

it.effect("a tree of rules that answer each other forever is a failed tick", () => Effect.gen(function*() {
  const Echo = Behavior.make("Echo", {
    accepts: [RecordDelivery], on: { RecordDelivery: ({ send, entity }, message) => { send(entity, message) } }
  })
  const Cave = Entity.make("Cave", { has: { echo: Echo }, step: ({ send, entity }) => { send(entity, new RecordDelivery({ parcel: "a" })) } })
  const Test = Scene.simulation({ name: "Test", entities: [Cave] })
  const story = yield* Story.simulate(Test.logic({ init: ({ world }) => { world.spawn(Cave) } }))
  assert.throws(() => story.tick(), /still answer each other/)
}))

it("a chosen input is told apart from a message of the same name", () => {
  const Pad = Input.actions("Clash", { Delivered: Input.button() })
  assert.throws(() => Behavior.make("Odd", { accepts: [Delivered], input: Pad, on: { Delivered: nothing } } as never), /both accepts and input/)
})
