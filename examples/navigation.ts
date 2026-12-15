import { Schema } from "effect"
import { Action, Event, Scene, Tick } from "arcadekit"
import { Vec2 } from "arcadekit/math"
import { Nav, Steering } from "arcadekit/navigation"

// Islands are solid. Crossing a reef takes four times as long as open water.
export const chart = Nav.grid([
  "##......##.......###",
  "###.....###.~~...###",
  "#...~~......~~....#.",
  "....~~..#....###....",
  "..###........##..~~.",
  "..####...##......~~.",
  "....#....###~~..###.",
  "......~~.##......###",
  "##....#..##........#",
  "###..###.##...###..."
].map(row => Array.from(row, c => c === "#" ? 0 : c === "~" ? 4 : 1)), { diagonal: true })

export const port = Vec2.make(1, 7)
const destination = Vec2.make(17, 3)
const cell = (v: Vec2.Vec2) => Vec2.make(Math.round(v.x), Math.round(v.y))
const same = (a: Vec2.Vec2, b: Vec2.Vec2) => a.x === b.x && a.y === b.y
const budget = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))
const edit = { x: Schema.Int, y: Schema.Int, tool: Schema.Literals(["buoy", "flag"]) }
const model = Schema.Struct({
  map: Nav.gridSchema, route: Nav.searchSchema, position: Vec2.schema, goal: Vec2.schema,
  next: Schema.Int, sailing: Schema.Boolean, budget, heading: Schema.Finite
})
export type Model = typeof model.Type

class Edited extends Event.make("Edited", edit) {}
class Toggled extends Event.make("Toggled") {}
class Cleared extends Event.make("Cleared") {}
class BudgetChanged extends Event.make("BudgetChanged", { budget }) {}
export class Edit extends Action.make("Edit", { input: edit, events: [Edited] }) {}
export class Toggle extends Action.make("Toggle", { events: [Toggled] }) {}
export class Reset extends Action.make("Reset", { events: [Cleared] }) {}
export class Budget extends Action.make("Budget", { input: { budget }, events: [BudgetChanged] }) {}

export const arrived = (m: Model) => same(m.position, m.goal)

function depart(map: Nav.Grid, goal: Vec2.Vec2, budget: number, sailing: boolean): Model {
  return {
    map, route: Nav.start(map, port, goal), position: port, goal, next: 0, heading: 0, sailing, budget
  }
}
const initial = () => depart(chart, destination, 2, false)

export const Harbor = Scene.define({
  name: "HarborPilot", clock: Tick.fixed(60), model, actions: [Edit, Toggle, Reset, Budget]
}).logic({
  init: initial,
  decide: {
    Edit({ model }, { x, y, tool }) {
      const point = Vec2.make(x, y)
      if (!Nav.walkable(chart, point) || same(point, port) || same(point, cell(model.position))) return []
      if (tool === "buoy" ? same(point, model.goal) : !Nav.walkable(model.map, point)) return []
      return [new Edited({ x, y, tool })]
    },
    Toggle: ({ model }) => model.route._tag === "Unreachable" ? [] : [new Toggled()],
    Reset: () => [new Cleared()],
    Budget: (_, { budget }) => [new BudgetChanged({ budget })]
  },
  evolve: {
    Edited(m, { x, y, tool }) {
      const goal = tool === "flag" ? Vec2.make(x, y) : m.goal
      const map = tool === "flag" ? m.map : Nav.update(m.map, [
        { x, y, cost: m.map.rows[y]![x] ? 0 : chart.rows[y]![x]! }
      ])
      return { ...m, map, goal, route: Nav.start(map, cell(m.position), goal), next: 0 }
    },
    Toggled: m => arrived(m) ? depart(m.map, m.goal, m.budget, true) : { ...m, sailing: !m.sailing },
    Cleared: initial,
    BudgetChanged: (m, { budget }) => ({ ...m, budget })
  },
  step({ model: m, dt }) {
    const route = Nav.advance(m.route, m.budget)
    if (route._tag !== "Found" || !m.sailing) return route === m.route ? m : { ...m, route }
    const next = m.next === 0 && same(m.position, route.path[0]) && route.path.length > 1 ? 1 : m.next
    const target = route.path[next]!
    const distance = 4 * dt / m.map.rows[target.y]![target.x]!
    const move = Steering.follow(m.position, route.path, next, distance)
    const heading = Vec2.angle(Vec2.subtract(move.position, m.position))
    return { ...m, route, position: move.position, heading, next: move.next, sailing: !move.arrived }
  }
})
