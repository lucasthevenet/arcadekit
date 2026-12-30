import { strict as assert } from "node:assert"
import { test } from "vitest"
import { Option, Schema, pipe } from "effect"
import * as Three from "three"
import { Bounds2, Bounds3, Mat3, Mat4, Quat, Scalar, Vec2, Vec3 } from "arcadekit/math"

function close(actual: readonly number[], expected: readonly number[]) {
  assert.equal(actual.length, expected.length)
  actual.forEach((n, i) => assert.ok(Math.abs(n - expected[i]!) < 1e-9, `element ${i}: ${n} ≠ ${expected[i]}`))
}

test("vector operations accept structural data and support both Effect calling styles", () => {
  const v = pipe(Vec2.make(3, 4), Vec2.normalize, Vec2.scale(10), Vec2.subtract(Vec2.unitX))
  assert.deepEqual(v, { x: 5, y: 8 })
  assert.ok(Object.isFrozen(v))
  assert.equal(Vec2.normalize(Vec2.zero), Vec2.zero)
  assert.equal(Vec3.normalize(Vec3.zero), Vec3.zero)
  close(Vec2.toTuple(Vec2.rotate(Vec2.unitX, Math.PI / 2)), [0, 1])
  assert.equal(Vec2.cross(v, Vec2.perpendicular(v)), Vec2.lengthSquared(v))
  assert.deepEqual(Vec3.cross(Vec3.unitX, Vec3.unitY), Vec3.unitZ)
  assert.equal(Vec3.dot(Vec3.unitX, Vec3.unitZ), 0)
  assert.equal(Vec3.distance(Vec3.zero, Vec3.fromTuple([2, 3, 6])), 7)
  assert.equal(Scalar.wrap(-2, 0, 10), 8)
  assert.equal(Scalar.wrap(10, 0, 10), 0)
  assert.equal(Scalar.wrap(-Number.MIN_VALUE, 0, 1), 0)
  assert.equal(Scalar.angleDelta(0, 1e-18), 1e-18)
  assert.equal(Scalar.smoothstep(0, 10, 5), 0.5)
  close([Scalar.degrees(Scalar.lerpAngle(Scalar.radians(350), Scalar.radians(10), 0.5))], [360])
  assert.throws(() => Scalar.clamp(0, 2, 1), RangeError)
  assert.throws(() => Vec3.make(0, 0, Infinity), RangeError)
  assert.throws(() => Vec2.scale(Vec2.one, NaN), RangeError)
})

test("projections, slides and bounces agree with Three.js for a normal of any length", () => {
  for (let i = 0; i < 256; i++) {
    const v = new Three.Vector3(i / 7, 40 - i, 3), n = new Three.Vector3(1, i / 9 - 5, i / 50)
    close(Vec3.toTuple(Vec3.project(v, n)), v.clone().projectOnVector(n).toArray())
    close(Vec3.toTuple(Vec3.projectOnPlane(v, n)), v.clone().projectOnPlane(n).toArray())
    close(Vec3.toTuple(Vec3.reflect(v, n)), v.clone().reflect(n.clone().normalize()).toArray())
    close([Vec3.angleBetween(v, n)], [v.angleTo(n)])
    const flat = { ...v, z: 0 }, side = { ...n, z: 0 }
    for (const name of ["project", "projectOnPlane", "reflect"] as const) {
      close([...Vec2.toTuple(Vec2[name](v, n)), 0], Vec3.toTuple(Vec3[name](flat, side)))
    }
    close([Vec2.angleBetween(v, n)], [Vec3.angleBetween(flat, side)])
  }
  assert.deepEqual(pipe(Vec2.make(3, -4), Vec2.reflect(Vec2.unitY)), { x: 3, y: 4 })
  // Two lengths that a solver gave, the other side of the surface, and both ends of the finite number range.
  for (const length of [1 + 1.35e-7, 0.0909, -1, Number.MIN_VALUE, Number.MAX_VALUE]) {
    const normal = Vec3.make(0, length, 0)
    assert.deepEqual(Vec3.reflect(Vec3.make(3, -4, 5), normal), { x: 3, y: 4, z: 5 })
    assert.deepEqual(Vec3.projectOnPlane(Vec3.make(3, -4, 5), normal), { x: 3, y: 0, z: 5 })
  }
  assert.deepEqual(Vec2.reflect(Vec2.make(0, -Number.MAX_VALUE), Vec2.unitY), { x: 0, y: Number.MAX_VALUE })
  assert.throws(() => Vec2.reflect(Vec2.one, { x: NaN, y: 0 }), RangeError)
  assert.throws(() => Vec3.angleBetween(Vec3.zero, { x: Infinity, y: 0, z: 0 }), RangeError)
})

