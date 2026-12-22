import { Schema } from "effect"
import { Actions, Event, Message, Scene, Session } from "arcadekit"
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
const tool = Schema.Literals(["buoy", "flag"])
const edit = { x: Schema.Int, y: Schema.Int, tool }
const model = Schema.Struct({
  map: Nav.gridSchema, route: Nav.searchSchema, position: Vec2.schema, goal: Vec2.schema,
  next: Schema.Int, sailing: Schema.Boolean, budget, heading: Schema.Finite,
  /** The cell the next edit lands on: the arrow keys walk it and a tap moves it. */
  cursor: Vec2.schema, tool
})
export type Model = typeof model.Type
export type Tool = typeof tool.Type

/**
 * The pilot's controls, declared beside the scene that reads them.
 *
 * The chart is a canvas inside the page, so the pointer reads that surface instead of the whole mounted element: a
 * click on the buttons around it is not a click on the water.
 */
export const Controls = Actions.actions("pilot", {
  x: Actions.axis([Actions.pointer("x", { surface: true })]),
  y: Actions.axis([Actions.pointer("y", { surface: true })]),
  tap: Actions.button([Actions.press({ surface: true })]),
  place: Actions.button([Actions.key("Enter")]),
  sail: Actions.button([Actions.key("Space")]),
  clear: Actions.button([Actions.key("KeyR")]),
  left: Actions.button([Actions.key("ArrowLeft")], { repeat: true }),
  right: Actions.button([Actions.key("ArrowRight")], { repeat: true }),
  up: Actions.button([Actions.key("ArrowUp")], { repeat: true }),
  down: Actions.button([Actions.key("ArrowDown")], { repeat: true })
})

class Edited extends Event.make("Edited", edit) {}
class Toggled extends Event.make("Toggled") {}
class Cleared extends Event.make("Cleared") {}
class BudgetChanged extends Event.make("BudgetChanged", { budget }) {}
export class Edit extends Message.player("Edit", { input: edit }) {}
export class Toggle extends Message.player("Toggle") {}
export class Reset extends Message.player("Reset") {}
export class Budget extends Message.player("Budget", { input: { budget } }) {}
export class Pick extends Message.player("Pick", { input: { tool } }) {}

export const arrived = (m: Model) => same(m.position, m.goal)

function depart(map: Nav.Grid, goal: Vec2.Vec2, budget: number, sailing: boolean, pilot?: Model): Model {
  return {
    map, route: Nav.start(map, port, goal), position: port, goal, next: 0, heading: 0, sailing, budget,
    cursor: pilot?.cursor ?? port, tool: pilot?.tool ?? "buoy"
  }
}
const initial = () => depart(chart, destination, 2, false)

/** Where a point of the chart surface, from -1 to 1 on each axis, falls on the grid. */
const under = (x: number, y: number) => Vec2.make(
  Math.min(chart.width - 1, Math.floor((x + 1) / 2 * chart.width)),
  Math.min(chart.height - 1, Math.floor((y + 1) / 2 * chart.height))
)

/** What dropping a buoy or moving the flag changes, or `undefined` when the cell refuses the edit. */
function edited(m: Model, point: Vec2.Vec2, tool: Tool) {
  if (!Nav.walkable(chart, point) || same(point, port) || same(point, cell(m.position))) return undefined
  if (tool === "buoy" ? same(point, m.goal) : !Nav.walkable(m.map, point)) return undefined
  const goal = tool === "flag" ? point : m.goal
  const map = tool === "flag" ? m.map : Nav.update(m.map, [
    { x: point.x, y: point.y, cost: m.map.rows[point.y]![point.x] ? 0 : chart.rows[point.y]![point.x]! }
  ])
  return { map, goal, route: Nav.start(map, cell(m.position), goal), next: 0 }
}

/** Setting sail, pausing, or leaving the port again once the boat has arrived. `undefined` while no route exists. */
const underway = (m: Model): Model | undefined =>
  m.route._tag === "Unreachable" ? undefined
    : arrived(m) ? depart(m.map, m.goal, m.budget, true, m) : { ...m, sailing: !m.sailing }

/** The cursor moved by one cell, kept inside the chart. */
const walk = (m: Model, dx: number, dy: number) => Vec2.make(
  Math.max(0, Math.min(chart.width - 1, m.cursor.x + dx)),
  Math.max(0, Math.min(chart.height - 1, m.cursor.y + dy))
)

export const Harbor = Scene.simulation({
  name: "HarborPilot", model, input: Controls, messages: [Edit, Toggle, Reset, Budget, Pick],
  events: [Edited, Toggled, Cleared, BudgetChanged]
})

export const HarborLogic = Harbor.logic({
  init: initial,
  update: {
    Edit($, { x, y, tool }) {
      const change = edited($.model, Vec2.make(x, y), tool)
      return change === undefined ? $ : $.evolve(change).emit(new Edited({ x, y, tool }))
    },
    Toggle($) {
      const next = underway($.model)
      return next === undefined ? $ : $.set(next).emit(new Toggled())
    },
    Reset: $ => $.set(initial()).emit(new Cleared()),
    Budget: ($, { budget }) => $.evolve({ budget }).emit(new BudgetChanged({ budget })),
    Pick: ($, { tool }) => $.evolve({ tool })
  },
  press: {
    // A tap on the chart edits the cell under the pointer and leaves the cursor there for the keys to carry on from.
    tap($) {
      const { tool } = $.model
      const point = under($.input.x, $.input.y)
      const change = edited($.model, point, tool)
      return change === undefined ? $.evolve({ cursor: point })
        : $.evolve({ ...change, cursor: point }).emit(new Edited({ x: point.x, y: point.y, tool }))
    },
    place($) {
      const { cursor, tool } = $.model
      const change = edited($.model, cursor, tool)
      return change === undefined ? $ : $.evolve(change).emit(new Edited({ x: cursor.x, y: cursor.y, tool }))
    },
    sail($) {
      const next = underway($.model)
      return next === undefined ? $ : $.set(next).emit(new Toggled())
    },
    clear: $ => $.set(initial()).emit(new Cleared()),
    left: $ => $.evolve({ cursor: walk($.model, -1, 0) }),
    right: $ => $.evolve({ cursor: walk($.model, 1, 0) }),
    up: $ => $.evolve({ cursor: walk($.model, 0, -1) }),
    down: $ => $.evolve({ cursor: walk($.model, 0, 1) })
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

/**
 * This machine's root. A screen mounts a local scene and opens the simulation beneath it, so the page is one tree:
 * the chart session, the canvas that draws it and the controls around it.
 */
export const Pilot = Scene.local({ name: "Pilot" })
export const PilotLogic = Pilot.logic({ children: () => ({ chart: Session.local(HarborLogic) }) })
