/** Scenes that live in the world of a scene above them, and collections whose members come and go. */
import { strict as assert } from "node:assert"
import { Context, Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { type Input, Message, Player, Scene, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Component, Field, Phase, Query, System, World } from "arcadekit/ecs"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Property, Story } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { recordOf } from "../packages/arcadekit/src/internal/kernel/contract.js"
import type { AnyPanel } from "../packages/arcadekit/src/internal/kernel/paint.js"
import { program } from "../packages/arcadekit/src/internal/kernel/program.js"
import type { Input as Entered, State } from "../packages/arcadekit/src/internal/kernel/records.js"
import { Crate } from "./fixtures/derby/crate.ts"
import { Derby, DerbyLogic } from "./fixtures/derby/derby.ts"
import { Kart, KartLogic, Wheel } from "./fixtures/derby/kart.ts"
import { Shell } from "./fixtures/derby/shell.ts"
import { space } from "./fixtures/derby/space.ts"

const you = Player.Id.make("0")
const rival = Player.Id.make("1")
const paths = ({ state }: { readonly state: State }) => state.nodes.map(node => node.path)

describe("a derby of scenes that share one world", () => {
  it.effect("moves each kart with the input of its own player, in the tick of that input", () => Effect.gen(function*() {
    const story = yield* Story.simulate(DerbyLogic, { roster: [you, rival] })
    expect(paths(story)).toEqual(["Derby", "Derby/Kart:0", "Derby/Kart:1", "Derby/Crate:1", "Derby/Crate:2"])
    expect(story.world(Derby)!.size).toBe(6)
    story.hold(you, Wheel.Gas, true)
    story.tick()
    expect(story.parts(Kart, you)!.pose.x).toBeGreaterThan(-10)
    expect(story.parts(Kart, rival)!.pose.x).toBe(10)
  }).pipe(Effect.provide(Rapier2D.layer)))

  it.effect("fires a shell that damages whatever it hits and ends itself", () => Effect.gen(function*() {
    const story = yield* Story.simulate(DerbyLogic, { roster: [you, rival] })
    story.press(you, Wheel.Fire)
    expect(paths(story)).toContain("Derby/Shell:3")
    expect(story.world(Derby)!.size).toBe(7)
    story.tick(60)
    expect(story.model(Crate, 1)).toEqual({ health: 1 })
    expect(paths(story)).not.toContain("Derby/Shell:3")
    expect(story.world(Derby)!.size).toBe(6)
    // The second shell breaks the crate, the ones after it fly on and wreck the kart behind.
    for (let shot = 0; shot < 4; shot++) {
      story.press(you, Wheel.Fire)
      story.tick(90)
    }
    expect(story.model(Crate, 1)).toBeUndefined()
    expect(story.model(Derby)).toEqual({ broken: 1, wrecked: [rival] })
    // A key is never given out twice, so a late message cannot reach a stranger.
    story.press(you, Wheel.Fire)
    expect(paths(story).at(-1)).toBe("Derby/Shell:8")
    expect(story.model(Shell, 8)).toEqual({ left: 89 })
  }).pipe(Effect.provide(Rapier2D.layer)))

  it.effect("restores a checkpoint in the middle of a volley and goes on the same way", () => Effect.gen(function*() {
    const story = yield* Story.simulate(DerbyLogic, { roster: [you, rival] })
    story.hold(rival, Wheel.Gas, true)
    story.press(you, Wheel.Fire)
    story.tick(7)
    story.press(rival, Wheel.Fire)
    const saved = story.checkpoint()
    story.tick(80)
    const clean = story.checkpoint()
    story.restore(saved)
    expect(story.checkpoint()).toBe(saved)
    story.tick(80)
    expect(story.checkpoint()).toBe(clean)

    const edited = (change: (nodes: Record<string, unknown>[]) => void) => {
      const data = JSON.parse(saved) as { nodes: Record<string, unknown>[] }
      change(data.nodes)
      return () => story.restore(JSON.stringify(data))
    }
    const at = (nodes: Record<string, unknown>[], path: string) => nodes.find(node => node["path"] === path)!
    assert.throws(edited(nodes => { delete at(nodes, "Derby/Kart:0")["entity"] }), /without an entity/)
    assert.throws(edited(nodes => { at(nodes, "Derby/Kart:0")["entity"] = at(nodes, "Derby/Kart:1")["entity"] }), /entity of another/)
    assert.throws(edited(nodes => { at(nodes, "Derby/Kart:0")["entity"] = { index: 40, generation: 1 } }), /lost its body/)
    assert.throws(edited(nodes => { (at(nodes, "Derby")["spawned"] as { next: number }).next = 2 }), /out of order/)
    assert.throws(edited(nodes => { (at(nodes, "Derby")["spawned"] as { open: string[] }).open = ["shells"] }), /other collections/)
  }).pipe(Effect.provide(Rapier2D.layer)))

  it.effect("gives the same bytes when scenes are visited in reverse", () => Effect.gen(function*() {
    const services = yield* Effect.context<Physics2D.Engine>()
    const game = program(recordOf(DerbyLogic)!, { services: services as Context.Context<never> })
    const input = (tick: number): Entered => ({
      roster: [you, rival],
      frames: Object.fromEntries([you, rival].map((player, slot) => [player, {
        actions: {
          [Wheel.Gas.id]: { held: true, pressed: tick === 1 }, [Wheel.Steer.id]: slot ? 0.5 : -0.1,
          [Wheel.Fire.id]: { held: true, pressed: tick % 9 === 0 }
        }, groups: [], messages: []
      }]))
    })
    let there = game.start([you, rival]), back = there
    for (let tick = 1; tick <= 200; tick++) {
      there = game.tick(there, input(tick))
      back = game.tick(back, input(tick), { reverse: true })
      expect(game.compare(back)).toBe(game.compare(there))
    }
    expect(there.nodes[0]!.spawned!.next).toBeGreaterThan(30)
  }).pipe(Effect.provide(Rapier2D.layer)))

  it.effect("takes back a shell that a late frame says was fired sooner", () => Effect.gen(function*() {
    const empty: Input.Frame = { actions: {}, groups: [], messages: [] }
    const roster = [you, rival], fired = 6, length = 40
    const open = Session.run(Session.online(DerbyLogic, { room: "derby", seats: 2 }), { role: "client", authority: rival })
    const source = yield* open
    source.press(you, Wheel.Fire)
    const fire = JSON.parse(JSON.stringify(source.outgoing(you, empty))) as Input.Frame
    const clean = yield* open
    for (let tick = 1; tick <= length; tick++) {
      clean.line.enroll(tick, roster)
      clean.line.submit(tick, rival, tick === fired + 2 ? fire : empty)
      clean.line.submit(tick, you, tick === fired ? fire : empty)
      clean.line.advance()
      yield* clean.confirm(tick)
    }
    const slow = yield* open
    for (let tick = 1; tick <= length; tick++) {
      slow.line.enroll(tick, roster)
      slow.line.submit(tick, rival, tick === fired + 2 ? fire : empty)
      // Five ticks late, so the shell of the rival has the key and the place of yours for a while.
      const behind = tick - 5
      if (behind >= 1) slow.line.submit(behind, you, behind === fired ? fire : empty)
      slow.line.advance()
      if (behind >= 1) yield* slow.confirm(behind)
    }
    for (let tick = length - 4; tick <= length; tick++) {
      slow.line.submit(tick, you, empty)
      yield* slow.confirm(tick)
    }
    expect(slow.progress().rollbacks).toBeGreaterThan(0)
    expect(slow.checkpoint()).toBe(clean.checkpoint())
    expect(JSON.parse(clean.checkpoint()).nodes[0].spawned.next).toBe(5)
  }).pipe(Effect.scoped, Effect.provide(Rapier2D.layer)))

  it.effect("is drawn by the view of each scene, between the last tick and this one", () => Effect.gen(function*() {
    const seen = new Map<string, readonly number[]>()
    const KartPanel = Canvas.scene(KartLogic).make({
      view: h => {
        seen.set(h.key, [h.parts.pose.x, h.lerp((_, { pose }) => pose.x)])
        return null
      }
    })
    const DerbyPanel = Canvas.scene(DerbyLogic).make({ size: [320, 180], view: h => h.children.karts.each(KartPanel) })
    const Page = Scene.local({ name: "Page" })
    const PageView = Browser.scene(Page.logic({ children: () => ({ derby: Session.local(DerbyLogic, { seats: 2 }) }) }))
      .make({ view: h => h.main(h.children.derby(DerbyPanel)) })
    const story = yield* Story.run(PageView, { actions: [Wheel] })
    yield* story.hold(0, Wheel.Gas, true)
    yield* story.tick(20)
    const before = (yield* story.parts(Kart, you))!.pose.x
    yield* story.tick()
    const now = (yield* story.parts(Kart, you))!.pose.x
    const snapshot = (yield* story.view(Derby))!
    void (DerbyPanel as unknown as AnyPanel).paint(snapshot, { alpha: 0.25, dropped: 0, backlog: 0 }, [320, 180], { surface: snapshot })
    expect(now).toBeGreaterThan(before)
    expect(seen.get(you)![0]).toBe(now)
    expect(seen.get(you)![1]).toBeCloseTo(before + 0.25 * (now - before), 10)
  }).pipe(Effect.scoped, Effect.provide(Rapier2D.layer)))

  it.effect("holds under random input, with a restored copy beside it", () =>
    Property.check(DerbyLogic, {
      maxTicks: 60, runs: 10, checkpointEvery: 7, scenes: [Kart],
      // One entity for each scene that lives there, and the two walls.
      invariant: now => now.world(Derby)!.size === now.state.nodes.length - 1 + 2
    }).pipe(Effect.provide(Rapier2D.layer)))
})

