import { Effect, Option } from "effect"
import { Node } from "arcadekit"
import { Noise, Quat, Scalar, Vec2, Vec3 } from "arcadekit/math"

const sway: Scalar.Spring = { frequency: 2, damping: 0.5 }, run: Scalar.Handling = { speed: 6, accelerate: 0.2, brake: 0.1 }
const hills: Noise.Pattern = { size: 200, octaves: 5 }

export const kept = Effect.gen(function*() {
  const lean = yield* Node.state<Scalar.Motion>({ value: 0, velocity: 0 }), place = yield* Node.state<Vec2.Motion>({ value: Vec2.zero, velocity: Vec2.zero })
  const aim = yield* Node.state<Quat.Motion>({ value: Quat.identity, velocity: Vec3.zero })
  yield* lean.update(lean => Scalar.spring(lean, 1, sway, 0.1))
  yield* place.update(place => Vec2.smoothDamp(place, { x: 1, y: 2 }, 0.2, 0.1, Vec2.zero))
  yield* aim.update(aim => Quat.spring(aim, Quat.identity, sway, 0.1))
  const velocity = yield* Node.state(Vec2.zero)
  yield* velocity.update(velocity => Vec2.accelerate(velocity, Vec2.unitX, { ...run, turn: 0.08 }, 0.1, 0.5))
  yield* velocity.update(Vec2.clampLength(3))
  const facing = yield* Node.state(Quat.identity), angles = yield* Node.state(Quat.toEuler(Quat.identity))
  yield* facing.update(facing => Quat.rotateTowards(facing, Option.getOrElse(Quat.lookRotation(Vec3.unitX), () => facing), 0.1))
  yield* facing.set(Quat.fromEuler({ ...yield* angles.get, roll: 0 }))
  yield* facing.set(Quat.fromEuler({ yaw: Quat.toEuler(yield* facing.get).yaw }))
})
export const refused = (y: number | undefined) => {
  // @ts-expect-error a number is not a state, so nobody mixes up a velocity and a target
  Scalar.smoothDamp(0, 10, 0.2, 0.1)
  // @ts-expect-error the velocity of a rotation is a `Vec3`, and a `Quat` is not one
  Quat.spring({ value: Quat.identity, velocity: Quat.identity }, Quat.identity, sway, 0.1)
  // @ts-expect-error a direction of 0 has no rotation, so say what counts then
  Quat.rotateTowards(Quat.identity, Quat.lookRotation(Vec3.unitX), 0.1)
  // @ts-expect-error `{ yaw, pitch, roll }`
  Quat.fromEuler({ x: 0, y: 1, z: 0 })
  // @ts-expect-error a vector is not three angles
  Quat.fromEuler(Vec3.unitY)
  // @ts-expect-error it looks along a direction, and a rotation is not one
  Quat.lookRotation(Quat.identity)
  // @ts-expect-error a turn from one direction to another, not from a rotation
  Quat.fromTo(Quat.identity, Vec3.unitX)
  // @ts-expect-error `lookRotation` turns to a direction, and this turns to a rotation
  Quat.rotateTowards(Quat.identity, Vec3.unitX, 0.1)
  // @ts-expect-error a spring needs both numbers
  Scalar.spring({ value: 0, velocity: 0 }, 10, { frequency: 3 }, 0.1)
  // @ts-expect-error the times need a full speed that they are for
  Scalar.accelerate(0, 1, { accelerate: 0.2, brake: 0.1 }, 0.1)
  // @ts-expect-error a vector is steered with a vector
  Vec2.accelerate(Vec2.zero, 1, run, 0.1)
  // @ts-expect-error a noise without a size has no scale
  Noise.simplex(1, { octaves: 5 }, 0)
  // @ts-expect-error the seed is missing
  Noise.simplex(hills, 0, 0)
  // @ts-expect-error the pattern is missing, so a coordinate cannot slip into the seed
  Noise.simplex(1, 0, 0)
  // @ts-expect-error a noise is asked at a place
  Noise.simplex(1, hills)
  // @ts-expect-error a coordinate that may be missing
  Noise.simplex(1, hills, 0, y)
}
