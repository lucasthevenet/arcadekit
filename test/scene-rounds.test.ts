/** What a tick promises beyond the conformance suite: order, identity and what a caller without TypeScript is told. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Event, Message, Player, Scene, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"

const you = Player.Id.make("0"), other = Player.Id.make("1")
const alone = { roster: [you] }

const Pad = Input.actions("rounds", {
  left: Input.button([Input.key("KeyA")]),
  right: Input.button([Input.key("KeyD")])
})

class First extends Event.make("First") {}
class Second extends Event.make("Second") {}
class Ignored extends Event.make("Ignored") {}

describe("scene rounds", () => {
  it.effect("hands a parent its child's events in emission order, after the parent's own step", () => Effect.gen(function*() {
    const Child = Scene.simulation({ name: "Child", events: [First, Second, Ignored] })
    const ChildLogic = Child.logic({ step: $ => $.emit(new First()).emit(new Ignored()).emit(new Second()) })
    const Parent = Scene.simulation({ name: "Parent", model: Schema.Struct({ log: Schema.Array(Schema.String) }) })
    const story = yield* Story.simulate(Parent.logic({
      uses: [Child],
      children: () => ({ child: Scene.child(ChildLogic) }),
      init: () => ({ log: [] }),
      on: {
        Child: {
          First: $ => $.evolve({ log: log => [...log, "First"] }),
          Second: $ => $.evolve({ log: log => [...log, "Second"] })
        }
      },
      step: $ => $.evolve({ log: log => [...log, "step"] })
    }), alone)
    story.tick()
    expect(story.model(Parent)).toEqual({ log: ["step", "First", "Second"] })
    // What nobody listens to still happened.
    expect(story.events.map(fact => fact.tag)).toEqual(["First", "Ignored", "Second"])
  }))

  it.effect("gives each scene its own controls, whatever its parent and siblings listen to", () => Effect.gen(function*() {
    const seen = Schema.Struct({ left: Schema.Int, right: Schema.Int })
    const Left = Scene.simulation({ name: "Left", input: { go: Pad.left }, model: seen })
    const Right = Scene.simulation({ name: "Right", input: { go: Pad.right }, model: seen })
    const Both = Scene.simulation({ name: "Both", input: { a: Pad.left, b: Pad.right }, model: seen })
    const start = () => ({ left: 0, right: 0 })
    const LeftLogic = Left.logic({ init: start, press: { go: $ => $.evolve({ left: n => n + 1 }) } })
    const RightLogic = Right.logic({ init: start, press: { go: $ => $.evolve({ right: n => n + 1 }) } })
    const story = yield* Story.simulate(Both.logic({
      init: start,
      children: () => ({ left: Scene.child(LeftLogic), right: Scene.child(RightLogic) }),
      press: { a: $ => $.evolve({ left: n => n + 1 }), b: $ => $.evolve({ right: n => n + 1 }) }
    }), alone)
    story.press(you, Pad.left)
    story.press(you, Pad.left)
    story.press(you, Pad.right)
    expect(story.model(Left)).toEqual({ left: 2, right: 0 })
    expect(story.model(Right)).toEqual({ left: 0, right: 1 })
    expect(story.model(Both)).toEqual({ left: 2, right: 1 })
  }))

  it.effect("refuses two children nothing could tell apart, by name", () => Effect.gen(function*() {
    const Twin = Scene.simulation({ name: "Twin" })
    const TwinLogic = Twin.logic({})
    const Family = Scene.simulation({ name: "Family", model: Schema.Struct({ many: Schema.Boolean }) })
    const family = (many: boolean) => Family.logic({
      init: () => ({ many }),
      children: ({ model }) => ({ a: Scene.child(TwinLogic), b: model.many && Scene.child(TwinLogic) }),
      step: $ => $.set({ many: true })
    })
    expect(() => Effect.runSync(Story.simulate(family(true)))).toThrow(/Twin/)
    const story = yield* Story.simulate(family(false))
    expect(() => story.tick()).toThrow(/Twin/)
    expect(story.state.tick).toBe(0)
  }))

  it.effect("commits the draws and the timers of a handler that leaves the model alone", () => Effect.gen(function*() {
    class Ring extends Message.make("Ring") {}
    const Bell = Scene.simulation({ name: "Bell", model: Schema.Struct({ rung: Schema.Int, draw: Schema.Finite }), messages: [Ring] })
    const bell = (draws: number) => Story.simulate(Bell.logic({
      init: () => ({ rung: 0, draw: 0 }),
      update: { Ring: $ => $.evolve({ rung: n => n + 1, draw: $.random() }) },
      step: $ => {
        if ($.tick !== 1) return $
        for (let i = 0; i < draws; i++) $.random()
        return $.after("ring", 2, new Ring())
      }
    }), { ...alone, seed: 4 })
    const once = yield* bell(0), more = yield* bell(3)
    once.tick(3)
    more.tick(3)
    expect(once.model(Bell)!.rung).toBe(1)
    expect(more.model(Bell)!.draw).not.toBe(once.model(Bell)!.draw)
  }))

  it.effect("freezes a message and a model before the next handler sees them", () => Effect.gen(function*() {
    class Load extends Message.player("Load", { input: { crates: Schema.Array(Schema.Int) } }) {}
    class Loaded extends Event.make("Loaded", { crates: Schema.Array(Schema.Int) }) {}
    const Hold = Scene.simulation({
      name: "Hold", model: Schema.Struct({ crates: Schema.Array(Schema.Int) }), messages: [Load], events: [Loaded]
    })
    const Clerk = Scene.simulation({ name: "Clerk" })
    const seen: unknown[] = []
    const story = yield* Story.simulate(Hold.logic({
      init: () => ({ crates: [] }),
      children: () => ({
        clerk: Scene.child(Clerk.logic({ uses: [Hold], on: { Hold: { Loaded: ($, event) => (seen.push(event, event.crates), $) } } }))
      }),
      update: { Load: ($, load) => {
        seen.push(load, load.crates)
        return $.evolve({ crates: [...load.crates] }).emit(new Loaded({ crates: [...load.crates] }))
      } },
      step: $ => (seen.push($.model, $.model.crates), $)
    }), alone)
    story.submit(you, Hold, new Load({ crates: [1, 2] }))
    story.tick()
    expect(seen).toHaveLength(6)
    expect(seen.every(value => Object.isFrozen(value))).toBe(true)
  }))

  it.effect("keeps the identity of what a handler did not touch", () => Effect.gen(function*() {
    const Map_ = Scene.simulation({
      name: "Map", model: Schema.Struct({ tick: Schema.Int, walls: Schema.Array(Schema.Struct({ x: Schema.Int })) })
    })
    const story = yield* Story.simulate(Map_.logic({
      init: () => ({ tick: 0, walls: [{ x: 1 }, { x: 2 }] }), step: $ => $.evolve({ tick: n => n + 1 })
    }))
    const before = story.model(Map_)!
    story.tick(3)
    expect(story.model(Map_)!.walls).toBe(before.walls)
  }))
})

describe("scene rounds", () => {
  class Next extends Message.player("Next") {}
  const Round = Scene.simulation({ name: "Round", model: Schema.Struct({ ticks: Schema.Int }) })
  const RoundLogic = Round.logic({ init: () => ({ ticks: 0 }), step: $ => $.evolve({ ticks: n => n + 1 }) })
  const Bonus = Scene.simulation({ name: "Bonus", model: Schema.Struct({ luck: Schema.Finite }) })
  const BonusLogic = Bonus.logic({ init: $ => ({ luck: $.random() }) })
  const Match = Scene.simulation({ name: "Match", model: Schema.Struct({ round: Schema.Int }), messages: [Next] })
  const MatchLogic = Match.logic({
    init: () => ({ round: 1 }),
    children: ({ model }) => ({
      round: Scene.child(RoundLogic, { key: model.round }),
      bonus: model.round === 2 && Scene.child(BonusLogic)
    }),
    update: { Next: $ => $.evolve({ round: n => n + 1 }) }
  })

  it("selects the same children in a story, a session and a replay", () =>
    Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.simulate(MatchLogic, { ...alone, seed: 0 })
      const session = yield* Session.run(Session.local(MatchLogic, { seed: 0 }), { record: true, checkpointInterval: 1 })
      for (let tick = 1; tick <= 6; tick++) {
        if (tick === 3 || tick === 5) {
          story.submit(you, Match, new Next())
          session.send("0", "Match", new Next())
        }
        story.tick()
        yield* session.tick()
        expect(session.state.nodes).toEqual(story.state.nodes)
        expect(story.model(Bonus) !== undefined).toBe(tick === 3 || tick === 4)
      }
      const replayed = yield* Replay.run(MatchLogic, session.recording()!)
      expect(replayed.diverged).toEqual([])
      expect(replayed.state.nodes).toEqual(story.state.nodes)
    })))

  it.effect("keeps a child while its key stays, starts it over when the key changes and refuses a forged key", () => Effect.gen(function*() {
    const story = yield* Story.simulate(MatchLogic, alone)
    story.tick(3)
    expect(story.model(Round)).toEqual({ ticks: 3 })
    const saved = story.checkpoint()
    story.submit(you, Match, new Next())
    story.tick(2)
    expect(story.model(Round)).toEqual({ ticks: 1 })
    story.restore(saved)
    expect(story.model(Round)).toEqual({ ticks: 3 })
    const forged = saved.replaceAll("Round:1", "Round:7")
    expect(forged).not.toBe(saved)
    expect(() => story.restore(forged)).toThrow()
    expect(story.model(Round)).toEqual({ ticks: 3 })
  }))
})

describe("scene rounds", () => {
  class Go extends Message.player("Go") {}
  class Went extends Event.make("Went") {}
  const plain = Scene.simulation({ name: "Loose" }).logic({})
  const Loose = Scene as unknown as {
    simulation: (options: unknown) => { logic: (program: unknown) => typeof plain }
  }
  const model = Schema.Struct({ n: Schema.Int })
  const contract = { name: "Loose", model, messages: [Go], events: [Went] }
  const run = (program: Record<string, unknown>) => Effect.gen(function*() {
    const scene = Loose.simulation(contract)
    const story = yield* Story.simulate(scene.logic({ init: () => ({ n: 0 }), update: { Go: ($: unknown) => $ }, ...program }), alone)
    story.tick()
    return story
  })

  it("names an option that does not exist, on a contract and on its logic", () => {
    expect(() => Loose.simulation({ ...contract, status: "paused" })).toThrow(/status/)
    expect(() => Effect.runSync(run({ onEmit: () => undefined }))).toThrow(/onEmit/)
  })

  it("names a message nobody handles, and an event declared twice", () => {
    expect(() => Loose.simulation(contract).logic({ init: () => ({ n: 0 }) })).toThrow(/Go/)
    expect(() => Effect.runSync(run({ update: { Go: ($: unknown) => $, Stop: ($: unknown) => $ } }))).toThrow(/Stop/)
    expect(() => Loose.simulation({ ...contract, events: [Went, Went] })).toThrow(/Went/)
    expect(() => Loose.simulation({ ...contract, messages: [Go, Go] })).toThrow(/Go/)
  })

  it("refuses to emit what the scene did not declare", () => {
    expect(() => Effect.runSync(run({ step: ($: { emit: (event: unknown) => unknown }) => $.emit({ _tag: "Unheard" }) }))).toThrow(/Unheard/)
  })

  it("refuses a handler that waits", () => {
    expect(() => Effect.runSync(run({ step: async () => ({ n: 1 }) }))).toThrow(/synchronous/)
    expect(() => Effect.runSync(run({ step: () => Effect.succeed({ n: 1 }) }))).toThrow(/synchronous/)
    expect(() => Loose.simulation(contract).logic({ init: async () => ({ n: 1 }), update: { Go: ($: unknown) => $ } })).not.toThrow()
    expect(() => Effect.runSync(run({ init: async () => ({ n: 1 }) }))).toThrow(/synchronous/)
  })

  it.effect("ignores a message from a player who is not in the match", () => Effect.gen(function*() {
    const Door = Scene.simulation({ name: "Door", model, messages: [Go] })
    const story = yield* Story.simulate(Door.logic({
      init: () => ({ n: 0 }), update: { Go: $ => $.evolve({ n: n => n + 1 }) }
    }), alone)
    story.submit(other, Door, new Go())
    story.submit(you, Door, new Go())
    story.tick()
    expect(story.model(Door)).toEqual({ n: 1 })
  }))
})