test("a zero normal leaves a velocity as it is and is not a floor", () => {
  const v = Vec2.make(3, -4), w = Vec3.make(3, -4, 5)
  assert.deepEqual([Vec2.project(v, Vec2.zero), Vec3.project(w, Vec3.zero)], [Vec2.zero, Vec3.zero])
  assert.deepEqual([Vec2.projectOnPlane(v, Vec2.zero), Vec3.projectOnPlane(w, Vec3.zero)], [v, w])
  assert.deepEqual([Vec2.reflect(v, Vec2.zero), Vec3.reflect(w, Vec3.zero)], [v, w])
  assert.equal(Vec2.angleBetween(Vec2.zero, Vec2.unitY), Math.PI / 2)
  assert.equal(Vec3.angleBetween(Vec3.unitY, Vec3.zero), Math.PI / 2)
})

test("the angle between a normal and up is the slope, whichever way is up", () => {
  for (const up of [Vec2.unitY, Vec2.make(0, -1)]) for (const slope of [0, 30, 90, 135, 180]) for (const side of [-1, 1]) {
    close([Scalar.degrees(Vec2.angleBetween(Vec2.rotate(up, Scalar.radians(side * slope)), up))], [slope])
  }
  assert.equal(Vec3.angleBetween(Vec3.unitY, Vec3.unitY), 0)
  assert.equal(Vec3.angleBetween(Vec3.unitX, Vec3.unitY), Math.PI / 2)
  assert.equal(Vec3.angleBetween(Vec3.make(0, -1, 0), Vec3.unitY), Math.PI)
  // An arc cosine finds 0 here.
  close([Vec3.angleBetween(Vec3.make(1e-9, 1, 0), Vec3.unitY) * 1e9], [1])
})

test("normalization retains direction at both ends of the finite number range", () => {
  for (const n of [Number.MIN_VALUE, Number.MAX_VALUE]) {
    close(Vec2.toTuple(Vec2.normalize(Vec2.make(n, n))), [Math.SQRT1_2, Math.SQRT1_2])
    close(Vec3.toTuple(Vec3.normalize(Vec3.make(n, -n, 0))), [Math.SQRT1_2, -Math.SQRT1_2, 0])
    close(Quat.toTuple(Quat.make(0, n, 0, -n)), [0, Math.SQRT1_2, 0, -Math.SQRT1_2])
    assert.equal(Vec2.length(Vec2.make(n, 0)), n)
  }
})

test("portable trigonometry keeps precision across quadrants and very large angles", () => {
  const angles = [0, 1e-16, Math.PI / 2, -Math.PI, 2 ** 20, -(2 ** 20 + 0.3), 1e120, -Number.MAX_VALUE]
  for (let i = 0; i < 512; i++) angles.push((i - 256) * 13.13123)
  for (const a of angles) {
    const c = Scalar.cos(a), s = Scalar.sin(a)
    assert.ok(Math.abs(c - Math.cos(a)) < 1e-14)
    assert.ok(Math.abs(s - Math.sin(a)) < 1e-14)
    assert.ok(Math.abs(Scalar.atan2(s, c) - Math.atan2(s, c)) < 1e-14)
  }
  assert.throws(() => Scalar.sin(NaN), RangeError)
})

