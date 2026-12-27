/** A direction as one action: how it is read, what devices make of it, and that a frame and a saved binding have two axes. */
import { Effect, Layer, Option, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { assert, describe, it } from "@effect/vitest"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Phase, System, World } from "arcadekit/ecs"
import { Vec2 } from "arcadekit/math"
import { Replay } from "arcadekit/replay"
import { Property, Story, TestDevices } from "arcadekit/testing"

const Walk = Input.actions("Walk", { Move: Input.vector({ steps: 127, deadZone: 0.2 }), Jump: Input.button(), Look: Input.axis() })
const WalkKeys = Input.bind(Walk, {
  Move: {
    x: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")],
    y: [Input.keys("KeyW", "KeyS"), Input.padAxis("LeftY")]
  },
  Jump: [Input.key("Space")],
  Look: []
})
const { x: X, y: Y } = Walk.Move
const diagonal = Math.SQRT1_2
const close = (is: Vec2.Vec2, x: number, y: number) => {
  assert.closeTo(is.x, x, 1e-9)
  assert.closeTo(is.y, y, 1e-9)
}

interface Hike {
  readonly at: Vec2.Vec2
  readonly now: Vec2.Vec2
}
class Hiker extends Node.Service<Hiker>()("Hiker", {
  make: Effect.gen(function*() {
    const state = yield* Node.state<Hike>({ at: Vec2.zero, now: Vec2.zero })
    yield* Node.process(Effect.gen(function*() {
      const { Move } = yield* Input.read(Walk)
      yield* state.update(({ at }) => ({ at: Vec2.add(at, Move), now: Move }))
    }))
    return { state: state.get }
  })
}) {}
class Meadow extends Node.Service<Meadow>()("Meadow", {
  make: Effect.gen(function*() {
    const hikers = yield* Player.each("Hikers", Hiker), all = yield* Node.state(Vec2.zero)
    yield* Node.process(Effect.flatMap(Player.anyone.read(Walk), ({ Move }) => all.set(Move)))
    return { hikers: Effect.flatMap(hikers.all, all => Effect.all(all.map(({ state }) => state))), all: all.get }
  })
}) {}
const MeadowGame = Node.simulation(Meadow, { input: [Walk] })
const [one, two] = ["0", "1"].map(id => Player.Id.make(id)) as [Player.Id, Player.Id]

describe("a declaration", () => {
  it("has two axes of its own, with the steps of the vector", () => {
    assert.deepEqual([Walk.Move.id, X.id, Y.id], ["Walk.Move", "Walk.Move.x", "Walk.Move.y"])
    assert.deepEqual([X.control, Y.control], [{ _tag: "Axis", steps: 127 }, { _tag: "Axis", steps: 127 }])
    assert.deepEqual(Input.vector(), { _tag: "Vector" })
    for (const deadZone of [-0.1, 1, NaN]) assert.throws(() => Input.vector({ deadZone }), /Invalid dead zone/)
    assert.throws(() => Input.vector({ steps: 0 }), /positive safe integer/)
  })

  it("has a line for each axis in a table, and takes keys and sticks", () => {
    assert.deepEqual(WalkKeys.bindings.map(({ action }) => action), ["Walk.Move.x", "Walk.Move.y", "Walk.Jump", "Walk.Look"])
    const bind = (Move: unknown) => () => Input.bind({ Move: Walk.Move }, { Move } as never)
    assert.throws(bind({ x: [] }), /Walk.Move.y has no line/)
    assert.throws(bind([]), /Walk.Move.x has no line/)
    for (const source of [Input.wheel("x"), Input.key("KeyA")]) {
      assert.throws(bind({ x: [source], y: [] }), /Walk.Move.x cannot be driven by a source of another kind/)
    }
  })

  it("does not share the name of a message", () => {
    class Say extends Message.player("Walk.Move", { text: Schema.String }) {}
    assert.throws(() => Node.simulation(Meadow, { input: [Walk], accepts: [Say] }), /Walk.Move is the name of an action and of a message/)
  })
})

