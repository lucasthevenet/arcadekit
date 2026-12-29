import { pipe, Schema } from "effect"
import { Resource } from "arcadekit/ecs"
import { Vec2 } from "arcadekit/math"
import { Nav, Steering } from "arcadekit/navigation"

const grid = Nav.grid([[1, 2], [0, 1]])
const mesh = Nav.mesh([[Vec2.zero, Vec2.unitX, Vec2.unitY]])
const job: Nav.Search = pipe(Nav.start(grid, Vec2.zero, Vec2.one), Nav.advance(1))
Resource.make("Path", Nav.searchSchema, () => job)
const result: Nav.Result = Nav.findPath(mesh, Vec2.zero, Vec2.unitX)
Schema.encodeSync(Nav.resultSchema)(result)
if (job._tag === "Searching") Nav.explored(job)
if (result._tag === "Found") {
  const start: Vec2.Vec2 = result.path[0]
  const move = Steering.follow(start, result.path, 0, 0.1)
  // @ts-expect-error progress is immutable
  move.next++
  // @ts-expect-error a path has no mutable waypoint list
  result.path.push(start)
}
// @ts-expect-error a route may still be in progress or unreachable
job.path
// @ts-expect-error only grid cells can be edited
Nav.update(mesh, [])
// @ts-expect-error an edit includes its new cost
Nav.update(grid, [Vec2.zero])
// @ts-expect-error terrain is an immutable snapshot
grid.rows[0]![0] = 1
// @ts-expect-error results have no open search to inspect
Nav.explored(result)
const unit: Nav.Unit = { radius: 0.4 }
Nav.walkable(grid, Vec2.zero, unit)
Nav.findPath(grid, Vec2.zero, Vec2.one, unit)
Nav.start(grid, Vec2.zero, Vec2.one, unit)
// @ts-expect-error the polygons of a mesh leave room for the unit
Nav.findPath(mesh, Vec2.zero, Vec2.unitX, unit)