test("quaternions compose in matrix order, interpolate the short arc and reject a missing axis", () => {
  const x = Quat.fromAxisAngle(Vec3.unitX, Math.PI / 2)
  const y = Quat.fromAxisAngle(Vec3.unitY, Math.PI / 2)
  const rotation = Quat.multiply(y, x)
  close(Vec3.toTuple(Quat.rotate(rotation, Vec3.unitY)), [1, 0, 0])
  close(Quat.toTuple(Quat.multiply(rotation, Quat.inverse(rotation))), [0, 0, 0, 1])
  const opposite = Quat.make(-x.x, -x.y, -x.z, -x.w)
  close(Quat.toTuple(Quat.slerp(x, opposite, 0.3)), Quat.toTuple(x))
  close(Quat.toTuple(Quat.slerp(Quat.identity, Quat.fromAxisAngle(Vec3.unitY, Math.PI), 0.5)), Quat.toTuple(y))
  assert.throws(() => Quat.fromAxisAngle(Vec3.zero, 1), RangeError)
  assert.throws(() => Quat.make(0, 0, 0, 0), RangeError)
})

test("column-major transform composition, points, rotations and inverses agree with Three.js", () => {
  for (let i = 0; i < 256; i++) {
    const angles = { pitch: i / 17, yaw: i / 111, roll: -i / 23 }
    const q = Quat.fromEuler(angles)
    const position = Vec3.make(10 - i, i * 0.5, 9)
    const scale = Vec3.make(i % 2 ? 2 : -2, 0.3 + i / 10, 1)
    const matrix = Mat4.compose(position, q, scale)
    const rotation = new Three.Quaternion().setFromEuler(new Three.Euler(angles.pitch, angles.yaw, angles.roll, "YXZ"))
    const other = new Three.Matrix4().compose(
      new Three.Vector3(...Vec3.toTuple(position)), rotation, new Three.Vector3(...Vec3.toTuple(scale))
    )
    close(matrix, other.elements)
    const vector = new Three.Vector3(1, 2, 3)
    close(Vec3.toTuple(Quat.rotate(q, vector)), vector.clone().applyQuaternion(rotation).toArray())
    close(Vec3.toTuple(Mat4.transformPoint(matrix, vector)), vector.clone().applyMatrix4(other).toArray())
    const inverse = Option.getOrThrow(Mat4.inverse(matrix))
    close(inverse, other.clone().invert().elements)
    close(Mat4.multiply(matrix, inverse), Mat4.identity)
    close(Mat4.transpose(matrix), other.transpose().elements)
  }
})

test("point and direction transforms differ by translation, with explicit singular and projective cases", () => {
  const m = Mat3.compose(Vec2.make(10, 4), Math.PI / 2, Vec2.make(0.5, 3))
  close(Vec2.toTuple(Mat3.transformPoint(m, Vec2.one)), [7, 4.5])
  close(Vec2.toTuple(Mat3.transformDirection(m, Vec2.one)), [-3, 0.5])
  close(Mat3.multiply(Option.getOrThrow(Mat3.inverse(m)), m), Mat3.identity)
  assert.ok(Option.isNone(Mat3.inverse(Mat3.scaling(Vec2.unitX))))
  assert.ok(Option.isNone(Mat4.inverse(Mat4.scaling(Vec3.unitX))))
  const projective = Mat3.make(1, 0, 0, 0, 1, 1, 0, 0, 1)
  assert.deepEqual(Mat3.transformPoint(projective, Vec2.one), { x: 0.5, y: 0.5 })
  assert.throws(() => Mat3.transformPoint(projective, Vec2.make(0, -1)), /infinity/)
  assert.throws(() => Bounds2.transform(Bounds2.point(Vec2.zero), projective), /affine/)
})

