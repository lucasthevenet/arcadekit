/** Rules a scene declares and every commit keeps: in a tick, at the start, in its world, and in a checkpoint. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Player, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"

const Till = Input.actions("Till", { Spend: Input.choice({ coins: Schema.Finite }) })

const Purse = Scene.simulation({
  name: "Purse",
  props: Schema.Struct({ start: Schema.Int }),
  model: Schema.Struct({ coins: Schema.Int }),
  input: Till,
  invariants: {
    NeverInDebt: ({ model }) => model.coins >= 0,
    NeverRicher: ({ model, props }) => model.coins <= props.start
  }
})
const PurseLogic = Purse.logic({
  init: $ => ({ coins: $.props.start }),
  on: { Spend: ($, { coins }) => $.evolve({ coins: have => have - coins }) }
})

const player = Player.Id.make("0")
const open = (start = 3) => Session.run(Session.local(PurseLogic, { props: { start } }))
const spend = (coins: number) => ({ "0": Input.raise(Input.neutral, Till.Spend({ coins })) })

describe("scene invariants", () => {
  it("refuses a model or props its own schema refuses, before anything reads them", () =>
    Effect.runPromise(Effect.gen(function*() {
      const session = yield* open()
      const before = session.checkpoint()
      const failed = yield* Effect.flip(session.tick(spend(0.5)))
      expect(failed).toMatchObject({
        _tag: "TickFailed", cause: { _tag: "InvalidState", scene: "Purse", tick: 1, part: "model" }
      })
      expect(session.checkpoint()).toBe(before)
      expect(() => Effect.runSync(open(1.5))).toThrow(/Purse has invalid (model|props) at tick 0/)

      const Shop = Scene.simulation({ name: "Shop" })
      const shop = yield* Story.simulate(Shop.logic({
        children: ({ players }) => ({ purse: Scene.child(PurseLogic, { props: { start: players.length > 1 ? NaN : 3 } }) })
      }), { roster: [player] })
      shop.roster([player, Player.Id.make("1")])
      expect(() => shop.tick()).toThrow(/Shop\/Purse has invalid props at tick 1/)
    })))

  it("refuses in a later tick what it refuses at the start, for the same reason", () => {
    const Model = Schema.Struct({
      health: Schema.Int,
      title: Schema.optionalKey(Schema.String),
      at: Schema.Struct({ x: Schema.Finite, y: Schema.Finite }),
      bag: Schema.Array(Schema.Struct({ id: Schema.Int })),
      pair: Schema.Tuple([Schema.Int, Schema.Int]),
      span: Schema.Struct({ low: Schema.Int, high: Schema.Int }).check(Schema.makeFilter(span => span.low <= span.high)),
      goal: Schema.Union([
        Schema.Struct({ kind: Schema.Literal("go"), to: Schema.Int }), Schema.Struct({ kind: Schema.Literal("wait") })
      ])
    })
    type Model = typeof Model.Type
    const Kit = Scene.simulation({ name: "Kit", model: Model })
    const good: Model = {
      health: 3, title: "one", at: { x: 0, y: 0 }, bag: [{ id: 1 }, { id: 2 }], pair: [1, 2],
      span: { low: 1, high: 2 }, goal: { kind: "go", to: 1 }
    }
    const { title: _title, ...untitled } = good, { health: _health, ...lifeless } = good
    const open = (first: unknown, next: unknown) => Effect.runSync(Session.run(Session.local(Kit.logic({
      init: () => first as Model, step: $ => $.set(next as Model)
    }))))
    const reason = (run: () => unknown) => {
      try {
        run()
      } catch (error) {
        for (let at = error; at instanceof Error; at = at.cause) if (at instanceof Session.InvalidState) return String(at.cause)
        throw error
      }
      return undefined
    }

    for (const next of [
      { ...good, health: 4 }, untitled, { ...good, at: { x: -0, y: 1.5 } }, { ...good, bag: [...good.bag, { id: 3 }] },
      { ...good, bag: good.bag.slice(1) }, { ...good, span: { low: 2, high: 2 } }, { ...good, goal: { kind: "wait" } }
    ]) {
      const session = open(good, next)
      Effect.runSync(session.tick())
      expect(session.state.nodes[0]!.model).toBe(next)
    }
    for (const next of [
      { ...good, health: 0.5 }, { ...good, health: undefined }, lifeless, { ...good, more: 1 }, { ...good, [Symbol("more")]: 1 },
      { ...good, title: undefined }, Object.defineProperty({ ...untitled }, "title", { value: 1 }),
      { ...good, at: { ...good.at, y: NaN } }, { ...good, at: { ...good.at, z: 0 } }, { ...good, at: [0, 0] },
      { ...good, bag: [...good.bag, { id: "3" }] }, { ...good, bag: { 0: good.bag[0] } }, { ...good, pair: [1] },
      { ...good, pair: [1, 2, 3] }, { ...good, span: { ...good.span, low: 3 } }, { ...good, goal: { kind: "go" } },
      { ...good, goal: { kind: "wait", to: 1 } }, []
    ]) {
      const first = reason(() => open(next, next))
      expect(first).toBeDefined()
      const session = open(good, next)
      expect(reason(() => Effect.runSync(session.tick()))).toBe(first)
      expect(session.state.nodes[0]!.model).toBe(good)
    }
  })

  it.effect("freezes a commit, so a handler cannot rewrite a tick that already happened", () => Effect.gen(function*() {
    const Trail = Scene.simulation({ name: "Trail", model: Schema.Struct({ steps: Schema.Array(Schema.Int) }) })
    const story = yield* Story.simulate(Trail.logic({
      init: () => ({ steps: [0] }),
      step: $ => {
        if ($.tick < 2) return $.evolve({ steps: steps => [...steps, $.tick] })
        ;($.model.steps as number[]).push($.tick)
        return $
      }
    }))
    story.tick()
    const first = story.model(Trail)!
    expect(() => story.tick()).toThrow(/not extensible/)
    expect(first).toEqual({ steps: [0, 1] })
  }))

  it("stops the tick that breaks a rule and keeps the commit before it", () =>
    Effect.runPromise(Effect.gen(function*() {
      const session = yield* open()
      yield* session.tick(spend(1))
      const before = session.checkpoint()
      const failed = yield* Effect.flip(session.tick(spend(5)))
      expect(failed).toMatchObject({
        _tag: "TickFailed", cause: { _tag: "InvariantViolation", scene: "Purse", tick: 2, rule: "NeverInDebt" }
      })
      expect(session.state.tick).toBe(1)
      expect(session.checkpoint()).toBe(before)
      yield* session.tick(spend(2))
      expect(session.state.nodes[0]!.model).toEqual({ coins: 0 })
    })))

  it.effect("judges a scene with its props, and from the moment it exists", () => Effect.gen(function*() {
    const story = yield* Story.simulate(PurseLogic, { props: { start: 2 } })
    expect(() => story.press(player, Till.Spend({ coins: -1 }))).toThrow(/Purse failed NeverRicher at tick 1/)
    expect(() => Effect.runSync(open(-1))).toThrow(/Purse failed NeverInDebt at tick 0/)
  }))

  it.effect("refuses a checkpoint that breaks a rule", () => Effect.gen(function*() {
    const saved = (yield* open()).checkpoint()
    const forged = saved.replace("\"coins\":3", "\"coins\":-3")
    expect(forged).not.toBe(saved)
    const resume = (checkpoint: string) =>
      Session.run(Session.local(PurseLogic, { props: { start: 3 }, resume: checkpoint }))
    expect((yield* resume(saved)).checkpoint()).toBe(saved)
    const refused = yield* Effect.flip(resume(forged))
    expect(refused).toBeInstanceOf(Session.InvalidCheckpoint)
    expect(refused.message).toMatch(/Purse failed NeverInDebt/)
  }))

  it.effect("judges the world, which no other scene can see", () => Effect.gen(function*() {
    const Position = Component.struct("Position", { x: Field.i32() })
    const Van = Prefab.make("Van", { position: Position })
    const vans = Query.make({ read: { position: Position } })
    const Drive = System.define("Drive", {
      phase: Phase.motion, query: Query.make({ write: { position: Position } })
    }).make(({ rows }) => { rows.forEach(row => { row.position.x += 1 }) })
    const Road = Scene.simulation({
      name: "Road", world: World.define({ components: [Position], systems: [Drive] }),
      invariants: { BeforeTheLine: ({ world }) => world.rows(vans).every(row => row.position.x < 3) }
    })
    const story = yield* Story.simulate(Road.logic({
      init: ({ world }) => {
        world.spawn(Van, { position: { x: 0 } })
        return {}
      }
    }))
    story.tick(2)
    expect(() => story.tick()).toThrow(/Road failed BeforeTheLine at tick 3/)
    expect(story.world(Road)?.rows(vans).map(row => row.position.x)).toEqual([2])
  }))

  it("holds a local scene to its rules too", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      class Press extends Message.make("Press") {}
      const Menu = Scene.local({
        name: "Menu", model: Schema.Struct({ row: Schema.Int }), accepts: [Press],
        invariants: { InList: ({ model }) => model.row < 2 }
      })
      const MenuLogic = Menu.logic({ init: () => ({ row: 0 }), on: { Press: $ => $.evolve({ row: n => n + 1 }) } })
      const story = yield* Story.run(Browser.scene(MenuLogic).make({ view: (h, model) => h.p.children(String(model.row)) }))
      yield* story.send(Menu, new Press())
      yield* story.tick()
      yield* story.send(Menu, new Press())
      const exit = yield* Effect.exit(story.tick())
      expect(String(exit)).toContain("Menu failed InList")
      expect(yield* story.model(Menu)).toEqual({ row: 1 })
    }))))
})
