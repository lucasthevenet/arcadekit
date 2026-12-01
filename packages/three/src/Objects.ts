/**
 * Places the objects of a pool at their entities' transforms, for the few
 * entities that are more than a copy of one mesh.
 *
 *   import * as Objects from "@arcadekit/three/Objects"
 *   import * as Pool from "@arcadekit/three/Pool"
 *
 *   const Ships = Pool.pool("game/Ships", { make: () => new Mesh(hull, paint) })
 *   const PlaceShips = Objects.objects(Ships, { of: Ship, transform: Transform3d })
 *
 * `@arcadekit/three/Three` gives the same exports. The system it makes
 * requires `Three.plugin`.
 */
import type * as System from "arcadekit/System";
import type { Object3D } from "three";

import * as internal from "./ObjectsSystem.ts";
import type { BundledPool, Pool } from "./Pool.ts";
import type { HandleNeeds, KindOptions, Needs, TransformOf } from "./Three.ts";

/**
 * Makes a frame-stage system that claims a pool's object for each entity of a
 * kind, and places it at the entity's transform.
 *
 *   const Ships = Three.pool("game/Ships", { make: () => new Mesh(hull, paint) })
 *   const PlaceShips = Three.objects(Ships, { of: Ship, transform: Transform3d })
 *
 * **When to use**
 *
 * Use for the few entities that are more than a copy of one mesh, such as a
 * model with parts, a light, or something that carries the camera. For crowds,
 * use `Three.instances`. A frame system of the game's own, listed after this
 * one, sets anything else about an object, found with the pool's `of`.
 *
 * **Details**
 *
 * - The pool makes an entity's object on the first frame the entity has what
 *   `of` specifies, none of `without`, and the `Position` of the kind's
 *   `transform`, and adds it to the scene. On the frame the entity stops
 *   matching, or is despawned, no system claims the object, and the pool
 *   removes it and passes it to its `free`. So it does with every object in a
 *   frame the system doesn't run, such as one that `System.runIf` turns off.
 * - Each frame, every object receives its entity's `Position`, and its
 *   `Rotation` and `Scale` when the entity has them, all from the kind's
 *   `transform`. A rotation of any length is applied as a unit quaternion. An
 *   entity that loses its `Rotation` or `Scale` is drawn as if it never had
 *   it. Your game sets anything else about an object, in the pool's `make` or
 *   in a frame system of its own. An object holds 64-bit floats, so it is
 *   placed at every bit of a 64-bit transform's position.
 * - For a kind of a flat transform, `Transform2d` or one of
 *   `Transform2d.define`, the system sets the object's x and y, its
 *   rotation about the z axis, and its scale along x and y. Its z position,
 *   tilt and depth scale stay as `make` set them. Set the z position in `make`
 *   to layer one kind in front of another.
 * - Nothing is kept in the world. A game loaded from a save, or an app that
 *   starts with entities, has its objects made on the first frame.
 * - With `smooth: true`, an object is interpolated between its entity's last
 *   two transforms, as `Three.instances` draws an instance, in 32-bit floats.
 * - The system is named after the pool, unless `name` gives it another. Its
 *   name must be unique among the app's systems.
 * - A pool built `from` a bundle has objects while the bundle is loaded, and
 *   the system then also requires `Assets.Store`, as its type shows.
 * - It requires `Three.plugin`.
 *
 * @category Systems
 */
export function objects<
  const K extends KindOptions["of"],
  H extends Pool<Object3D> | BundledPool<Object3D>,
>(
  pool: H,
  options: KindOptions & {
    readonly of: K;
    readonly transform: TransformOf<K>;
  }
): System.System<never, Needs | HandleNeeds<H>, string, "frame"> {
  return internal.objects(pool, options) as System.System<
    never,
    Needs | HandleNeeds<H>,
    string,
    "frame"
  >;
}
