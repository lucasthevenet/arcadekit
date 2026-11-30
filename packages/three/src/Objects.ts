/**
 * Keeps one `Object3D` per entity of a kind, for the few entities that are
 * more than a copy of one mesh.
 *
 *   import * as Objects from "@arcadekit/three/Objects"
 *
 *   const Ships = Objects.objects("game/Ships", {
 *     of: Ship,
 *     transform: Transform3d,
 *     make: () => new Mesh(hull, paint),
 *   })
 *
 * `@arcadekit/three/Three` gives the same exports. The system it makes
 * requires `Three.plugin`.
 */
import type * as Assets from "arcadekit/Assets";
import type { ComponentDef, Entity, FieldDef, ValueOf } from "arcadekit/Ecs";
import type * as Query from "arcadekit/Query";
import type * as System from "arcadekit/System";
import type { Object3D } from "three";

import * as internal from "./ObjectsSystem.ts";
import type { Entries, KindOptions, Needs, TransformOf } from "./Three.ts";

/**
 * The options of `Three.objects` and `Three.objectsFrom`.
 *
 * @category Options
 */
export interface ObjectsShared<
  O extends Object3D = Object3D,
  R extends readonly ComponentDef[] = readonly [],
> extends KindOptions {
  /**
   * Called with an entity's object after it is removed from the scene, when
   * the entity stops matching, its bundle is released, or the app
   * is closed. Use it to dispose of what `make` created for this object alone,
   * such as its own material, as soon as the object goes. Every object's
   * geometries and materials are disposed of when the bundle they were made
   * from is released or the app is closed, once no other system draws
   * with them.
   */
  readonly free?: (object: O, entity: Entity) => void;
  /**
   * The components `update` is handed, in this order. Defaults to none. A tag
   * has no fields to hand, so one doesn't compile, and one the compiler knows
   * only as a `ComponentDef` throws: put a tag in `of`.
   */
  readonly reads?: R & { readonly [K in keyof R]: Query.Untagged<R[K]> };
  /**
   * Called each frame with every object, its entity, and the entity's
   * components of `reads`, read-only. It is called after the object is given
   * the entity's transform, and only for an entity that has every component
   * of `reads`. Use it to set what else of an object follows the game, such
   * as how far a part of it is turned.
   */
  readonly update?: (object: O, entity: Entity, ...values: ValuesOf<R>) => void;
}

/**
 * What `update` is handed of the components a kind `reads`: the fields of
 * each, read-only, in the order of `reads`.
 *
 * @category Type-level
 */
export type ValuesOf<R extends readonly ComponentDef[]> = {
  -readonly [K in keyof R]: R[K] extends ComponentDef<
    infer S extends Record<string, FieldDef<unknown, unknown>>
  >
    ? Readonly<ValueOf<S>>
    : never;
};

/**
 * The options of `Three.objects`, whose `make` needs no assets.
 *
 * @category Options
 */
export interface ObjectsOptions<
  O extends Object3D = Object3D,
  R extends readonly ComponentDef[] = readonly [],
> extends ObjectsShared<O, R> {
  /**
   * Creates an entity's object, on the first frame the entity matches. The
   * object is added to the scene, and given the entity's transform.
   */
  readonly make: (entity: Entity) => O;
}

