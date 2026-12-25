import type { Binding, Live, Material } from "./bodies.js"
import { type Joints, verify } from "./joints.js"

/** The part of a native world both dimensions share. */
export interface World {
  readonly bodies: { len(): number }
  readonly colliders: {
    len(): number
    get(handle: number): {
      readonly handle: number
      parent(): { readonly handle: number } | null
      isSensor(): boolean
      collisionGroups(): number
    } | null
  }
  readonly impulseJoints: Joints
  timestep: number
  takeSnapshot(): Uint8Array
  free(): void
}

/** Load a native world and check that the saved links describe the bodies in it. */
export function restore<W extends World, B extends Material>(
  { bytes, links }: { readonly bytes: Uint8Array; readonly links: readonly Binding<B>[] }, load: (bytes: Uint8Array) => W
): Live<W, B> {
  const world = load(bytes)
  if (!world) throw new TypeError("Invalid Rapier snapshot")
  try {
    const colliders = new Map<number, Binding<B>>()
    if (world.bodies.len() !== links.length || world.colliders.len() !== links.length) {
      throw new TypeError("Unexpected Rapier body count")
    }
    let index = -1
    for (const binding of links) {
      const { entity, collider, body, config } = binding
      const c = world.colliders.get(collider)
      // Rapier's JS arena can find a slot by index even when the generation differs.
      if (entity.index <= index || colliders.has(collider) || !c || c.handle !== collider ||
          c.parent()?.handle !== body || c.isSensor() !== !!config.sensor ||
          c.collisionGroups() !== (config.groups ?? 0xffff_ffff)) {
        throw new TypeError("Invalid Rapier entity mapping")
      }
      index = entity.index
      colliders.set(collider, binding)
    }
    verify(world.impulseJoints, links)
    return { world, colliders }
  } catch (error) {
    world.free()
    throw error
  }
}
