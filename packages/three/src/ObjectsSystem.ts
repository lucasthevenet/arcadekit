import * as Assets from "arcadekit/Assets";
import { entityIndex } from "arcadekit/Ecs";
import type { Entity, EntityColumn } from "arcadekit/Ecs";
import * as Query from "arcadekit/Query";
import * as System from "arcadekit/System";
import type { Object3D } from "three";

import { FromAssets } from "./AssetsBuilt.ts";
import type { ObjectsOptions, ObjectsShared } from "./Objects.ts";
import { PoolObjects } from "./PoolObjects.ts";
import { Scene } from "./Scene.ts";
import { Holdings, heldIn } from "./SceneHoldings.ts";
import type { Kept } from "./SceneHoldings.ts";
import type { Entries, Needs } from "./Three.ts";
import { isFlat, placedBy, required } from "./ThreeKind.ts";
import type { Placeable, Placing } from "./ThreeKind.ts";
import { smoothOf, storesOf } from "./ThreeSmooth.ts";
import type { Smooth, Stores } from "./ThreeSmooth.ts";
import type { Angle, Columns, Xy, Xyz, Xyzw } from "./Util/Columns.ts";

/** The options of `Three.objectsFrom`, as its system reads them. */
interface Bundled<
  B extends Entries,
  O extends Object3D,
> extends ObjectsShared<O> {
  readonly from: Assets.Bundle<B>;
  readonly make: (entity: Entity, assets: Assets.Loaded<B>) => O;
}

/** The loops that place a kind's objects, claimed from its pool, at their entities' transforms. */
class Objects<O extends Object3D> implements Kept {
  /** What interpolates the objects between two ticks, when the system was asked to. */
  private readonly smooth: Smooth | undefined;
  /** Whether the kind is placed by a flat game's transform. */
  private readonly flat: boolean;
  /**
   * For each entity index, the number its object had in the pool when this
   * kind last turned it, or sized it: 0 when it isn't turned, or sized.
   */
  private turnedBy = new Uint32Array(0);
  private sizedBy = new Uint32Array(0);
  /** Whether any object was ever turned, or sized: until then none is put back. */
  private turnedAny = false;
  private sizedAny = false;
  /** The three loops of the kind's transform, for a position, a rotation and a scale. */
  private readonly placedLoop: Columns;
  private readonly turnedLoop: Columns;
  private readonly sizedLoop: Columns;

  constructor(
    readonly pool: PoolObjects<O>,
    options: ObjectsShared<O> & Placing
  ) {
    this.smooth = smoothOf(options);
    this.flat = isFlat(options);
    this.placedLoop = this.flat ? this.placedFlat : this.placed;
    this.turnedLoop = this.flat ? this.turnedFlat : this.turned;
    this.sizedLoop = this.flat ? this.sizedFlat : this.sized;
  }

  /**
   * Places the objects of a run of rows, making the ones that are missing,
   * then turns and sizes them when their table has a rotation and a scale.
   * An object that was turned, or sized, and whose entity no longer is, is
   * drawn as one that never was.
   */
  readonly draw = (
    start: number,
    end: number,
    position: unknown,
    rotation: unknown,
    scale: unknown,
    entities: EntityColumn
  ): void => {
    const { pool } = this;
    const objects = pool.claim(start, end, entities);
    if (this.turnedBy.length < pool.size) {
      this.grow(pool.size);
    }
    this.placedLoop(objects, start, end, position, entities);
    if (rotation !== undefined) {
      this.turnedLoop(objects, start, end, rotation, entities);
    } else if (this.turnedAny) {
      this.unturn(objects, start, end, entities);
    }
    if (scale !== undefined) {
      this.sizedLoop(objects, start, end, scale, entities);
    } else if (this.sizedAny) {
      this.unsize(objects, start, end, entities);
    }
  };

  private grow(size: number): void {
    for (const name of ["turnedBy", "sizedBy"] as const) {
      const bigger = new Uint32Array(size);
      bigger.set(this[name]);
      this[name] = bigger;
    }
  }

  /** Starts a frame, with the app's store when the kind is drawn smoothly. */
  begin(stores: Stores | undefined): void {
    if (stores !== undefined) {
      this.smooth?.begin(stores);
    }
  }

