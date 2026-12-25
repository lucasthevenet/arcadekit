import * as Component from "../ecs/Component.js"
import type { Id } from "../ecs/Id.js"
import * as Field from "../ecs/Field.js"
import * as Relation from "../ecs/Relation.js"
import * as Bounds3 from "../math/Bounds3.js"
import * as Mat4 from "../math/Mat4.js"
import type * as Quat from "../math/Quat.js"
import * as Vec3 from "../math/Vec3.js"
import * as Tree from "./hierarchy.js"

/** Translation followed by the columns of the linear part. Retains shear from a change of parent. */
export const Local = Component.make("Transform3D.Local", {
  x: Field.f64(0), y: Field.f64(0), z: Field.f64(0),
  xx: Field.f64(1), xy: Field.f64(0), xz: Field.f64(0),
  yx: Field.f64(0), yy: Field.f64(1), yz: Field.f64(0),
  zx: Field.f64(0), zy: Field.f64(0), zz: Field.f64(1)
})
export type Local = Component.Data<typeof Local>
export const Parent = Relation.parent("Transform3D.Parent")

export function matrix(v: Local): Mat4.Mat4 {
  return Mat4.make(
    v.xx, v.xy, v.xz, 0,
    v.yx, v.yy, v.yz, 0,
    v.zx, v.zy, v.zz, 0,
    v.x, v.y, v.z, 1
  )
}

export function fromMatrix(m: Mat4.Mat4): Local {
  if (!Mat4.isAffine(m)) throw new RangeError("Expected an affine transform")
  return Object.freeze({
    x: m[12], y: m[13], z: m[14],
    xx: m[0], xy: m[1], xz: m[2],
    yx: m[4], yy: m[5], yz: m[6],
    zx: m[8], zy: m[9], zz: m[10]
  })
}

export function local(options: {
  readonly x?: number
  readonly y?: number
  readonly z?: number
  readonly rotation?: Quat.Quat
  readonly scale?: number | Vec3.Vec3
} = {}): Local {
  const { x = 0, y = 0, z = 0, rotation, scale } = options
  return fromMatrix(Mat4.compose(Vec3.make(x, y, z), rotation,
    typeof scale === "number" ? Vec3.scale(Vec3.one, scale) : scale))
}

const api = Tree.transforms<typeof Local, typeof Parent, Mat4.Mat4, Bounds3.Bounds3>(
  Local, Parent, { matrix, fromMatrix, multiply: Mat4.multiply, inverse: Mat4.inverse, transform: Bounds3.transform }
)

export type Hierarchy = Tree.Hierarchy<Mat4.Mat4, Bounds3.Bounds3>
export const query: Tree.Locals<typeof Local> = api.query
/** Resolve a single chain of ancestors, starting from the entity. */
export const world: (view: Tree.Reader<typeof Local, typeof Parent>, entity: Id) => Mat4.Mat4 = api.world
/** Snapshot all world matrices from a view, or from a system: `hierarchy({ rows: $.queries.locals, targets: $.targets })`. */
export const hierarchy: (source: Tree.Source<typeof Local, typeof Parent>) => Hierarchy = api.hierarchy
/** Pass undefined to detach. With keepWorld, a singular destination is an error. */
export const reparent: Tree.Reparent<typeof Local, typeof Parent> = api.reparent