/**
 * Makes a frame-stage system that keeps one `Object3D` per entity of a kind, at
 * the entity's transform.
 *
 *   const Ships = Three.objects("game/Ships", {
 *     of: Ship,
 *     transform: Transform3d,
 *     make: () => new Mesh(hull, paint),
 *   })
 *
 * **When to use**
 *
 * Use for the few entities that are more than a copy of one mesh, such as a
 * model with parts, a light, or something that carries the camera. For crowds,
 * use `Three.instances`. For objects built from a bundle's models, use
 * `Three.objectsFrom`.
 *
 * **Details**
 *
 * - `make` is called on the first frame an entity has what `of` specifies,
 *   none of `without`, and the `Position` of the kind's `transform`. Its object
 *   is added to the scene. On the frame the entity stops matching, or is
 *   despawned, the object is removed and passed to `free`.
 * - Each frame, every object receives its entity's `Position`, and its
 *   `Rotation` and `Scale` when the entity has them, all from the kind's
 *   `transform`. A rotation of any length is applied as a unit quaternion. An
 *   entity that loses its `Rotation` or `Scale` is drawn as if it never had
 *   it. Your game sets anything else about an object in `make`, or each frame
 *   in `update`.
 * - `update` is called each frame for every object whose entity has the
 *   components of `reads`, after the objects are placed, turned and sized,
 *   with those components as the last tick left them:
 *
 *     Three.objects("game/Heroes", {
 *       of: Hero,
 *       transform: Transform3d,
 *       make: () => rig(),
 *       reads: [Lean],
 *       update: (hero, entity, lean) => {
 *         hero.rotation.z = lean.angle
 *       },
 *     })
 *
 *   It is not called for an entity that was despawned or no longer matches. With
 *   `smooth: true`, the object it is handed is already where it is drawn,
 *   between two ticks, and the components are as the last tick left them.
 * - For a kind of `Transform2d`, the system sets the object's x and y, its
 *   rotation about the z axis, and its scale along x and y. Its z position,
 *   tilt and depth scale stay as `make` set them. Set the z position in `make`
 *   to layer one kind in front of another.
 * - An entity that reuses a despawned entity's slot gets its own object.
 * - When the app is closed, or the bundle is released, every object is
 *   removed and passed to `free`. The geometries and materials the objects
 *   were made with are disposed of, once no other system draws with them.
 * - Nothing is kept in the world. A game loaded from a save, or an app that
 *   starts with entities, has its objects created on the first frame.
 * - With `smooth: true`, an object is interpolated between its entity's last
 *   two transforms, as `Three.instances` draws an instance.
 * - It requires `Three.plugin`, and its name must be unique among the app's
 *   systems.
 *
 * @category Systems
 */
export function objects<
  const K extends KindOptions["of"],
  O extends Object3D = Object3D,
  const R extends readonly ComponentDef[] = readonly [],
>(
  name: string,
  options: ObjectsOptions<O, R> & {
    readonly of: K;
    readonly transform: TransformOf<K>;
  }
): System.System<never, Needs, string, "frame"> {
  return internal.objects(name, options);
}

/**
 * The options of `Three.objectsFrom`, whose objects are built from assets that
 * are loaded later and released again, such as a level's models.
 *
 * @category Options
 */
export interface ObjectsFromOptions<
  B extends Entries,
  O extends Object3D = Object3D,
  R extends readonly ComponentDef[] = readonly [],
> extends ObjectsShared<O, R> {
  /** The bundle the objects are built from. Objects exist while it is loaded. */
  readonly from: Assets.Bundle<B>;
  /**
   * Creates an entity's object from the bundle's assets. It is called on the
   * first frame that the entity matches and the assets are loaded, and again
   * each time the assets load again.
   */
  readonly make: (entity: Entity, assets: Assets.Loaded<B>) => O;
}

/**
 * Makes a frame-stage system that keeps one `Object3D` per entity of a kind,
 * built from assets, such as a level's models. It names the bundle they come
 * `from`, and `make` receives its assets:
 *
 *   const Trees = Three.objectsFrom("game/Trees", {
 *     of: Tree,
 *     transform: Transform3d,
 *     from: Forest,
 *     make: (entity, { oak }) => oak.scene.clone(),
 *   })
 *
 * **When to use**
 *
 * Use for objects made of a bundle's models or textures, which exist only
 * while the bundle is loaded. For objects that need no assets, use
 * `Three.objects`.
 *
 * **Details**
 *
 * It keeps its objects as `Three.objects` does, which says how, while the
 * assets are loaded:
 *
 * - Objects exist only while the app has the bundle loaded. Each is created in
 *   the frame the bundle loads. When the bundle is released, every object is
 *   removed and passed to `free` before the scene is next rendered. When the
 *   bundle loads again, each object is created again.
 * - It also requires `Assets.plugin`, as the system's type shows.
 *
 * @category Systems
 */
export function objectsFrom<
  B extends Entries,
  const K extends KindOptions["of"],
  O extends Object3D = Object3D,
  const R extends readonly ComponentDef[] = readonly [],
>(
  name: string,
  options: ObjectsFromOptions<B, O, R> & {
    readonly of: K;
    readonly transform: TransformOf<K>;
  }
): System.System<never, Needs | Assets.Store, string, "frame"> {
  return internal.bundledObjects(name, options);
}