  readonly placed = (
    objects: ReadonlyArray<O>,
    start: number,
    end: number,
    position: Xyz,
    entities: EntityColumn
  ): void => {
    if (this.smooth !== undefined) {
      position = this.smooth.position(start, end, position, entities);
    }
    const { x, y, z } = position;
    for (let i = start; i < end; i++) {
      objects[i]!.position.set(x[i]!, y[i]!, z[i]!);
    }
  };

  // A flat game's entities, for a kind of Transform2d. Only what its
  // components say is set: where an object is along the third axis, how it
  // is turned about the other two and how deep it is are as `make` left
  // them, or as the game sets them.

  readonly placedFlat = (
    objects: ReadonlyArray<O>,
    start: number,
    end: number,
    position: Xy,
    entities: EntityColumn
  ): void => {
    if (this.smooth !== undefined) {
      position = this.smooth.flatPosition(start, end, position, entities);
    }
    const { x, y } = position;
    for (let i = start; i < end; i++) {
      const at = objects[i]!.position;
      at.x = x[i]!;
      at.y = y[i]!;
    }
  };

  readonly turnedFlat = (
    objects: ReadonlyArray<O>,
    start: number,
    end: number,
    rotation: Angle,
    entities: EntityColumn
  ): void => {
    if (this.smooth !== undefined) {
      rotation = this.smooth.flatRotation(start, end, rotation, entities);
    }
    const { angle } = rotation;
    const { turnedBy } = this;
    const { serials } = this.pool;
    for (let i = start; i < end; i++) {
      const index = entityIndex(entities[i]!);
      objects[i]!.rotation.z = angle[i]!;
      turnedBy[index] = serials[index]!;
    }
    this.turnedAny = true;
  };

  readonly sizedFlat = (
    objects: ReadonlyArray<O>,
    start: number,
    end: number,
    scale: Xy,
    entities: EntityColumn
  ): void => {
    if (this.smooth !== undefined) {
      scale = this.smooth.flatScale(start, end, scale, entities);
    }
    const { x, y } = scale;
    const { sizedBy } = this;
    const { serials } = this.pool;
    for (let i = start; i < end; i++) {
      const index = entityIndex(entities[i]!);
      const size = objects[i]!.scale;
      size.x = x[i]!;
      size.y = y[i]!;
      sizedBy[index] = serials[index]!;
    }
    this.sizedAny = true;
  };

  readonly turned = (
    objects: ReadonlyArray<O>,
    start: number,
    end: number,
    rotation: Xyzw,
    entities: EntityColumn
  ): void => {
    if (this.smooth !== undefined) {
      rotation = this.smooth.rotation(start, end, rotation, entities);
    }
    const { x, y, z, w } = rotation;
    const { turnedBy } = this;
    const { serials } = this.pool;
    for (let i = start; i < end; i++) {
      const index = entityIndex(entities[i]!);
      // An Object3D's quaternion has to be of length 1, which the game's
      // may not be: it is given the turn that one stands for. All zeros
      // is no turn at all.
      const a = x[i]!;
      const b = y[i]!;
      const c = z[i]!;
      const d = w[i]!;
      const n = a * a + b * b + c * c + d * d;
      if (n > 0) {
        const s = 1 / Math.sqrt(n);
        objects[i]!.quaternion.set(a * s, b * s, c * s, d * s);
      } else {
        objects[i]!.quaternion.identity();
      }
      turnedBy[index] = serials[index]!;
    }
    this.turnedAny = true;
  };

  readonly sized = (
    objects: ReadonlyArray<O>,
    start: number,
    end: number,
    scale: Xyz,
    entities: EntityColumn
  ): void => {
    if (this.smooth !== undefined) {
      scale = this.smooth.scale(start, end, scale, entities);
    }
    const { x, y, z } = scale;
    const { sizedBy } = this;
    const { serials } = this.pool;
    for (let i = start; i < end; i++) {
      const index = entityIndex(entities[i]!);
      objects[i]!.scale.set(x[i]!, y[i]!, z[i]!);
      sizedBy[index] = serials[index]!;
    }
    this.sizedAny = true;
  };

