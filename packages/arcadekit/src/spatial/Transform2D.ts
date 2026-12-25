import * as Component from "../ecs/Component.js"
import type { Id } from "../ecs/Id.js"
import * as Field from "../ecs/Field.js"
import * as Relation from "../ecs/Relation.js"
import * as Bounds2 from "../math/Bounds2.js"
import * as Mat3 from "../math/Mat3.js"
import * as Vec2 from "../math/Vec2.js"
import * as Tree from "./hierarchy.js"

/** Translation followed by the columns of the linear part. Retains shear from a change of parent. */
export const Local = Component.make("Transform2D.Local", {
  x: Field.f64(0), y: Field.f64(0),
  xx: Field.f64(1), xy: Field.f64(0),
  yx: Field.f64(0), yy: Field.f64(1)
})
export type Local = Component.Data<typeof Local>
export const Parent = Relation.parent("Transform2D.Parent")

export function matrix(v: Local): Mat3.Mat3 {
  return Mat3.make(
    v.xx, v.xy, 0,
    v.yx, v.yy, 0,
    v.x, v.y, 1
  )
}

export function fromMatrix(m: Mat3.Mat3): Local {
  if (!Mat3.isAffine(m)) throw new RangeError("Expected an affine transform")
  return Object.freeze({
    x: m[6], y: m[7],
    xx: m[0], xy: m[1],
    yx: m[3], yy: m[4]
  })
}

export function local(options: {
  readonly x?: number
  readonly y?: number
  readonly angle?: number
  readonly scale?: number | Vec2.Vec2
} = {}): Local {
  const { x = 0, y = 0, angle, scale } = options
  return fromMatrix(Mat3.compose(Vec2.make(x, y), angle,
    typeof scale === "number" ? Vec2.scale(Vec2.one, scale) : scale))
}

const api = Tree.transforms<typeof Local, typeof Parent, Mat3.Mat3, Bounds2.Bounds2>(
  Local, Parent, { matrix, fromMatrix, multiply: Mat3.multiply, inverse: Mat3.inverse, transform: Bounds2.transform }
)

export type Hierarchy = Tree.Hierarchy<Mat3.Mat3, Bounds2.Bounds2>
export const query: Tree.Locals<typeof Local> = api.query
/** Resolve a single chain of ancestors, starting from the entity. */
export const world: (view: Tree.Reader<typeof Local, typeof Parent>, entity: Id) => Mat3.Mat3 = api.world
/** Snapshot all world matrices from a view, or from a system: `hierarchy({ rows: $.queries.locals, targets: $.targets })`. */
export const hierarchy: (source: Tree.Source<typeof Local, typeof Parent>) => Hierarchy = api.hierarchy
/** Pass undefined to detach. With keepWorld, a singular destination is an error. */
export const reparent: Tree.Reparent<typeof Local, typeof Parent> = api.reparent
