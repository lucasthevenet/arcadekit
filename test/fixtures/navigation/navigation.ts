import { Effect, Schema } from "effect"
import { Input, Node, Session } from "arcadekit"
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
export type Tool = typeof tool.Type

/**
 * The pilot's controls, declared beside the game that reads them.
 *
 * The chart is a canvas inside the page, so the pointer reads that surface instead of the whole mounted element: a
 * click on the buttons around it is not a click on the water.
 */
export const Controls = Input.actions("Pilot", {
  X: Input.axis([Input.pointer("x", { surface: true })]),
  Y: Input.axis([Input.pointer("y", { surface: true })]),
  Tap: Input.button([Input.press({ surface: true })]),
  Place: Input.button([Input.key("Enter")]),
  Pick: Input.choice({ tool }),
  Sail: Input.button([Input.key("Space")]),
  Budget: Input.choice({ budget }),
  Clear: Input.button([Input.key("KeyR")]),
  Left: Input.button([Input.key("ArrowLeft")], { repeat: true }),
  Right: Input.button([Input.key("ArrowRight")], { repeat: true }),
  Up: Input.button([Input.key("ArrowUp")], { repeat: true }),
  Down: Input.button([Input.key("ArrowDown")], { repeat: true })
})

/** Where a point of the chart surface, from -1 to 1 on each axis, falls on the grid. */
const under = (x: number, y: number) => Vec2.make(
  Math.min(chart.width - 1, Math.floor((x + 1) / 2 * chart.width)),
  Math.min(chart.height - 1, Math.floor((y + 1) / 2 * chart.height))
)

/** What the boat asks of the waters it is in. */
export class Waters extends Node.Contract<Waters, {
  readonly map: Effect.Effect<Nav.Grid>
  /** How many cells a tick the search for a route may look at. */
  readonly budget: Effect.Effect<number>
}>()("Waters") {}

/** The boat plots its own route, a few cells a tick, and sails along it. */
export class Boat extends Node.Service<Boat>()("Boat", {
  make: Effect.fnUntraced(function*() {
    const position = yield* Node.state(port)
    const heading = yield* Node.state(0)
    const sailing = yield* Node.state(false)
    const route = yield* Node.state<Nav.Search>(Nav.start(chart, port, destination), { schema: Nav.searchSchema })
    const next = yield* Node.state(0)
    const plot = (map: Nav.Grid, goal: Vec2.Vec2) => Effect.flatMap(position.get, from =>
      Effect.andThen(route.set(Nav.start(map, cell(from), goal)), next.set(0)))

    yield* Node.process(Effect.gen(function*() {
      const waters = yield* Waters
      yield* route.set(Nav.advance(yield* route.get, yield* waters.budget))
      const found = yield* route.get
      if (found._tag !== "Found" || !(yield* sailing.get)) return
      const from = yield* position.get, passed = yield* next.get
      const at = passed === 0 && same(from, found.path[0]) && found.path.length > 1 ? 1 : passed
      const target = found.path[at]!, map = yield* waters.map
      const move = Steering.follow(from, found.path, at, 4 * (yield* Node.delta) / map.rows[target.y]![target.x]!)
      yield* heading.set(Vec2.angle(Vec2.subtract(move.position, from)))
      yield* position.set(move.position)
      yield* next.set(move.next)
      yield* sailing.set(!move.arrived)
    }))
    return {
      position: position.get, heading: heading.get, sailing: sailing.get, route: route.get, next: next.get, plot,
      toggle: sailing.update(on => !on),
      /** Start again from the port. */
      depart: (map: Nav.Grid, goal: Vec2.Vec2, under: boolean) =>
        Effect.andThen(Effect.all([position.set(port), heading.set(0), sailing.set(under)]), plot(map, goal))
    }
  })
}) {}

export const Harbor = Node.implement(Waters, {
  make: Effect.fnUntraced(function*() {
    const map = yield* Node.state<Nav.Grid>(chart, { schema: Nav.gridSchema })
    const goal = yield* Node.state(destination)
    const budget = yield* Node.state(2)
    // The cell the next edit lands on: the arrow keys walk it and a tap moves it.
    const cursor = yield* Node.state(port)
    const tool = yield* Node.state<Tool>("buoy")
    const boat = yield* Boat.add("Boat")
    const arrived = Effect.zipWith(boat.position, goal.get, same)

    /** Drop a buoy, take one away or move the flag. Some cells refuse the edit. */
    const edit = Effect.fnUntraced(function*(point: Vec2.Vec2) {
      const now = yield* map.get, flag = yield* goal.get
      if (!Nav.walkable(chart, point) || same(point, port) || same(point, cell(yield* boat.position))) return
      if ((yield* tool.get) === "flag") {
        if (!Nav.walkable(now, point)) return
        yield* goal.set(point)
      } else {
        if (same(point, flag)) return
        const cost = now.rows[point.y]![point.x] ? 0 : chart.rows[point.y]![point.x]!
        yield* map.set(Nav.update(now, [{ x: point.x, y: point.y, cost }]))
      }
      yield* boat.plot(yield* map.get, yield* goal.get)
    })
    /** Move the cursor by one cell, inside the chart. */
    const walk = (dx: number, dy: number) => cursor.update(({ x, y }) => Vec2.make(
      Math.max(0, Math.min(chart.width - 1, x + dx)), Math.max(0, Math.min(chart.height - 1, y + dy))
    ))

    // A tap on the chart leaves the cursor there for the keys to carry on from.
    yield* Node.connect(Node.pressed(Controls.Tap), Effect.fnUntraced(function*({ player }) {
      const { X, Y } = yield* Node.input(Controls, player), point = under(X, Y)
      yield* cursor.set(point)
      yield* edit(point)
    }))
    yield* Node.connect(Node.pressed(Controls.Place), () => Effect.flatMap(cursor.get, edit))
    yield* Node.connect(Node.pressed(Controls.Pick), ({ data }) => tool.set(data.tool))
    yield* Node.connect(Node.pressed(Controls.Sail), Effect.fnUntraced(function*() {
      if ((yield* boat.route)._tag === "Unreachable") return
      if (yield* arrived) yield* boat.depart(yield* map.get, yield* goal.get, true)
      else yield* boat.toggle
    }))
    yield* Node.connect(Node.pressed(Controls.Budget), ({ data }) => budget.set(data.budget))
    yield* Node.connect(Node.pressed(Controls.Clear), () => Effect.andThen(
      Effect.all([map.set(chart), goal.set(destination), budget.set(2), cursor.set(port), tool.set("buoy")]),
      boat.depart(chart, destination, false)
    ))
    yield* Node.connect(Node.pressed(Controls.Left), () => walk(-1, 0))
    yield* Node.connect(Node.pressed(Controls.Right), () => walk(1, 0))
    yield* Node.connect(Node.pressed(Controls.Up), () => walk(0, -1))
    yield* Node.connect(Node.pressed(Controls.Down), () => walk(0, 1))
    return { boat, arrived, map: map.get, goal: goal.get, budget: budget.get, cursor: cursor.get, tool: tool.get }
  })
})

export const HarborGame = Node.simulation(Harbor, { input: [Controls] })

/** This machine's page. It holds the chart session. */
export class Pilot extends Node.Service<Pilot>()("Pilot", {
  make: () => Effect.map(Session.add("Chart", Session.local(HarborGame)), match => ({ match }))
}) {}
