import { Schema } from "effect"
import { Actions, Event, Message, Scene, Session, Tick } from "arcadekit"
import { Behavior, Statechart } from "arcadekit/ai"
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

class Shower extends Event.make("Shower") {}
class Sunshine extends Event.make("Sunshine") {}
export class Weather extends Message.player("Weather") {}

export const Sky = Statechart.make({
  name: "Sky", initial: "Sunny", events: [Shower, Sunshine],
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

class Selected extends Event.make("Selected", { flower }) {}
class Paused extends Event.make("Paused") {}
class Advanced extends Event.make("Advanced") {}
class Restarted extends Event.make("Restarted") {}
export class Select extends Message.player("Select", { input: { flower } }) {}
export class Pause extends Message.player("Pause") {}
export class Advance extends Message.player("Advance") {}
export class Reset extends Message.player("Reset") {}

/**
 * The keeper's controls. The meadow is a canvas inside the page, so the pointer reads that surface: a click on a
 * flower is a click on the painting, and one on the buttons around it is not.
 */
export const Controls = Actions.actions("meadow", {
  x: Actions.axis([Actions.pointer("x", { surface: true })]),
  y: Actions.axis([Actions.pointer("y", { surface: true })]),
  tap: Actions.button([Actions.press({ surface: true })]),
  pause: Actions.button([Actions.key("Space")]),
  weather: Actions.button([Actions.key("KeyR")]),
  advance: Actions.button([Actions.key("KeyN")]),
  first: Actions.button([Actions.key("Digit1")]),
  second: Actions.button([Actions.key("Digit2")]),
  third: Actions.button([Actions.key("Digit3")])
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
  name: "PollenPatrol", model, input: Controls, messages: [Select, Weather, Pause, Advance, Reset],
  events: [Selected, Shower, Sunshine, Paused, Advanced, Restarted]
})

/** Choosing a flower cancels gathering without dropping a load. */
const chosen = (m: Model, flower: Flower) =>
  m.bee.active === "Gather" && flower !== m.flower ? Bee.initial(m.bee.board) : m.bee

export const MeadowLogic = Meadow.logic({
  init: initial,
  update: {
    Weather($) {
      const event = Sky.matches($.model.sky, "Wet") ? new Sunshine() : new Shower()
      return $.evolve({ sky: sky => Sky.send(sky, event).state }).emit(event)
    },
    Select: ($, { flower }) => $.evolve({ bee: chosen($.model, flower), flower }).emit(new Selected({ flower })),
    Pause: $ => $.evolve({ paused: b => !b }).emit(new Paused()),
    Advance: $ => $.model.paused ? $.evolve({ advance: true }).emit(new Advanced()) : $.model,
    Reset: $ => $.set(initial()).emit(new Restarted())
  },
  press: {
    tap($) {
      const flower = picked($.input.x, $.input.y)
      return flower === undefined ? $
        : $.evolve({ bee: chosen($.model, flower), flower }).emit(new Selected({ flower }))
    },
    pause: $ => $.evolve({ paused: b => !b }).emit(new Paused()),
    weather($) {
      const event = Sky.matches($.model.sky, "Wet") ? new Sunshine() : new Shower()
      return $.evolve({ sky: sky => Sky.send(sky, event).state }).emit(event)
    },
    advance: $ => $.model.paused ? $.evolve({ advance: true }).emit(new Advanced()) : $,
    first: $ => $.evolve({ bee: chosen($.model, 0), flower: 0 }).emit(new Selected({ flower: 0 })),
    second: $ => $.evolve({ bee: chosen($.model, 1), flower: 1 }).emit(new Selected({ flower: 1 })),
    third: $ => $.evolve({ bee: chosen($.model, 2), flower: 2 }).emit(new Selected({ flower: 2 }))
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