it.effect("tests one entity alone, on a ground of its own", () => Effect.gen(function*() {
  const wall = Body.fixed({ shape: Shape.box(1, 10) })
  const story = yield* Story.scene(KartLogic, {
    key: you, props: { x: 0, y: 0, angle: 0 }, roster: [you],
    stubs: [
      Story.ground(space, world => { world.spawn(Body.prefab, Body.at(wall, { x: 5, y: 0 })) }),
      Story.stub(Shell, new Map<number, undefined>())
    ]
  })
  story.hold(you, Wheel.Gas, true)
  story.tick(240)
  expect(story.parts(Kart, you)!.pose.x).toBeGreaterThan(3)
  expect(story.parts(Kart, you)!.pose.x).toBeLessThan(4)
  story.press(you, Wheel.Fire)
  expect(story.spawned(Shell)).toEqual([{
    x: expect.closeTo(story.parts(Kart, you)!.pose.x + 1.3, 1), y: expect.closeTo(0, 1), vx: expect.closeTo(18, 1), vy: expect.closeTo(0, 1)
  }])
}).pipe(Effect.provide(Rapier2D.layer)))

// Without physics: the rules of a world of plain components.
const Spot = Component.struct("Spot", { x: Field.f32() })
const Loud = Component.tag("Loud")
const spots = Query.make({ write: { spot: Spot } })
const Drift = System.define("Drift", { phase: Phase.motion, query: spots })
  .make(({ rows }) => { rows.forEach(row => { row.spot.x += 1 }) })
