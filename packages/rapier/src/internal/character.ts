import * as Option from "effect/Option"
import type { Entity } from "arcadekit/ecs"
import { Scalar } from "arcadekit/math"
import type { Physics } from "arcadekit/physics"
import { freeze } from "arcadekit/Utils"
import type { Binding } from "./bodies.js"
import { compare } from "./contacts.js"
import { finite, without } from "./queries.js"

interface Collider<V> {
  readonly handle: number
  readonly shape: unknown
  translation(): V
  rotation(): unknown
  contactShape(shape: never, at: V, rotation: never, within: number): { distance: number; normal1: V } | null
}
interface Controller<V, C extends Collider<V>> {
  setUp(up: V): void
  setOffset(offset: number): void
  setSlideEnabled(enabled: boolean): void
  setMaxSlopeClimbAngle(angle: number): void
  setMinSlopeSlideAngle(angle: number): void
  setApplyImpulsesToDynamicBodies(enabled: boolean): void
  enableSnapToGround(distance: number): void
  enableAutostep(height: number, width: number, dynamic: boolean): void
  disableAutostep(): void
  computeColliderMovement(self: C, desired: V, mask: number, groups?: number, predicate?: (c: C) => boolean): void
  computedMovement(): V
  computedGrounded(): boolean
  numComputedCollisions(): number
  computedCollision(index: number): { collider: C | null; normal1: V; witness1: V } | null
}
function positive(n: number) {
  if (Math.fround(finite(n)) <= 0) throw new RangeError("Expected a positive distance")
  return n
}
function slope(n: number) {
  if (finite(n) < 0 || n > Math.PI / 2) throw new RangeError("Expected a slope between 0 and π/2")
  return n
}

interface Vector { readonly x: number; readonly y: number; readonly z?: number }
const zero: Vector = { x: 0, y: 0, z: 0 }
/** `a + b * k`. */
const plus = (a: Vector, b: Vector, k: number) => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: (a.z ?? 0) + (b.z ?? 0) * k })
const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y + (a.z ?? 0) * (b.z ?? 0)
/** The way of a vector, and its length. Every engine rounds a square root alike, which `Math.hypot` does not promise. */
function split(v: Vector) {
  const length = Math.sqrt(dot(v, v))
  return [length > 0 ? plus(zero, v, 1 / length) : zero, length] as const
}

/**
 * On a flat floor, Rapier 0.21 sometimes takes a last bit of its normal for a slope, thinks that the character slips down
 * it, and drops the way it walks (https://github.com/dimforge/rapier/issues/1019). With `up` leant by this much to that way,
 * a flat floor goes up a little, and nothing slips. It is only for a second try, because a leaning `up` meets the face of a
 * step that the character stands at, and then Rapier does not climb it.
 */
const lean = 1e-5
/** How far a character may rise and still count as one that walks on a flat floor. At each hit, Rapier adds 1e-4. */
const flat = 2.5e-4

