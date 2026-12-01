import * as Assets from "arcadekit/Assets";
import { entityIndex } from "arcadekit/Ecs";
import type { Entity, EntityColumn } from "arcadekit/Ecs";
import { Effect } from "effect";
import type { Object3D, Scene as ThreeScene } from "three";

import { FromAssets } from "./AssetsBuilt.ts";
import { Scene } from "./Scene.ts";
import type { SceneShape } from "./Scene.ts";
import { Holdings, heldIn } from "./SceneHoldings.ts";
import type { Kept } from "./SceneHoldings.ts";
import type { Entries } from "./Three.ts";

/**
 * One `Object3D` per entity, kept while a system claims it each frame. An
 * object no system claimed in a frame is removed from the scene and passed
 * to `free` when `Three.Render` finishes the pool, before it draws.
 *
 * @internal
 */
export class PoolObjects<O extends Object3D> implements Kept {
  /** For each entity index, its object. */
  private readonly objects: (O | undefined)[] = [];
  /** For each entity index, the entity its object was made for. */
  private readonly owner: (Entity | undefined)[] = [];
  /**
   * For each entity index, the number of its object: no two objects the pool
   * made have the same one, and none has 0.
   */
  serials = new Uint32Array(0);
  /** For each entity index, the frame its object was last claimed in. */
  private claimed = new Uint32Array(0);
  /** The entity indexes that have an object, unordered. */
  private readonly live: number[] = [];
  /** The objects of the rows of the last claim, as `rows[i]` for row i. */
  private readonly rows: O[] = [];
  private frame = 1;
  private made = 0;

  constructor(
    private readonly scene: ThreeScene,
    private readonly make: (entity: Entity) => O,
    private readonly free: ((object: O, entity: Entity) => void) | undefined,
    private readonly holdings: Holdings
  ) {}

  /**
   * The objects of rows `start` to `end`, as `objects[i]` for row i, made for
   * the entities that have none. The array is reused by the next claim.
   */
  claim(start: number, end: number, entities: EntityColumn): ReadonlyArray<O> {
    const { frame, objects, owner, rows } = this;
    for (let i = start; i < end; i++) {
      const entity = entities[i]!;
      const index = entityIndex(entity);
      if (index >= this.claimed.length) {
        this.grow(index + 1);
      }
      let object = objects[index];
      if (object === undefined || owner[index] !== entity) {
        object = this.adopt(index, entity);
      }
      this.claimed[index] = frame;
      rows[i] = object;
    }
    return rows;
  }

  private grow(size: number): void {
    let length = Math.max(64, this.claimed.length);
    while (length < size) {
      length *= 2;
    }
    for (const name of ["claimed", "serials"] as const) {
      const bigger = new Uint32Array(length);
      bigger.set(this[name]);
      this[name] = bigger;
    }
  }

  /** How many entity indexes the pool has room for: each below it can be read in `serials`. */
  get size(): number {
    return this.claimed.length;
  }

  /** The object of an entity, if it has one. */
  of(entity: Entity): O | undefined {
    const index = entityIndex(entity);
    return this.owner[index] === entity ? this.objects[index] : undefined;
  }

  /** Makes the object of an entity that has none, or whose slot held another entity's. */
  private adopt(index: number, entity: Entity): O {
    if (this.objects[index] === undefined) {
      this.live.push(index);
    } else {
      this.release(index);
    }
    const object = this.make(entity);
    this.holdings.holdAll(object);
    this.objects[index] = object;
    this.owner[index] = entity;
    this.serials[index] = ++this.made;
    this.scene.add(object);
    return object;
  }

  private release(index: number): void {
    const object = this.objects[index]!;
    this.objects[index] = undefined;
    this.scene.remove(object);
    this.free?.(object, this.owner[index]!);
  }

  /** Lets go of the objects no system claimed in this frame. */
  readonly finish = (): void => {
    const { claimed, frame, live } = this;
    for (let k = live.length - 1; k >= 0; k--) {
      const index = live[k]!;
      if (claimed[index] !== frame) {
        this.release(index);
        live[k] = live.at(-1)!;
        live.pop();
      }
    }
    this.frame = frame + 1;
  };

  dispose(): void {
    for (const index of this.live) {
      this.release(index);
    }
    this.live.length = 0;
    this.holdings.letGo();
  }
}

/**
 * A pool whose objects need no assets: what `Three.pool` makes. Each app has
 * its objects, kept with what the scene holds, by the pool.
 *
 * @internal
 */
export class PoolHandle<O extends Object3D> {
  private readonly use: Effect.Effect<PoolObjects<O>, never, Scene>;
  /** The objects of the app whose scene this is, made the first time they are asked for. */
  readonly objectsIn: (shown: SceneShape) => PoolObjects<O>;

  constructor(
    readonly name: string,
    options: {
      readonly make: (entity: Entity) => O;
      readonly free?: ((object: O, entity: Entity) => void) | undefined;
    }
  ) {
    this.objectsIn = (shown) => {
      const { kept, owned } = heldIn(shown);
      let made = kept.get(this) as PoolObjects<O> | undefined;
      if (made === undefined) {
        made = new PoolObjects(
          shown.scene,
          options.make,
          options.free,
          new Holdings(owned)
        );
        kept.set(this, made);
      }
      return made;
    };
    this.use = Effect.map(Scene, this.objectsIn);
  }

  [Symbol.iterator]() {
    return this.use[Symbol.iterator]();
  }
}

/**
 * A pool whose objects are made from a bundle's assets: what `Three.pool`
 * makes with `from`.
 *
 * @internal
 */
export class BundledPoolHandle<O extends Object3D> {
  private readonly use: Effect.Effect<
    PoolObjects<O> | undefined,
    never,
    Scene | Assets.Store
  >;
  /**
   * The objects of the app whose scene this is, made from what its store
   * holds loaded, or none while it holds none.
   */
  readonly objectsIn: (
    shown: SceneShape,
    store: Assets.StoreShape
  ) => PoolObjects<O> | undefined;

  constructor(
    readonly name: string,
    options: {
      readonly from: Assets.Bundle<Entries>;
      readonly make: (entity: Entity, assets: never) => O;
      readonly free?: ((object: O, entity: Entity) => void) | undefined;
    }
  ) {
    this.objectsIn = (shown, store) => {
      const { kept, owned } = heldIn(shown);
      let sourced = kept.get(this) as FromAssets<PoolObjects<O>> | undefined;
      if (sourced === undefined) {
        sourced = new FromAssets(
          store,
          options.from,
          (assets: never) =>
            new PoolObjects(
              shown.scene,
              (entity) => options.make(entity, assets),
              options.free,
              new Holdings(owned)
            )
        );
        kept.set(this, sourced);
      }
      return sourced.now();
    };
    this.use = Effect.zipWith(Scene, Assets.Store, this.objectsIn);
  }

  [Symbol.iterator]() {
    return this.use[Symbol.iterator]();
  }
}
