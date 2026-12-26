/** What a game shows is held to its schema at every commit: in a tick, at the start, and in a checkpoint. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Session } from "arcadekit"
import { Story } from "arcadekit/testing"

const Till = Input.actions("Till", { Spend: Input.choice({ coins: Schema.Finite }) })
const coins = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

class Purse extends Node.Service<Purse>()("Purse", {
  make: Effect.fnUntraced(function*({ start }: { readonly start: number }) {
    const coins = yield* Node.state(start)
    yield* Node.connect(Node.pressed(Till.Spend), ({ data }) => coins.update(have => have - data.coins))
    return { coins: coins.get }
  })
}) {}
const Shop = Node.simulation(Purse, {
  input: [Till], shows: { model: Schema.Struct({ coins }), read: purse => Effect.map(purse.coins, coins => ({ coins })) }
})

const open = (start = 3, resume?: string) =>
  Session.run(Session.local(Shop, { props: { start }, ...(resume !== undefined && { resume }) }))
const spend = (coins: number) => ({ "0": Input.raise(Input.neutral, Till.Spend({ coins })) })

describe("what a game shows", () => {
  it.effect("stops the tick that does not fit, names the game and keeps the commit before it", () => Effect.gen(function*() {
    const session = yield* open()
    yield* session.tick(spend(1))
    const before = session.checkpoint()
    for (const wrong of [0.5, 5]) {
      const failed = yield* Effect.flip(session.tick(spend(wrong)))
      expect(failed).toMatchObject({ _tag: "TickFailed", tick: 2, cause: { _tag: "NodeFailed", node: "Purse" } })
      expect(session.state.tick).toBe(1)
      expect(session.checkpoint()).toBe(before)
    }
    yield* session.tick(spend(2))
    expect(session.state.model).toEqual({ coins: 0 })
  }))

  it.effect("holds from the moment the game exists, and in a checkpoint", () => Effect.gen(function*() {
    for (const start of [1.5, -1]) expect(String(yield* Effect.exit(open(start)))).toContain("Purse: ")

    const saved = (yield* open()).checkpoint()
    const forged = saved.replace("\"cells\":[3]", "\"cells\":[-3]")
    expect(forged).not.toBe(saved)
    expect((yield* open(3, saved)).checkpoint()).toBe(saved)
    const refused = yield* Effect.flip(open(3, forged))
    expect(refused).toBeInstanceOf(Session.InvalidCheckpoint)
    expect(refused.message).toMatch(/^InvalidCheckpoint: Purse: /)
  }))

  it.effect("is refused in a later tick as it is at the start, for the same reason", () => Effect.gen(function*() {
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
    const good: Model = {
      health: 3, title: "one", at: { x: 0, y: 0 }, bag: [{ id: 1 }, { id: 2 }], pair: [1, 2],
      span: { low: 1, high: 2 }, goal: { kind: "go", to: 1 }
    }
    const { title: _title, ...untitled } = good, { health: _health, ...lifeless } = good
    /** Shows one value at the start and another from the first tick on, whatever their types say. */
    const showing = (first: unknown, next: unknown) => {
      class Kit extends Node.Service<Kit>()("Kit", {
        make: Effect.fnUntraced(function*() {
          const ticks = yield* Node.state(0)
          yield* Node.process(ticks.update(n => n + 1))
          return { model: Effect.map(ticks.get, n => (n === 0 ? first : next) as Model) }
        })
      }) {}
      return Session.run(Session.local(Node.simulation(Kit, { shows: { model: Model, read: kit => kit.model } })))
    }
    const reason = (run: () => unknown) => {
      try {
        run()
      } catch (error) {
        for (let at = error; at instanceof Error; at = at.cause) if (at instanceof Session.NodeFailed) return String(at.cause)
        throw error
      }
      return undefined
    }

    for (const next of [
      { ...good, health: 4 }, untitled, { ...good, at: { x: -0, y: 1.5 } }, { ...good, bag: [...good.bag, { id: 3 }] },
      { ...good, bag: good.bag.slice(1) }, { ...good, span: { low: 2, high: 2 } }, { ...good, goal: { kind: "wait" } }
    ]) {
      const session = yield* showing(good, next)
      yield* session.tick()
      expect(session.state.model).toBe(next)
    }
    for (const next of [
      { ...good, health: 0.5 }, { ...good, health: undefined }, lifeless, { ...good, more: 1 }, { ...good, [Symbol("more")]: 1 },
      { ...good, title: undefined }, Object.defineProperty({ ...untitled }, "title", { value: 1 }),
      { ...good, at: { ...good.at, y: NaN } }, { ...good, at: { ...good.at, z: 0 } }, { ...good, at: [0, 0] },
      { ...good, bag: [...good.bag, { id: "3" }] }, { ...good, bag: { 0: good.bag[0] } }, { ...good, pair: [1] },
      { ...good, pair: [1, 2, 3] }, { ...good, span: { ...good.span, low: 3 } }, { ...good, goal: { kind: "go" } },
      { ...good, goal: { kind: "wait", to: 1 } }, []
    ]) {
      const first = reason(() => Effect.runSync(showing(next, next)))
      expect(first).toBeDefined()
      const session = yield* showing(good, next)
      expect(reason(() => Effect.runSync(session.tick()))).toBe(first)
      expect(session.state.model).toBe(good)
    }
  }))
})

it.effect("freezes a commit, so a handler cannot rewrite a tick that already happened", () => Effect.gen(function*() {
  for (const options of [{}, { schema: Schema.Array(Schema.Int) }]) {
    class Trail extends Node.Service<Trail>()("Trail", {
      make: Effect.fnUntraced(function*() {
        const steps = yield* Node.state<readonly number[]>([0], options)
        yield* Node.process(Effect.gen(function*() {
          const before = yield* steps.get
          if (before.length < 2) yield* steps.set([...before, 1])
          else (before as number[]).push(2)
        }))
        return { steps: steps.get }
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Trail))
    story.tick()
    const first = story.read(trail => trail.steps)
    expect(() => story.tick()).toThrow(/not extensible/)
    expect(first).toEqual([0, 1])
    // What a checkpoint gives back is as frozen as what was saved.
    story.restore(story.checkpoint())
    expect(() => story.tick()).toThrow(/not extensible/)
    expect(story.read(trail => trail.steps)).toEqual([0, 1])
  }
}))