export function character<V extends Vector, C extends Collider<V>, W, B extends Binding<{ kind: string; shape: { kind: string }; groups?: number }>>(
  read: () => { world: W; colliders: ReadonlyMap<number, B> },
  vector: (v: V) => V, unit: (v: V, distance: number) => V, excludeSensors: number,
  use: (world: W, handle: number, offset: number, run: (controller: Controller<V, C>, collider: C) => Physics.CharacterMotion<V>) => Physics.CharacterMotion<V>
) {
  let byIndex: Map<number, B> | undefined
  return (entity: Entity.Ref, desired: V, options: Physics.CharacterOptions<V> = {}): Option.Option<Physics.CharacterMotion<V>> => {
    const { world, colliders } = read()
    byIndex ??= new Map(Array.from(colliders.values(), b => [b.entity.index, b]))
    const body = byIndex.get(entity.index)
    if (!body || compare(body.entity, entity)) return Option.none()
    if (body.config.kind !== "kinematic") throw new TypeError("Character motion requires a kinematic body")
    if (body.config.shape.kind === "mesh") {
      throw new TypeError("A mesh is a surface without an inside, so it cannot slide. Give the body a hull, or a compound of hulls")
    }
    const { offset = 0.01, up, slide = true, snap, maxSlope, minSlide, step, groups = body.config.groups, exclude } = options
    if (groups !== undefined && (!Number.isInteger(groups) || groups < 0 || groups > 0xffff_ffff)) {
      throw new RangeError("Invalid character groups")
    }
    return Option.some(use(world, body.collider, positive(offset), (controller, self) => {
      const above: Vector = up ? unit(up, 1) : { x: 0, y: 1, z: 0 }
      const rise = dot(desired, above), [way, far] = split(plus(desired, above, -rise))
      controller.setApplyImpulsesToDynamicBodies(false)
      controller.setUp(vector(above as V))
      controller.setSlideEnabled(slide)
      if (snap !== undefined) controller.enableSnapToGround(positive(snap))
      if (maxSlope !== undefined) controller.setMaxSlopeClimbAngle(slope(maxSlope))
      if (minSlide !== undefined) controller.setMinSlopeSlideAngle(slope(minSlide))
      if (step) controller.enableAutostep(positive(step.height), positive(step.width), step.includeDynamic ?? false)
      const met = new Set<C>(), others = without({ colliders }, exclude)
      const go = (wanted: V): Physics.CharacterMotion<V> => {
        controller.computeColliderMovement(self, wanted, excludeSensors, groups, others)
        const collisions = []
        for (let i = 0; i < controller.numComputedCollisions(); i++) {
          const hit = controller.computedCollision(i)
          if (!hit?.collider) continue
          met.add(hit.collider)
          collisions.push({
            entity: colliders.get(hit.collider.handle)!.entity, normal: vector(hit.normal1), point: vector(hit.witness1)
          })
        }
        return { movement: vector(controller.computedMovement()), grounded: controller.computedGrounded(), collisions }
      }
      let best = go(vector(desired))
      const short = () => dot(best.movement, way) < far * 0.99999
      if (!slide || rise > 0 || !short()) return freeze(best)

      // From here on, it tries again. A cast against a large block may miss its face, and a step up is only for the first
      // try. So measure at the place where a try ends: none may bring it against a wall that it met.
      const little = offset / 10, floor = Scalar.cos(maxSlope ?? Math.PI / 4)
      const clear = (movement: Vector) => Array.from(met).every(other => {
        const hit = other.contactShape(self.shape as never, vector(plus(self.translation(), movement, 1) as V), self.rotation() as never, little)
        return !hit || hit.distance >= little || dot(hit.normal1, above) >= floor
      })
      controller.disableAutostep()
      controller.setUp(vector(split(plus(above, way, lean))[0] as V))
      const again = go(vector(desired))
      if (dot(again.movement, way) > dot(best.movement, way) + far * 0.001 && dot(plus(again.movement, best.movement, -1), above) <= flat &&
        clear(again.movement)) best = again

      // In space a cast sometimes finds a flat floor tilted, or a wall where two floors meet. So when a character is still
      // short and did not fall, look along the floor, with a tenth of the gap and a little further than it goes. When it
      // gets all the way, on the same height and still standing, there was nothing to stop it. One that sank into its gap
      // sees the next floor even so, and may rise a little.
      if (!short() || dot(best.movement, above) < -little) return freeze(best)
      controller.setOffset(little)
      for (const lift of [0, little]) {
        const look = go(vector(plus(plus(zero, way, far + offset), above, lift) as V)), risen = dot(look.movement, above)
        const movement = plus(plus(zero, way, far), above, Math.max(0, risen))
        if (!look.grounded || risen > lift + flat || dot(look.movement, way) < (far + offset) * 0.999 || !clear(movement)) continue
        const collisions = best.collisions.filter(({ normal }) => dot(normal, above) >= floor)
        return freeze({ movement: vector(movement as V), grounded: true, collisions })
      }
      return freeze(best)
    }))
  }
}