describe("what devices make of it", () => {
  const stick = (x: number, y: number) => [{ axes: [x, y], buttons: [] }]
  const open = () => Input.sampler({ controls: [WalkKeys] })
  const at = ({ actions }: Input.Frame): readonly unknown[] => [actions[X.id] ?? 0, actions[Y.id] ?? 0]

  it("is two ordinary axes in a frame", () => {
    const seat = open()
    seat.key("KeyD", true)
    seat.key("KeyW", true)
    assert.deepEqual(seat.sample(), { actions: { "Walk.Move.x": 1, "Walk.Move.y": -1 }, groups: [] })
  })

  it("has a round dead zone that a stick leaves from 0", () => {
    const seat = open()
    // Each of the two is below 0.2, and together they are not.
    assert.deepEqual(at(seat.sample(stick(0.12, 0.12))), [0, 0])
    const [x, y] = at(seat.sample(stick(0.15, 0.15))) as [number, number]
    assert.isTrue(x > 0 && x < 0.02 && x === y, `${x}, ${y}`)
    assert.deepEqual(at(seat.sample(stick(0, 1))), [0, 1])
    // 0.6 is half of the way from the dead zone to the rim, in every direction.
    const half = Math.round(127 / 2 * diagonal) / 127
    assert.deepEqual(at(seat.sample(stick(0.6 * diagonal, 0.6 * diagonal))), [half, half])
    // Some sticks reach further than 1 in a corner.
    assert.deepEqual(at(seat.sample(stick(1, 1))), [Math.round(127 * diagonal) / 127, Math.round(127 * diagonal) / 127])
  })

  it("does not let a stick that rests beside its center bend the way of a key", () => {
    const seat = open()
    seat.key("KeyD", true)
    assert.deepEqual(at(seat.sample(stick(0, 0.19))), [1, 0])
  })

  it("is held at a place until it is let go, also without a device of its seat", () => {
    for (const seat of [open(), Input.sampler({ controls: [] })]) {
      const hold = seat.hold(Walk.Move, { x: 0, y: 0.1 })
      assert.deepEqual(at(seat.sample()), [0, 0])
      hold.move({ x: 0, y: -1 })
      assert.deepEqual(at(seat.sample()), [0, -1])
      hold.end()
      assert.deepEqual(at(seat.sample()), [0, 0])
      // A tap between two ticks is read where it was.
      seat.hold(Walk.Move, { x: 1, y: 0 }).end()
      assert.deepEqual([at(seat.sample()), at(seat.sample())], [[1, 0], [0, 0]])
    }
  })
})