const plain = World.define({ components: [Spot, Loud], systems: [Drift] })
class Poke extends Message.make("Poke", { by: Schema.Int }) {}

describe("what a resident reads and writes", () => {
  const Walker = Scene.simulation({
    name: "Walker", key: Schema.Int, model: Schema.Struct({ seen: Schema.Array(Schema.Finite), pokes: Schema.Int }),
    within: plain, parts: { spot: Spot, loud: Loud }, accepts: [Poke],
    shares: ({ parts }) => parts.spot.x
  })
  const WalkerLogic = Walker.logic({
    uses: [Walker],
    init: () => ({ seen: [], pokes: 0 }),
    parts: ({ key }) => ({ spot: { x: key * 100 } }),
    on: { Poke: ($, { by }) => $.put({ spot: ({ x }) => ({ x: x + by }) }).evolve({ pokes: n => n + 1 }) },
    step($) {
      const moved = $.put({ spot: ({ x }) => ({ x: x + 10 }) })
      const others = [...$.all(Walker)].map(([key, x]) => key * 1000 + x)
      return moved.evolve({ seen: others })
    }
  })
  const Field_ = Scene.simulation({
    name: "Field", world: plain, model: Schema.Struct({ told: Schema.Boolean, at: Schema.Array(Schema.Finite) })
  })
  const FieldLogic = Field_.logic({
    uses: [Walker],
    init: () => ({ told: false, at: [] }),
    children: () => ({ walkers: [1, 2].map(key => Scene.child(WalkerLogic, { key })) }),
    step($) {
      const next = $.evolve({ told: true, at: [...$.all(Walker).values()] })
      const first = $.world.rows(Query.make({ read: { spot: Spot }, with: [Loud] }))[0]!.entity
      return $.model.told ? next : next.tell(first, new Poke({ by: 5 }))
    }
  })

  it.effect("puts before the systems and shares what it held when the round began", () => Effect.gen(function*() {
    const story = yield* Story.simulate(FieldLogic)
    story.tick()
    // Ten from its own step, one from the system, five from the message after both.
    expect(story.parts(Walker, 1)!.spot.x).toBe(116)
    expect(story.parts(Walker, 2)!.spot.x).toBe(211)
    expect(story.parts(Walker, 1)!.loud).toBe(true)
    // Keys are the numbers the contract declares, and nobody sees a neighbour that has half moved.
    expect(story.model(Walker, 1)).toEqual({ seen: [2200], pokes: 1 })
    expect(story.model(Walker, 2)).toEqual({ seen: [1100], pokes: 0 })
    expect(story.model(Field_)!.at).toEqual([100, 200])
    story.tick()
    expect(story.model(Field_)!.at).toEqual([116, 211])
  }))

  it.effect("stops the tick when somebody else ends its entity or it puts what does not fit", () => Effect.gen(function*() {
    const Thief = Scene.simulation({ name: "Thief", world: plain })
    const steals = Thief.logic({
      children: () => ({ walker: Scene.child(WalkerLogic, { key: 1 }) }),
      step: $ => $.write(world => { world.despawn(world.rows(spots)[0]!.entity) })
    })
    const theft = yield* Story.simulate(steals)
    assert.throws(() => theft.tick(), /Thief\/Walker:1 lost its spot/)

    const Odd = Scene.simulation({ name: "Odd", within: plain, parts: { spot: Spot } })
    const odd = yield* Story.scene(Odd.logic({
      parts: () => ({ spot: { x: 0 } }), step: $ => $.put({ spot: { x: Number.NaN } })
    }), { stubs: [Story.ground(plain)] })
    assert.throws(() => odd.tick(), /Odd has invalid parts at tick 1: Expected a finite f32/)
  }))
})

