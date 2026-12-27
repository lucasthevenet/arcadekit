import { Effect, Schema } from "effect"
import { Input, Message, Mode, Node, Node2D, Tick } from "arcadekit"
import { Behavior } from "arcadekit/ai"
import { Vec2 } from "arcadekit/math"
import { Steering } from "arcadekit/navigation"

export const width = 1040, height = 456
export const home = Vec2.make(160, 246)
export const flowers = [Vec2.make(407, 268), Vec2.make(643, 206), Vec2.make(880, 259)] as const
export const sites = flowers.map(p => Vec2.add(p, Vec2.make(0, -68)))
const flower = Schema.Literals([0, 1, 2])
type Flower = typeof flower.Type
const nextFlower = [1, 2, 0] as const
export const hz = 60
const clock = Tick.fixed(hz)

/**
 * The keeper's controls. The meadow is a canvas inside the page, so the pointer reads that surface: a click on a
 * flower is a click on the painting, and one on the buttons around it is not.
 */
export const Controls = Input.actions("Meadow", {
  X: Input.axis(),
  Y: Input.axis(),
  Tap: Input.button(),
  Pause: Input.button(),
  Weather: Input.button(),
  Advance: Input.button(),
  Reset: Input.button(),
  First: Input.button(),
  Second: Input.button(),
  Third: Input.button()
})
export const ControlsKeys = Input.bind(Controls, {
  X: [Input.pointer("x")],
  Y: [Input.pointer("y")],
  Tap: [Input.pointerDown()],
  Pause: [Input.key("Space")],
  Weather: [Input.key("KeyR")],
  Advance: [Input.key("KeyN")],
  Reset: [],
  First: [Input.key("Digit1")],
  Second: [Input.key("Digit2")],
  Third: [Input.key("Digit3")]
})
export class Select extends Message.player("Meadow.Select", { flower }) {}

/** The flower under a point of the meadow surface, from -1 to 1 on each axis, or `undefined` between them. */
const picked = (x: number, y: number) => {
  const point = Vec2.make((x + 1) / 2 * width, (y + 1) / 2 * height)
  const at = flowers.findIndex(f => Vec2.distance(f, point) < 100)
  return at === -1 ? undefined : ([0, 1, 2] as const satisfies readonly Flower[])[at]
}

/** What the meadow tells whoever lives in it. */
export class Meadow extends Node.Contract<Meadow, {
  readonly wet: Effect.Effect<boolean>
  /** The flower the keeper wants a bee to visit. */
  readonly flower: Effect.Effect<Flower>
  /** Whether time passes in this tick. The keeper can stop it. */
  readonly passing: Effect.Effect<boolean>
}>()("Meadow") {}

/** A bee with a mind of its own. It asks the meadow for the weather and for the flower to visit. */
export class Honeybee extends Node.Service<Honeybee>()("Honeybee", {
  make: Effect.fnUntraced(function*() {
    const place = yield* Node2D.place(home)
    const left = yield* Node.state(false)
    const nectar = yield* Node.state<Flower | null>(null)
    const honey = yield* Node.state(0)
    const delivered = yield* Node.signal<Flower>()

    const wet = Effect.flatMap(Meadow, meadow => meadow.wet)
    const flower = Effect.flatMap(Meadow, meadow => meadow.flower)
    const fly = Effect.fnUntraced(function*(target: Vec2.Vec2) {
      const { x, y } = yield* place.get
      const move = Steering.follow({ x, y }, [target], 0, 310 * clock.dt)
      if (target.x !== x) yield* left.set(target.x < x)
      yield* place.update(pose => ({ ...pose, ...move.position }))
      return move.arrived
    })
    const arrive = (at: Vec2.Vec2) => Effect.map(fly(at), there => there ? "Success" : "Running")

    const mind = yield* Behavior.make(Behavior.priority(
      Behavior.when(wet, Behavior.action("Shelter", Effect.as(fly(home), "Running"))),
      Behavior.when(Effect.map(nectar.get, load => load !== null), Behavior.sequence(
        Behavior.action("Carry", arrive(home)),
        Behavior.wait("Store", "500 millis"),
        Behavior.action("Deposit", Effect.gen(function*() {
          const load = yield* nectar.get
          yield* nectar.set(null)
          yield* honey.update(n => n + 1)
          if (load !== null) yield* delivered.emit(load)
        }))
      )),
      Behavior.sequence(
        Behavior.action("Fly", Effect.flatMap(flower, at => arrive(sites[at]!))),
        // The keeper may choose another flower in the meantime, and then the bee sets out again.
        Behavior.when(
          Effect.zipWith(flower, place.get, (at, pose) => Vec2.distance(sites[at]!, pose) === 0),
          Behavior.wait("Gather", "1 second")
        ),
        Behavior.action("Collect", Effect.flatMap(flower, nectar.set))
      )
    ), { while: Effect.flatMap(Meadow, meadow => meadow.passing) })
    return {
      now: Effect.all({
        active: mind.active, elapsed: mind.elapsed, position: Effect.map(place.get, ({ x, y }) => Vec2.make(x, y)),
        left: left.get, nectar: nectar.get, honey: honey.get
      }),
      delivered,
      restart: Effect.all([mind.restart, place.set({ ...home, angle: 0 }), left.set(false), nectar.set(null), honey.set(0)])
    }
  })
}) {}

