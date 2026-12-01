/**
 * One `Object3D` per entity, kept while the game's frame systems claim it
 * each frame, for what `Three.objects` doesn't do: a rig that leans, a ring
 * that fills, an object set from the game's own components.
 *
 *   import * as Pool from "@arcadekit/three/Pool"
 *
 *   const Altars = Pool.pool("game/Altars", {
 *     make: () => new AltarModel(),
 *     free: (altar) => altar.dispose(),
 *   })
 *
 * `@arcadekit/three/Three` gives the same exports. A system that yields a
 * pool requires `Three.plugin`.
 */
import type * as Assets from "arcadekit/Assets";
import type { Entity, EntityColumn } from "arcadekit/Ecs";
import type { Effect } from "effect";
import type { Object3D } from "three";

import { BundledPoolHandle, PoolHandle } from "./PoolObjects.ts";
import type { Scene } from "./Scene.ts";
import type { Entries } from "./Three.ts";

/**
 * A pool as a frame sees it, from `yield*` of the pool in a frame system.
 *
 *   const altars = yield* Altars
 *   const objects = altars.claim(start, end, entities)
 *   for (let i = start; i < end; i++) objects[i].fill(fill[i])
 *
 * @category Models
 */
export interface PoolFrame<O extends Object3D> {
  /**
   * The objects of rows `start` to `end` of a run, as `objects[i]` for row
   * i, each made with `make` for an entity that has none, and kept for this
   * frame. The array is reused by the next `claim`: keep an object, not the
   * array.
   */
  claim(start: number, end: number, entities: EntityColumn): ReadonlyArray<O>;
  /**
   * The object of an entity, if the pool has one: claimed in this frame, or
   * in the frame before and not yet let go.
   */
  of(entity: Entity): O | undefined;
}

/**
 * One object per entity, kept while frame systems claim it, from
 * `Three.pool`. A frame system yields it to get the pool as this frame sees
 * it, made the first time a system of the app yields it.
 *
 * @category Models
 */
export interface Pool<O extends Object3D> {
  /** The pool's name. */
  readonly name: string;
  [Symbol.iterator](): Effect.EffectIterator<
    Effect.Effect<PoolFrame<O>, never, Scene>
  >;
}

/**
 * A pool whose objects are made from a bundle's assets, from `Three.pool`
 * with `from`. A frame system yields it to get the pool as this frame sees
 * it, or `undefined` while the bundle isn't loaded.
 *
 * @category Models
 */
export interface BundledPool<O extends Object3D> {
  /** The pool's name. */
  readonly name: string;
  [Symbol.iterator](): Effect.EffectIterator<
    Effect.Effect<PoolFrame<O> | undefined, never, Scene | Assets.Store>
  >;
}

/**
 * Makes a pool: one `Object3D` per entity, made when a frame system first
 * claims it for the entity, and kept while one claims it each frame.
 *
 *   const Altars = Three.pool("game/Altars", {
 *     make: () => new AltarModel(),
 *     free: (altar) => altar.dispose(),
 *   })
 *   const Filling = Query.all(Transform3d.Position, Altar)
 *
 *   const DrawAltars = System.frame("game/DrawAltars", function* () {
 *     const altars = yield* Altars
 *     ;(yield* Query.View(Filling)).eachChunk((start, end, position, altar, entities) => {
 *       const objects = altars.claim(start, end, entities)
 *       for (let i = start; i < end; i++) {
 *         objects[i].position.set(position.x[i], position.y[i], position.z[i])
 *         objects[i].fill(altar.fill[i])
 *       }
 *     })
 *   })
 *
 * **When to use**
 *
 * Use to set what `Three.objects` doesn't from the game's own components,
 * in a frame system of the game's that reads the whole frame. For objects
 * placed at their entities' transforms and nothing more, use
 * `Three.objects`.
 *
 * **Details**
 *
 * - Each app has its own pool, made the first frame one of its systems
 *   yields it. `claim` makes an entity's object with `make`, and adds it to
 *   the scene, the first frame it is claimed. An entity that reuses a
 *   despawned entity's slot gets an object of its own.
 * - `Three.Render` lets go of each object that no system claimed in the
 *   frame, before it draws: the object is removed from the scene and passed
 *   to `free`. A pool nothing claims from in a frame keeps no object, such
 *   as one whose systems `System.runIf` turns off.
 * - When the app is closed, or the bundle is released, every object is
 *   removed and passed to `free`. The geometries and materials the objects
 *   were made with are disposed of, once no other system draws with them.
 * - With `from`, objects are made from a bundle's assets, and the pool is
 *   `undefined` while they aren't loaded. When the bundle loads again, each
 *   object is made again.
 * - It requires `Three.plugin`, and with `from`, `Assets.plugin`, as the
 *   system's type shows.
 *
 * **Gotchas**
 *
 * - A system that reads `of` is listed after the one that claims, or it
 *   finds no object for an entity claimed for the first time this frame.
 *
 * @category Constructors
 */
export function pool<B extends Entries, O extends Object3D>(
  name: string,
  options: {
    /** The bundle the objects are made from. They exist while it is loaded. */
    readonly from: Assets.Bundle<B>;
    /** Makes an entity's object from the bundle's assets, the first frame it is claimed while they are loaded. */
    readonly make: (entity: Entity, assets: Assets.Loaded<B>) => O;
    /**
     * Called with an object after it is removed from the scene: when no
     * system claimed it in a frame, its bundle is released, or the app is
     * closed.
     */
    readonly free?: (object: O, entity: Entity) => void;
  }
): BundledPool<O>;
export function pool<O extends Object3D>(
  name: string,
  options: {
    /** Makes an entity's object, the first frame it is claimed. */
    readonly make: (entity: Entity) => O;
    /**
     * Called with an object after it is removed from the scene: when no
     * system claimed it in a frame, or the app is closed. Use it to dispose
     * of what `make` made for this object alone.
     */
    readonly free?: (object: O, entity: Entity) => void;
  }
): Pool<O>;
export function pool(
  name: string,
  options:
    | {
        readonly make: (entity: Entity) => Object3D;
        readonly free?: (object: Object3D, entity: Entity) => void;
      }
    | {
        readonly from: Assets.Bundle<Entries>;
        readonly make: (entity: Entity, assets: never) => Object3D;
        readonly free?: (object: Object3D, entity: Entity) => void;
      }
): Pool<Object3D> | BundledPool<Object3D> {
  return "from" in options
    ? new BundledPoolHandle(name, options)
    : new PoolHandle(name, options);
}