describe("in a game", () => {
  it("is never longer than 1, whatever a player sends", () => {
    const story = Effect.runSync(Story.simulate(MeadowGame, { roster: [one, two] }))
    story.tick()
    story.hold(one, Walk.Move, { x: 1, y: 1 })
    story.hold(two, Walk.Move, { x: 0.3, y: 0.4 })
    story.tick()
    const [first, second] = story.read(meadow => meadow.hikers)
    close(first!.now, diagonal, diagonal)
    assert.deepEqual(second!.now, { x: 0.3, y: 0.4 })
    // Of everybody it is the longest, and not a mix of two.
    close(story.read(meadow => meadow.all), diagonal, diagonal)
    story.hold(one, Walk.Move, { x: 0.45, y: 0 })
    story.tick()
    assert.deepEqual(story.read(meadow => meadow.all), { x: 0.3, y: 0.4 })
    story.hold(two, Walk.Move, { x: 0, y: 0 })
    story.tick()
    assert.deepEqual(story.read(meadow => meadow.all), { x: 0.45, y: 0 })
  })

  it("is generated as two axes on their grid", () => Effect.runPromise(Property.check(MeadowGame, {
    seed: 7, runs: 20, maxTicks: 10,
    invariant: ({ read }) => read(meadow => meadow.hikers).every(({ now }) => Vec2.length(now) <= 1 + 1e-9)
  }) as Effect.Effect<unknown>))

  it("is worked by a bot, and one that says nothing lets go", () => {
    class Bot extends Node.Service<Bot>()("Bot", {
      make: Effect.gen(function*() {
        const ticks = yield* Node.state(0)
        yield* Input.drive(Walk, Effect.gen(function*() {
          yield* ticks.update(n => n + 1)
          return (yield* ticks.get) > 1 ? {} : { Move: { x: 3, y: 4 } }
        }))
      })
    }) {}
    class Trail extends Node.Service<Trail>()("Trail", {
      make: Effect.gen(function*() {
        yield* Bot.add("Bot")
        const hiker = yield* Hiker.add("Hiker")
        return { hiker: hiker.state }
      })
    }) {}
    const story = Effect.runSync(Story.simulate(Node.simulation(Trail, { input: [Walk], players: 1 })))
    story.tick()
    // Each axis is held to its range, as if a device had said it.
    close(story.read(trail => trail.hiker).now, diagonal, diagonal)
    story.tick()
    assert.deepEqual(story.read(trail => trail.hiker).now, Vec2.zero)
  })

  it("is held back as a whole, or one axis of it", () => {
    const only = (what: readonly Input.Action[]) => {
      class Wall extends Node.Service<Wall>()("Wall", { make: Input.capture(what) }) {}
      class Trail extends Node.Service<Trail>()("Trail", {
        make: Effect.gen(function*() {
          yield* Wall.add("Wall")
          const hiker = yield* Hiker.add("Hiker")
          return { hiker: hiker.state }
        })
      }) {}
      const story = Effect.runSync(Story.simulate(Node.simulation(Trail, { input: [Walk], players: 1 })))
      story.hold(one, Walk.Move, { x: 0.6, y: 0.8 })
      story.tick(2)
      return story.read(trail => trail.hiker).now
    }
    assert.deepEqual(only([Walk.Jump]), { x: 0.6, y: 0.8 })
    assert.deepEqual(only([Walk.Move]), Vec2.zero)
    assert.deepEqual(only([Y]), { x: 0.6, y: 0 })
  })

  it("is read by a system, for each player and for everybody", () => {
    const seen: { all?: Vec2.Vec2; seats?: readonly Vec2.Vec2[] } = {}
    const Step = System.define("Step", { phase: Phase.intent, actions: { Move: Walk.Move } }).make(({ input, seats }) => {
      seen.all = input.Move
      seen.seats = seats.map(({ input }) => input.Move)
    })
    const Ground = World.define({ components: [], systems: [Step] })
    class Field extends Node.Service<Field>()("Field", { make: Effect.asVoid(World.add("Ground", Ground)) }) {}
    const story = Effect.runSync(Story.simulate(Node.simulation(Field, { input: [Walk] }), { roster: [one, two] }))
    story.hold(one, Walk.Move, { x: 0.5, y: 0 })
    story.hold(two, Walk.Move, { x: 1, y: -1 })
    story.tick()
    close(seen.all!, diagonal, -diagonal)
    assert.deepEqual(seen.seats![0], { x: 0.5, y: 0 })
    close(seen.seats![1]!, diagonal, -diagonal)
  })
})

