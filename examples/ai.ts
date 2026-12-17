import { Schema } from "effect"
import { Action, Event, Scene, Tick } from "arcadekit"
import { Behavior, Statechart } from "arcadekit/ai"
import { Vec2 } from "arcadekit/math"
import { Steering } from "arcadekit/navigation"

export const width = 1040, height = 456
export const home = Vec2.make(160, 246)
export const flowers = [Vec2.make(407, 268), Vec2.make(643, 206), Vec2.make(880, 259)] as const
export const sites = flowers.map(p => Vec2.add(p, Vec2.make(0, -68)))
const flower = Schema.Literals([0, 1, 2])
const nextFlower = [1, 2, 0] as const
export const hz = 60
export const gatherTicks = 60, storeTicks = 30
const clock = Tick.fixed(hz)

class Shower extends Event.make("Shower") {}
class Sunshine extends Event.make("Sunshine") {}
export class Weather extends Action.player("Weather", { events: [Shower, Sunshine] }) {}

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
export class Select extends Action.make("Select", { input: { flower }, events: [Selected] }) {}
export class Pause extends Action.make("Pause", { events: [Paused] }) {}
export class Advance extends Action.make("Advance", { events: [Advanced] }) {}
export class Reset extends Action.make("Reset", { events: [Restarted] }) {}

const model = Schema.Struct({
  sky: Sky.schema, bee: Bee.schema, flower, time: Schema.Int, paused: Schema.Boolean, advance: Schema.Boolean
})
export type Model = typeof model.Type
const initial = (): Model => ({
  sky: Sky.initial(), bee: Bee.initial({ position: home, nectar: null, honey: 0, left: false }),
  flower: 0, time: 0, paused: false, advance: false
})

export const Meadow = Scene.define({
  name: "PollenPatrol", clock, model, actions: [Select, Weather, Pause, Advance, Reset]
}).logic({
  init: initial,
  decide: {
    Weather: ({ model }) => [Sky.matches(model.sky, "Wet") ? new Sunshine() : new Shower()],
    Select: (_, { flower }) => [new Selected({ flower })],
    Pause: () => [new Paused()],
    Advance: ({ model }) => model.paused ? [new Advanced()] : [],
    Reset: () => [new Restarted()]
  },
  evolve: {
    Shower: (m, e) => ({ ...m, sky: Sky.send(m.sky, e).state }),
    Sunshine: (m, e) => ({ ...m, sky: Sky.send(m.sky, e).state }),
    Selected(m, { flower }) {
      // A new destination cancels gathering, but never drops a load or interrupts delivery.
      const bee = m.bee.active === "Gather" && flower !== m.flower ? Bee.initial(m.bee.board) : m.bee
      return { ...m, bee, flower }
    },
    Paused: m => ({ ...m, paused: !m.paused }),
    Advanced: m => ({ ...m, advance: true }),
    Restarted: initial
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
