import * as Option from "effect/Option"
import type { Entity } from "arcadekit/ecs"
import type { Physics } from "arcadekit/physics"
import { freeze } from "arcadekit/Utils"
import type { Binding } from "./bodies.js"
import { compare } from "./contacts.js"
import { finite } from "./queries.js"

interface Collider { readonly handle: number }
interface Controller<V, C extends Collider> {
  setUp(up: V): void
  setSlideEnabled(enabled: boolean): void
  setMaxSlopeClimbAngle(angle: number): void
  setMinSlopeSlideAngle(angle: number): void
  setApplyImpulsesToDynamicBodies(enabled: boolean): void
  enableSnapToGround(distance: number): void
  enableAutostep(height: number, width: number, dynamic: boolean): void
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

export function character<V, C extends Collider, W, B extends Binding<{ kind: string; groups?: number }>>(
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
    const { offset = 0.01, up, slide = true, snap, maxSlope, minSlide, step, groups = body.config.groups, exclude } = options
    if (groups !== undefined && (!Number.isInteger(groups) || groups < 0 || groups > 0xffff_ffff)) {
      throw new RangeError("Invalid character groups")
    }
    return Option.some(use(world, body.collider, positive(offset), (controller, self) => {
      controller.setApplyImpulsesToDynamicBodies(false)
      if (up) controller.setUp(unit(up, 1))
      controller.setSlideEnabled(slide)
      if (snap !== undefined) controller.enableSnapToGround(positive(snap))
      if (maxSlope !== undefined) controller.setMaxSlopeClimbAngle(slope(maxSlope))
      if (minSlide !== undefined) controller.setMinSlopeSlideAngle(slope(minSlide))
      if (step) controller.enableAutostep(positive(step.height), positive(step.width), step.includeDynamic ?? false)
      controller.computeColliderMovement(self, vector(desired), excludeSensors, groups,
        exclude && (c => compare(colliders.get(c.handle)!.entity, exclude) !== 0))
      const collisions = []
      for (let i = 0; i < controller.numComputedCollisions(); i++) {
        const hit = controller.computedCollision(i)
        if (hit?.collider) collisions.push({
          entity: colliders.get(hit.collider.handle)!.entity, normal: vector(hit.normal1), point: vector(hit.witness1)
        })
      }
      return freeze({ movement: vector(controller.computedMovement()), grounded: controller.computedGrounded(), collisions })
    }))
  }
}