describe("a collection", () => {
  const Spark = Scene.simulation({
    name: "Spark", key: Schema.Int, props: Schema.Struct({ life: Schema.Int }), model: Schema.Struct({ left: Schema.Int })
  })
  const SparkLogic = Spark.logic({
    init: ({ props }) => ({ left: props.life }),
    step: $ => $.model.left <= 1 ? $.free() : $.evolve({ left: n => n - 1 })
  })
  const Torch = Scene.simulation({ name: "Torch" })
  const TorchLogic = Torch.logic({ uses: [Scene.optional(Spark)], step: $ => $.tick === 2 || $.tick === 5 ? $.spawn(Spark, { life: 3 }) : $ })
  const Room = Scene.simulation({ name: "Room", model: Schema.Struct({ lit: Schema.Boolean }) })
  const RoomLogic = Room.logic({
    init: () => ({ lit: true }),
    children: ({ model }) => ({
      sparks: model.lit && Scene.many(SparkLogic, { start: [{ life: 1 }, { life: 9 }] }),
      torch: Scene.child(TorchLogic)
    }),
    step: $ => $.evolve({ lit: $.tick < 4 || $.tick > 5 })
  })

  it.effect("belongs to the scene that holds it, starts full and forgets what it lost", () => Effect.gen(function*() {
    const story = yield* Story.simulate(RoomLogic)
    const alive = () => paths(story).filter(path => path.includes("Spark"))
    expect(alive()).toEqual(["Room/Spark:1", "Room/Spark:2"])
    story.tick()
    expect(alive()).toEqual(["Room/Spark:2"])
    // The torch is a child of the room, and the spark it asks for is not a child of the torch.
    story.tick()
    expect(alive()).toEqual(["Room/Spark:2", "Room/Spark:3"])
    story.tick(2)
    expect(alive()).toEqual([])
    story.tick(2)
    expect(alive()).toEqual(["Room/Spark:4", "Room/Spark:5"])
  }))

  it.effect("hears nothing after it has freed itself, so it ends once", () => Effect.gen(function*() {
    class Hit extends Message.make("Hit") {}
    class Gone extends Message.make("Gone") {}
    const Egg = Scene.simulation({ name: "Egg", key: Schema.Int, accepts: [Hit], emits: [Gone] })
    const EggLogic = Egg.logic({ on: { Hit: $ => $.emit(new Gone()).free() } })
    const Nest = Scene.simulation({ name: "Nest", model: Schema.Struct({ gone: Schema.Int }) })
    const story = yield* Story.simulate(Nest.logic({
      uses: [Egg], init: () => ({ gone: 0 }), children: () => ({ eggs: Scene.many(EggLogic, { start: [{}, {}] }) }),
      on: { Egg: { Gone: $ => $.evolve({ gone: n => n + 1 }) } },
      step: $ => $.tick === 1 ? $.send(Egg, new Hit(), 2).send(Egg, new Hit(), 2) : $
    }))
    story.tick()
    expect(story.model(Nest)).toEqual({ gone: 1 })
    expect(paths(story)).toEqual(["Nest", "Nest/Egg:1"])
  }))

  it.effect("ends only what was spawned", () => Effect.gen(function*() {
    const Fixed = Scene.simulation({ name: "Fixed" })
    const story = yield* Story.simulate(Fixed.logic({ step: $ => $.free() }))
    assert.throws(() => story.tick(), /Fixed was not spawned/)
  }))
})

it("refuses a contract that cannot live where it says", () => {
  const other = World.define({ components: [Loud] })
  const declare = (options: object) => () => Scene.simulation({ name: "Lost", ...options } as never)
  assert.throws(declare({ within: plain }), /both within and parts/)
  assert.throws(declare({ parts: { spot: Spot } }), /both within and parts/)
  assert.throws(declare({ within: other, parts: { spot: Spot } }), /does not store spot/)
  assert.throws(declare({ within: plain, parts: { spot: Spot }, world: other }), /cannot live in another/)
  assert.throws(declare({ within: plain, parts: { spot: Spot }, accepts: [Physics2D.Contact] }), /missing engine producer/)
  assert.throws(() => Scene.local({ name: "Lost", within: plain, parts: { spot: Spot } } as never), /Only a simulation/)
  const Lost = Scene.simulation({ name: "Lost", within: plain, parts: { spot: Spot } })
  assert.throws(() => Lost.logic({} as never), /requires parts/)
  const lost = Lost.logic({ parts: () => ({ spot: { x: 0 } }) })
  assert.throws(() => program(recordOf(lost)!, { services: Context.empty() }).start([]), /no scene above it owns/)
})