  /**
   * Puts back the rotation of the objects of these rows that this kind
   * turned, and whose entities no longer have a rotation. An object made
   * since keeps what `make` gave it.
   */
  private unturn(
    objects: ReadonlyArray<O>,
    start: number,
    end: number,
    entities: EntityColumn
  ): void {
    const { flat, turnedBy } = this;
    const { serials } = this.pool;
    for (let i = start; i < end; i++) {
      const index = entityIndex(entities[i]!);
      const by = turnedBy[index]!;
      if (by === 0) {
        continue;
      }
      turnedBy[index] = 0;
      if (by !== serials[index]) {
        continue;
      }
      if (flat) {
        objects[i]!.rotation.z = 0;
      } else {
        objects[i]!.quaternion.identity();
      }
    }
  }

  /** `unturn`, for a scale. */
  private unsize(
    objects: ReadonlyArray<O>,
    start: number,
    end: number,
    entities: EntityColumn
  ): void {
    const { flat, sizedBy } = this;
    const { serials } = this.pool;
    for (let i = start; i < end; i++) {
      const index = entityIndex(entities[i]!);
      const by = sizedBy[index]!;
      if (by === 0) {
        continue;
      }
      sizedBy[index] = 0;
      if (by !== serials[index]) {
        continue;
      }
      const size = objects[i]!.scale;
      if (flat) {
        size.x = 1;
        size.y = 1;
      } else {
        size.set(1, 1, 1);
      }
    }
  }

  readonly finish = (): void => {
    this.pool.finish();
  };

  dispose(): void {
    this.pool.dispose();
  }
}
/** Reads a kind's query each frame and places its objects. */
const placer = <O extends Object3D>(options: ObjectsShared<O> & Placing) => {
  const smooth = options.smooth === true;
  const flat = isFlat(options);
  const { Position, Rotation, Scale } = options.transform;
  // One query for every entity of the kind, handed a rotation and a scale
  // for the tables that have them.
  const Placed = Query.all(
    Position,
    Query.maybe(Rotation),
    Query.maybe(Scale)
  ).pipe(
    Query.with(...required(options)),
    Query.without(...(options.without ?? []))
  );
  return function* (held: Objects<O>) {
    const placed = yield* Query.View(Placed);
    // Every entity that is one of these is found here, and its object made
    // if it is missing; whatever was not found is let go at the end.
    held.begin(smooth ? yield* storesOf(flat, false) : undefined);
    placed.eachChunk(held.draw);
  };
};

/**
 * The system of `Three.objects`.
 *
 * @internal
 */
export const objects = <O extends Object3D>(
  name: string,
  of: Placeable<ObjectsOptions<O>>
): System.System<never, Needs, string, "frame"> => {
  const options = { ...of, transform: placedBy(of.transform) };
  const place = placer(options);
  return System.frame(name, function* () {
    const kept = yield* Scene;
    let held = heldIn(kept).kept.get(name) as Objects<O> | undefined;
    if (held === undefined) {
      held = new Objects(
        new PoolObjects(
          kept.scene,
          options.make,
          options.free,
          new Holdings(heldIn(kept).owned)
        ),
        options
      );
      heldIn(kept).kept.set(name, held);
    }
    yield* place(held);
  });
};

/**
 * The system of `Three.objectsFrom`.
 *
 * @internal
 */
export const bundledObjects = <B extends Entries, O extends Object3D>(
  name: string,
  of: Placeable<Bundled<B, O>>
): System.System<never, Needs | Assets.Store, string, "frame"> => {
  const options = { ...of, transform: placedBy(of.transform) };
  const place = placer(options);
  return System.frame(name, function* () {
    const kept = yield* Scene;
    let sourced = heldIn(kept).kept.get(name) as
      | FromAssets<Objects<O>>
      | undefined;
    if (sourced === undefined) {
      const { scene } = kept;
      const { owned } = heldIn(kept);
      sourced = new FromAssets(
        yield* Assets.Store,
        options.from,
        (assets: Assets.Loaded<B>) =>
          new Objects(
            new PoolObjects(
              scene,
              (entity) => options.make(entity, assets),
              options.free,
              new Holdings(owned)
            ),
            options
          )
      );
      heldIn(kept).kept.set(name, sourced);
    }
    const held = sourced.now();
    // Its assets are not there: there is nothing to make an object of.
    if (held === undefined) {
      return;
    }
    yield* place(held);
  });
};