test("closed bounds account for shear, reflection and degenerate boxes", () => {
  const area = Bounds2.fromCenter(Vec2.zero, Vec2.make(4, 6))
  const corner = Bounds2.point(Vec2.make(-2, -3))
  assert.ok(Bounds2.intersects(area, corner))
  assert.equal(Bounds2.distance(area, Vec2.make(5, 7)), 5)
  assert.ok(Bounds2.contains(area, Vec2.make(2, 3)))
  assert.throws(() => Bounds2.make(Vec2.one, Vec2.zero), RangeError)
  const box = Bounds3.make(Vec3.make(-2, 1, 1), Vec3.make(1, 5, 2))
  const matrix = Mat4.multiply(Mat4.scaling(Vec3.make(-3, 2, 0.5)), Mat4.rotation(Quat.fromEuler({ yaw: 1, pitch: 1, roll: 1 })))
  const transformed = Bounds3.transform(box, matrix)
  const expected = new Three.Box3(
    new Three.Vector3(-2, 1, 1), new Three.Vector3(1, 5, 2)
  ).applyMatrix4(new Three.Matrix4().fromArray(matrix))
  close(Vec3.toTuple(transformed.min), expected.min.toArray())
  close(Vec3.toTuple(transformed.max), expected.max.toArray())
})

test("math schemas round trip JSON and reject malformed values", () => {
  const pose = Schema.Struct({ m: Mat4.schema, q: Quat.schema, box: Bounds2.schema })
  const value = { m: Mat4.identity, q: Quat.identity, box: Bounds2.point(Vec2.zero) }
  const json = JSON.stringify(Schema.encodeSync(pose)(value))
  assert.deepEqual(Schema.decodeUnknownSync(pose)(JSON.parse(json)), value)
  assert.equal(Schema.is(Mat3.schema)([1, 2, 3]), false)
  assert.equal(Schema.is(Quat.schema)({ x: 0, y: 0, z: 0, w: 0 }), false)
  assert.equal(Schema.is(Bounds2.schema)({ min: Vec2.one, max: Vec2.zero }), false)
})

test("a lens and a view match Three.js, with a depth from 0 to 1", () => {
  const eye = Vec3.make(3, -2, 5), target = Vec3.make(-1, 0.5, 0), point = new Three.Vector3(0.4, 0.3, 1.2), aspect = 1.6
  for (const [lens, camera] of [
    [Mat4.perspective(0.9, aspect, 0.5, 40), new Three.PerspectiveCamera(Scalar.degrees(0.9), aspect, 0.5, 40)],
    [Mat4.orthographic(8, aspect, -5, 40), new Three.OrthographicCamera(-4 * aspect, 4 * aspect, 4, -4, -5, 40)]
  ] as const) {
    camera.position.set(eye.x, eye.y, eye.z)
    camera.lookAt(target.x, target.y, target.z)
    camera.updateMatrixWorld()
    const { x, y, z } = Mat4.transformPoint(Mat4.multiply(lens, Mat4.lookAt(eye, target)), Vec3.make(point.x, point.y, point.z))
    const other = point.clone().project(camera)
    close([x, y, z * 2 - 1], other.toArray())
  }
  assert.throws(() => Mat4.lookAt(Vec3.zero, Vec3.unitY), /up/)
  assert.throws(() => Mat4.lookAt(Vec3.one, Vec3.one), RangeError)
  for (const [fov, aspect, near, far] of [[0, 1, 1, 2], [4, 1, 1, 2], [1, 0, 1, 2], [1, 1, 0, 2], [1, 1, 2, 2]] as const) {
    assert.throws(() => Mat4.perspective(fov, aspect, near, far), RangeError)
  }
  assert.throws(() => Mat4.orthographic(0, 1, 1, 2), RangeError)
})