describe("on a page", () => {
  class Turner extends Node.Service<Turner>()("Turner", {
    make: Input.map(Walk, ({ Move }) => Effect.succeed({ Move: Vec2.rotate(Move, Math.PI / 4) }))
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      const match = yield* Session.add("Match", MeadowGame)
      yield* Seat.each("Turners", Turner, { in: match })
      return { match, keys: yield* Seat.of(Seat.first).bindings }
    })
  }) {}
  const PageView = Browser.node(Page, h => h.p("page"))
  const open = Story.run(PageView).pipe(Effect.provide(Input.layer(WalkKeys)))
  type Open = Effect.Success<typeof open>
  const run = Effect.fnUntraced(function*(story: Open, what: (keys: Input.Bindings) => Effect.Effect<unknown>) {
    yield* story.click(Page, ({ keys }) => Effect.asVoid(what(keys)))
    yield* story.tick()
  })
  const labels = (story: Open) => story.read(({ keys }) => Effect.all([keys.label(Walk.Move), keys.label(Walk.Jump)]))

  it.effect("is turned before the match gets it, with keys that are no faster together, and a replay has it turned", Effect.fnUntraced(function*() {
    const story = yield* open
    yield* story.tick(3)
    // Right and up, turned by an eighth, is right.
    yield* story.hold(0, Walk.Move, { x: 1, y: -1 })
    yield* story.tick(3)
    const hike = story.look(Meadow, meadow => Effect.map(meadow.hikers, ([hiker]) => hiker!))
    close((yield* hike)!.now, 1, 0)
    const recording = Option.getOrThrow(yield* story.read(({ match }) => match.recording))
    const replayed = (yield* Replay.run(MeadowGame, recording)).state.game.read(meadow => meadow.hikers)
    assert.deepEqual(replayed[0]!.at, (yield* hike)!.at)
  }))

  it.effect("shows a slot for each key and stick, and exchanges one key", Effect.fnUntraced(function*() {
    const story = yield* open
    assert.deepEqual(yield* labels(story), ["A/D Axis 0 W/S Axis 1", "Space"])
    const slots = yield* story.read(({ keys }) => keys.slots(Walk.Move))
    assert.deepEqual(slots.map(({ action, end, label }) => [action.id, end, label]), [
      ["Walk.Move.x", -1, "A"], ["Walk.Move.x", 1, "D"], ["Walk.Move.x", undefined, "Axis 0"],
      ["Walk.Move.y", -1, "W"], ["Walk.Move.y", 1, "S"], ["Walk.Move.y", undefined, "Axis 1"]
    ])
    // The other axis gives its key, as another action does.
    yield* run(story, keys => keys.change(X, Input.key("KeyA"), Input.key("KeyW")))
    assert.deepEqual(yield* labels(story), ["W/D Axis 0 A/S Axis 1", "Space"])
    yield* run(story, keys => keys.change(Y, Input.key("KeyA"), Input.key("Space")))
    assert.deepEqual(yield* labels(story), ["W/D Axis 0 Space/S Axis 1", "A"])
    yield* run(story, keys => keys.reset(Walk.Move))
    assert.deepEqual(yield* labels(story), ["A/D Axis 0 W/S Axis 1", "Space"])
  }))

  it.effect("waits for a key of one of its slots", Effect.fnUntraced(function*() {
    const story = yield* open
    yield* run(story, keys => Effect.flatMap(keys.slots(Walk.Move), slots => keys.listen(slots[3]!)))
    assert.strictEqual((yield* story.read(({ keys }) => keys.listening))?.id, "Walk.Move.y")
    assert.deepEqual((yield* story.read(({ keys }) => keys.slots(Walk.Move))).map(({ listening }) => listening), [false, false, false, true, false, false])
    yield* story.tap(0, Input.key("KeyZ"))
    assert.deepEqual(yield* labels(story), ["A/D Axis 0 Z/S Axis 1", "Space"])
  }))

  it.effect("takes a preset, and is saved as two axes", () => Effect.gen(function*() {
    const Arrows = Input.bind({ Move: Walk.Move }, { Move: { x: [Input.keys("ArrowLeft", "ArrowRight")], y: [Input.keys("ArrowUp", "ArrowDown")] } })
    yield* Effect.scoped(Effect.gen(function*() {
      const story = yield* open
      yield* run(story, keys => keys.use(Arrows))
      assert.deepEqual(yield* labels(story), ["ArrowLeft/ArrowRight ArrowUp/ArrowDown", "Space"])
    }))
    const saved = yield* (yield* Input.BindingStore).load
    assert.deepEqual(saved.map(({ action }) => action), ["Walk.Move.x", "Walk.Move.y"])
    yield* Effect.scoped(Effect.gen(function*() {
      assert.deepEqual(yield* labels(yield* open), ["ArrowLeft/ArrowRight ArrowUp/ArrowDown", "Space"])
    }))
  }).pipe(Effect.provide(Layer.provideMerge(Input.layerStore({ key: "keys" }), KeyValueStore.layerMemory))))

  it("belongs to each seat of a machine", () => {
    const Right = Input.bind(Walk, { Move: { x: [Input.keys("ArrowLeft", "ArrowRight")], y: [] }, Jump: [], Look: [] })
    const seats = TestDevices.seats([{ controls: [WalkKeys] }, { controls: [Right] }])
    const [first, second] = seats.key("KeyS", true).key("ArrowLeft", true).sample()
    assert.deepEqual([first!.actions, second!.actions], [{ "Walk.Move.y": 1 }, { "Walk.Move.x": -1 }])
  })
})