export const MeadowScene = Node.implement(Meadow, {
  make: Effect.fnUntraced(function*() {
    const bee = yield* Honeybee.add("Bee")
    const flower = yield* Node.state<Flower>(0)
    const time = yield* Node.state(0)
    const paused = yield* Node.state(false)
    /** One tick that the keeper asked for during a pause. */
    const advance = yield* Node.state(false)
    const passing = yield* Node.state(true)
    // The meadow has a time of its own, which stands still while it is paused.
    const passed = yield* Node.signal()
    const sky = yield* Mode.make<{ Sunny: void; Rain: void; Drizzle: void }>()("Sky", "Sunny", sky => {
      const wet = (ticks: number, next: "Drizzle" | "Sunny") => Effect.gen(function*() {
        const left = yield* Node.state(ticks)
        yield* Node.connect(passed, Effect.fnUntraced(function*() {
          yield* left.update(n => n - 1)
          if ((yield* left.get) === 0) yield* sky.go(next)
        }))
        yield* Node.connect(Input.pressed(Controls.Weather), () => sky.go("Sunny"))
      })
      return {
        Sunny: Node.connect(Input.pressed(Controls.Weather), () => sky.go("Rain")),
        Rain: wet(hz * 4, "Drizzle"),
        Drizzle: wet(hz * 2, "Sunny")
      }
    })

    yield* Node.connect(bee.delivered, load => flower.update(now => now === load ? nextFlower[load] : now))
    yield* Node.connect(Node.told(Select), data => flower.set(data.flower))
    yield* Node.connect(Input.pressed(Controls.Tap), Effect.fnUntraced(function*() {
      const { X, Y } = yield* Input.read(Controls), at = picked(X, Y)
      if (at !== undefined) yield* flower.set(at)
    }))
    yield* Node.connect(Input.pressed(Controls.First), () => flower.set(0))
    yield* Node.connect(Input.pressed(Controls.Second), () => flower.set(1))
    yield* Node.connect(Input.pressed(Controls.Third), () => flower.set(2))
    yield* Node.connect(Input.pressed(Controls.Pause), () => paused.update(on => !on))
    yield* Node.connect(Input.pressed(Controls.Advance), () => Effect.when(advance.set(true), paused.get))
    yield* Node.connect(Input.pressed(Controls.Reset), () =>
      Effect.all([bee.restart, sky.go("Sunny"), flower.set(0), time.set(0), paused.set(false)]))
    // The meadow goes before the bee that is in it.
    yield* Node.process(Effect.gen(function*() {
      const goes = !(yield* paused.get) || (yield* advance.get)
      yield* advance.set(false)
      yield* passing.set(goes)
      if (!goes) return
      yield* passed.emit()
      yield* time.update(n => n + 1)
    }))
    return {
      wet: Effect.map(sky.now, sky => sky !== "Sunny"), flower: flower.get, passing: passing.get,
      bee: bee.now, sky: sky.now, time: time.get, paused: paused.get
    }
  })
})

export const MeadowGame = Node.simulation(MeadowScene, { input: [Controls], accepts: [Select], players: 1 })
