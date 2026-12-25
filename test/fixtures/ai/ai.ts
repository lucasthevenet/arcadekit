import { Schema } from "effect"
import { Input, Message, Scene, Session, Tick } from "arcadekit"
import { BehaviorTree, Statechart } from "arcadekit/ai"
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

class Shower extends Message.make("Shower") {}
class Sunshine extends Message.make("Sunshine") {}

export const Sky = Statechart.make({
  name: "Sky", initial: "Sunny", accepts: [Shower, Sunshine],
  states: {
    Sunny: { on: { Shower: "Wet" } },
    Wet: { initial: "Rain", on: { Sunshine: "Sunny" } },
    Rain: { parent: "Wet", after: { ticks: hz * 4, target: "Drizzle" } },
    Drizzle: { parent: "Wet", after: { ticks: hz * 2, target: "Sunny" } }
  }
})

const board = Schema.Struct({
  position: Vec2.schema, left: Schema.Boolean, nectar: Schema.NullOr(flower), honey: Schema.Int
})
function fly(bee: typeof board.Type, target: Vec2.Vec2) {
  const dx = target.x - bee.position.x
  const move = Steering.follow(bee.position, [target], 0, 310 * clock.dt)
  return { arrived: move.arrived, bee: { ...bee, position: move.position, left: dx === 0 ? bee.left : dx < 0 } }
}

export const Bee = BehaviorTree.make({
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

class Selected extends Message.make("Selected", { flower }) {}
class Paused extends Message.make("Paused") {}
class Advanced extends Message.make("Advanced") {}
class Restarted extends Message.make("Restarted") {}

/**
 * The keeper's controls. The meadow is a canvas inside the page, so the pointer reads that surface: a click on a
 * flower is a click on the painting, and one on the buttons around it is not.
 */
export const Controls = Input.actions("Meadow", {
  Select: Input.choice({ flower }),
  X: Input.axis([Input.pointer("x", { surface: true })]),
  Y: Input.axis([Input.pointer("y", { surface: true })]),
  Tap: Input.button([Input.press({ surface: true })]),
  Pause: Input.button([Input.key("Space")]),
  Weather: Input.button([Input.key("KeyR")]),
  Advance: Input.button([Input.key("KeyN")]),
  Reset: Input.button(),
  First: Input.button([Input.key("Digit1")]),
  Second: Input.button([Input.key("Digit2")]),
  Third: Input.button([Input.key("Digit3")])
})

const model = Schema.Struct({
  sky: Sky.schema, bee: Bee.schema, flower, time: Schema.Int, paused: Schema.Boolean, advance: Schema.Boolean
})
export type Model = typeof model.Type
const initial = (): Model => ({
  sky: Sky.initial(), bee: Bee.initial({ position: home, nectar: null, honey: 0, left: false }),
  flower: 0, time: 0, paused: false, advance: false
})

/** The flower under a point of the meadow surface, from -1 to 1 on each axis, or `undefined` between them. */
const picked = (x: number, y: number) => {
  const point = Vec2.make((x + 1) / 2 * width, (y + 1) / 2 * height)
  const at = flowers.findIndex(f => Vec2.distance(f, point) < 100)
  return at === -1 ? undefined : ([0, 1, 2] as const satisfies readonly Flower[])[at]
}

export const Meadow = Scene.simulation({
  name: "PollenPatrol", model, input: Controls,
  emits: [Selected, Shower, Sunshine, Paused, Advanced, Restarted]
})

/** Choosing a flower cancels gathering without dropping a load. */
const chosen = (m: Model, flower: Flower) =>
  m.bee.active === "Gather" && flower !== m.flower ? Bee.initial(m.bee.board) : m.bee

export const MeadowLogic = Meadow.logic({
  init: initial,
  on: {
    Select: ($, { flower }) => $.evolve({ bee: chosen($.model, flower), flower }).emit(new Selected({ flower })),
    Tap($) {
      const flower = picked($.input.X, $.input.Y)
      return flower === undefined ? $
        : $.evolve({ bee: chosen($.model, flower), flower }).emit(new Selected({ flower }))
    },
    Pause: $ => $.evolve({ paused: b => !b }).emit(new Paused()),
    Weather($) {
      const change = Sky.matches($.model.sky, "Wet") ? new Sunshine() : new Shower()
      return $.evolve({ sky: sky => Sky.send(sky, change).state }).emit(change)
    },
    Advance: $ => $.model.paused ? $.evolve({ advance: true }).emit(new Advanced()) : $,
    Reset: $ => $.set(initial()).emit(new Restarted()),
    First: $ => $.evolve({ bee: chosen($.model, 0), flower: 0 }).emit(new Selected({ flower: 0 })),
    Second: $ => $.evolve({ bee: chosen($.model, 1), flower: 1 }).emit(new Selected({ flower: 1 })),
    Third: $ => $.evolve({ bee: chosen($.model, 2), flower: 2 }).emit(new Selected({ flower: 2 }))
  },
  step({ model: m }) {
    if (m.paused && !m.advance) return m
    const sky = Sky.step(m.sky).state
    const bee = Bee.step(m.bee, { wet: Sky.matches(sky, "Wet"), flower: m.flower }).state
    const delivered = bee.board.honey > m.bee.board.honey
    const flower = delivered && m.bee.board.nectar === m.flower ? nextFlower[m.flower] : m.flower
    return { ...m, sky, bee, flower, time: m.time + 1, advance: false }
  }
})

/** This machine's root: one meadow session under the local scene the screen mounts. */
export const Patrol = Scene.local({ name: "Patrol" })
export const PatrolLogic = Patrol.logic({ children: () => ({ meadow: Session.local(MeadowLogic) }) })
