import { Effect, Schema } from "effect"
import { Input, Message, Mode, Node, Tick } from "arcadekit"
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
export const gatherTicks = 60, storeTicks = 30
const clock = Tick.fixed(hz)

const board = Schema.Struct({
  position: Vec2.schema, left: Schema.Boolean, nectar: Schema.NullOr(flower), honey: Schema.Int
})
function fly(bee: typeof board.Type, target: Vec2.Vec2) {
  const dx = target.x - bee.position.x
  const move = Steering.follow(bee.position, [target], 0, 310 * clock.dt)
  return { arrived: move.arrived, bee: { ...bee, position: move.position, left: dx === 0 ? bee.left : dx < 0 } }
}

export const Bee = Behavior.tree({
  name: "Bee", board, input: Schema.Struct({ wet: Schema.Boolean, flower })
}, b => b.priority(
  b.when(({ input }) => input.wet,
    b.action("Shelter", ({ board, running }) => running(fly(board, home).bee))
  ),
  b.when(({ board }) => board.nectar !== null, b.sequence(
    b.action("Carry", ({ board, success, running }) => {
      const move = fly(board, home)
      return move.arrived ? success(move.bee) : running(move.bee)
    }),
    b.wait("Store", storeTicks),
    b.action("Deposit", ({ board, success }) => success({ ...board, nectar: null, honey: board.honey + 1 }))
  )),
  b.sequence(
    b.action("Fly", ({ board, input, running, success }) => {
      const move = fly(board, sites[input.flower]!)
      return move.arrived ? success(move.bee) : running(move.bee)
    }),
    b.wait("Gather", gatherTicks),
    b.action("Collect", ({ board, input, success }) => success({ ...board, nectar: input.flower }))
  )
))

/**
 * The keeper's controls. The meadow is a canvas inside the page, so the pointer reads that surface: a click on a
 * flower is a click on the painting, and one on the buttons around it is not.
 */
export const Controls = Input.actions("Meadow", {
  X: Input.axis([Input.pointer("x", { surface: true })]),
  Y: Input.axis([Input.pointer("y", { surface: true })]),
  Tap: Input.button([Input.click({ surface: true })]),
  Pause: Input.button([Input.key("Space")]),
  Weather: Input.button([Input.key("KeyR")]),
  Advance: Input.button([Input.key("KeyN")]),
  Reset: Input.button(),
  First: Input.button([Input.key("Digit1")]),
  Second: Input.button([Input.key("Digit2")]),
  Third: Input.button([Input.key("Digit3")])
})
export class Select extends Message.player("Meadow.Select", { flower }) {}

/** The flower under a point of the meadow surface, from -1 to 1 on each axis, or `undefined` between them. */
const picked = (x: number, y: number) => {
  const point = Vec2.make((x + 1) / 2 * width, (y + 1) / 2 * height)
  const at = flowers.findIndex(f => Vec2.distance(f, point) < 100)
  return at === -1 ? undefined : ([0, 1, 2] as const satisfies readonly Flower[])[at]
}

/** A bee with a mind of its own. The meadow tells it the weather and which flower to visit. */
export class Honeybee extends Node.Service<Honeybee>()("Honeybee", {
  make: Effect.fnUntraced(function*() {
    const fresh = Bee.initial({ position: home, nectar: null, honey: 0, left: false })
    const mind = yield* Node.state(fresh)
    return {
      mind: mind.get,
      live: (input: { readonly wet: boolean; readonly flower: Flower }) => mind.update(now => Bee.step(now, input).state),
      /** Stop gathering, without dropping a load. */
      leave: mind.update(now => now.active === "Gather" ? Bee.initial(now.board) : now),
      restart: mind.set(fresh)
    }
  })
}) {}

export class Meadow extends Node.Service<Meadow>()("Meadow", {
  make: Effect.fnUntraced(function*() {
    const bee = yield* Honeybee.add("Bee")
    const flower = yield* Node.state<Flower>(0)
    const time = yield* Node.state(0)
    const paused = yield* Node.state(false)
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

    const select = Effect.fnUntraced(function*(next: Flower) {
      if (next !== (yield* flower.get)) yield* bee.leave
      yield* flower.set(next)
    })
    const pass = Effect.gen(function*() {
      yield* passed.emit()
      const target = yield* flower.get, { board: before } = yield* bee.mind
      yield* bee.live({ wet: (yield* sky.now) !== "Sunny", flower: target })
      const { board } = yield* bee.mind
      if (board.honey > before.honey && before.nectar === target) yield* flower.set(nextFlower[target])
      yield* time.update(n => n + 1)
    })

    yield* Node.connect(Node.told(Select), data => select(data.flower))
    yield* Node.connect(Input.pressed(Controls.Tap), Effect.fnUntraced(function*() {
      const { X, Y } = yield* Input.read(Controls), flower = picked(X, Y)
      if (flower !== undefined) yield* select(flower)
    }))
    yield* Node.connect(Input.pressed(Controls.First), () => select(0))
    yield* Node.connect(Input.pressed(Controls.Second), () => select(1))
    yield* Node.connect(Input.pressed(Controls.Third), () => select(2))
    yield* Node.connect(Input.pressed(Controls.Pause), () => paused.update(on => !on))
    yield* Node.connect(Input.pressed(Controls.Advance), () => Effect.when(pass, paused.get))
    yield* Node.connect(Input.pressed(Controls.Reset), () =>
      Effect.all([bee.restart, sky.go("Sunny"), flower.set(0), time.set(0), paused.set(false)]))
    yield* Node.process(Effect.when(pass, Effect.map(paused.get, on => !on)))
    return { bee: bee.mind, sky: sky.now, flower: flower.get, time: time.get, paused: paused.get }
  })
}) {}

export const MeadowGame = Node.simulation(Meadow, { input: [Controls], accepts: [Select], players: 1 })
