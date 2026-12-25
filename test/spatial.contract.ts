import { Option, pipe } from "effect"
import { Entity, System, World } from "arcadekit"
import { Bounds2, Mat3, Mat4, Quat, Vec2, Vec3 } from "arcadekit/math"
import { Spatial2D, Spatial3D, Transform2D, Transform3D } from "arcadekit/spatial"

declare const id: Entity.Id
const point = pipe(Vec2.unitX, Vec2.rotate(1), Vec2.add(Vec2.one))
const turned: Vec3.Vec3 = pipe(Quat.identity, Quat.rotate(Vec3.unitZ))
void turned
// @ts-expect-error two dimensions cannot supply a 3D rotation axis
Quat.fromAxisAngle(point, 1)
// @ts-expect-error the inverse is optional
Mat3.transformPoint(Mat3.inverse(Mat3.identity), point)
// @ts-expect-error matrix dimensions do not match
Mat4.multiply(Mat3.identity, Mat4.identity)
// @ts-expect-error immutable vectors
point.x = 5
// @ts-expect-error immutable matrices
Mat4.identity[0] = 3
const Ship = Entity.make("Ship", { has: { local: Transform2D.Local, parent: Transform2D.Parent } })
const plan = World.make({ entities: [Ship] })
const view = plan.initial()
const transforms: Transform2D.Hierarchy = Transform2D.hierarchy(view)
const items = transforms.bounds(Bounds2.point(point))
const index = Spatial2D.grid(items, { cellSize: 16 })
// @ts-expect-error 2D entries have no Z coordinate
Spatial3D.bvh(items)
// @ts-expect-error a snapshot has no write access
Transform2D.reparent(view, id, undefined)
// @ts-expect-error no 3D transforms in this world
Transform3D.world(view, id)
const hit = Option.getOrThrow(index.nearest(point))
transforms.world(hit.entity)
plan.edit(view, writer => {
  Transform2D.reparent(writer, id, undefined)
  writer.set(id, Transform2D.Local, { x: 2 })
  // @ts-expect-error the value must match its component
  writer.set(id, Transform2D.Local, { x: "2" })
})
System.make("Scan", { phase: "contacts", queries: { places: Transform2D.query }, step: ({ queries, targets }) => {
  Transform2D.hierarchy({ rows: queries.places, targets })
  // @ts-expect-error a hierarchy needs to know whom an entity hangs from
  Transform2D.hierarchy({ rows: queries.places })
} })
