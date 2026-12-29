import { Effect } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Vec2 } from "arcadekit/math"
import { Avoidance, Nav, Steering } from "arcadekit/navigation"
import { Groups } from "arcadekit/physics/2d"

const map = Nav.grid([[1, 1]]), mesh = Nav.mesh([[Vec2.zero, Vec2.unitX, Vec2.unitY]])
const size: Avoidance.Options = { radius: 0.4 }
const limits: Avoidance.Limits = { speed: 3, map }

class Guard extends Node.Service<Guard>()("Guard", {
  make: Effect.fnUntraced(function*({ start, goal }: { readonly start: Vec2.Vec2; readonly goal: Vec2.Vec2 }) {
    const place = yield* Node2D.place(start), unit: Avoidance.Unit = yield* Avoidance.unit(size)
    yield* Node.process(Effect.gen(function*() {
      // The size of a unit is the size for `Nav`, a path of `Nav` is one to follow, and `Steering` says what is wanted.
      const found = Nav.findPath(map, start, goal, size), at = yield* place.get
      if (found._tag !== "Found") return
      const step: Avoidance.Step = yield* unit.follow(found.path, { speed: 3, map })
      const velocity: Vec2.Vec2 = yield* unit.steer(Steering.arrive(at, goal, 3, 1), limits)
      yield* unit.steer(velocity)
      const done: boolean = step.arrived || step.lost
      void done
      // @ts-expect-error an answer is immutable
      step.velocity = velocity
      // @ts-expect-error and so is its velocity
      step.velocity.x = 0
      // @ts-expect-error a velocity says nothing about a path
      void velocity.arrived
      // @ts-expect-error a path needs a speed
      unit.follow(found.path, { map })
      // @ts-expect-error a path needs its limits
      unit.follow(found.path)
      // @ts-expect-error a path is a list, and one point is not
      unit.follow(goal, { speed: 3 })
      // @ts-expect-error a unit keeps out of the walls of a grid, and a mesh has none
      unit.steer(velocity, { map: mesh })
      // @ts-expect-error there is no priority
      unit.steer(velocity, { priority: 1 })
    }))
    return { place: place.get }
  })
}) {}
void Guard

class Team extends Node.Service<Team>()("Team", {
  make: Effect.andThen(Node2D.place(Vec2.zero), Effect.asVoid(Avoidance.unit({ radius: 1, groups: Groups.make(1, 2) })))
}) {}
Session.run(Node.simulation(Team))

// @ts-expect-error a unit has a size
Avoidance.unit({ groups: Groups.all })
// @ts-expect-error groups are a number, and not a name
Avoidance.unit({ radius: 1, groups: "red" })
class Late extends Node.Service<Late>()("Late", { make: Node.process(Avoidance.unit(size)) }) {}
// @ts-expect-error a node is a unit from `make` on, and not from a handler
Session.run(Node.simulation(Late))
// @ts-expect-error a program is no node, so it is no unit
Effect.runSync(Avoidance.unit(size))
