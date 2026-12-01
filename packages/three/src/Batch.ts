/**
 * One instanced mesh that the game's frame systems fill each frame, for what
 * `Three.instances` doesn't draw: instances turned to face the hero, a colour
 * worked out each frame, or sparks that are no entities.
 *
 *   import * as Batch from "@arcadekit/three/Batch"
 *
 *   const Sparks = Batch.batch("game/Sparks", {
 *     geometry: new OctahedronGeometry(0.1),
 *     material: new MeshBasicMaterial({ color: "#ffd27a" }),
 *   })
 *
 * `@arcadekit/three/Three` gives the same exports. A system that yields a
 * batch requires `Three.plugin`.
 */
import type * as Assets from "arcadekit/Assets";
import type { Effect } from "effect";
import type { BufferGeometry, InstancedMesh, Material } from "three";

import { BatchHandle, BundledBatchHandle } from "./BatchMesh.ts";
import type { Scene } from "./Scene.ts";
import type { Entries } from "./Three.ts";

/**
 * How an instance looks: its mesh's geometry and material.
 *
 * @category Models
 */
export interface Look {
  readonly geometry: BufferGeometry;
  readonly material: Material | Material[];
}

/**
 * The per-instance attributes of a batch, by name, and how many numbers each
 * instance has of each, from 1 to 4. A shader of the batch's material reads
 * each as an `attribute` of that name.
 *
 *   const Enemies = Three.batch("game/Enemies", { geometry, material, attributes: { flash: 1 } })
 *
 * @category Models
 */
export type Attributes = { readonly [name: string]: 1 | 2 | 3 | 4 };

/**
 * The options of `Three.batch`, beside its look.
 *
 * @category Options
 */
export interface BatchOptions<A extends Attributes = {}> {
  /**
   * How many instances the buffers have room for at first. Defaults to 256.
   * The room doubles when an `add` runs out of it, which is the only time a
   * batch allocates.
   */
  readonly capacity?: number;
  /**
   * Whether each instance has a colour, three numbers in `colors`, which
   * multiplies the material's own. The numbers are the renderer's, in linear
   * colour: a Three.js `Color` has them.
   */
  readonly color?: boolean;
  /**
   * Per-instance attributes, each as many numbers per instance as it says,
   * in `attributes`. The batch draws with a geometry of its own that shares
   * the look's: its index and its attributes cost nothing more, and the
   * look's geometry stays as it was. No attribute may be named as one of the
   * look's geometry.
   */
  readonly attributes?: A;
  /**
   * Called with the mesh each time one is made, to make it cast shadows or
   * to put it on a layer, for example. The mesh isn't frustum culled, since
   * its instances can be anywhere.
   */
  readonly prepare?: (mesh: InstancedMesh) => void;
}

/**
 * A batch as a frame sees it, from `yield*` of the batch in a frame system.
 *
 *   const out = yield* Sparks
 *   const offset = out.add(0, count)
 *   for (let k = 0; k < count; k++) {
 *     matrix.makeTranslation(x[k], y[k], z[k]).toArray(out.matrices, (offset + k) * 16)
 *   }
 *
 * @category Models
 */
export interface BatchFrame<A extends Attributes = {}> {
  /**
   * Makes room for rows `start` to `end` of a run, and returns the offset:
   * row i is instance `offset + i`. The first `add` of a frame starts the
   * batch over, and each one after adds to the instances before it, so
   * several systems can fill one batch. Rows of the game's own arrays are
   * `add(0, count)`.
   */
  add(start: number, end: number): number;
  /**
   * Each instance's matrix, sixteen numbers, as `Matrix4.toArray` writes
   * them. Read it after `add`, which may replace it with a larger one.
   */
  readonly matrices: Float32Array;
  /** Each instance's colour, three numbers, with `color`. Read it after `add`. */
  readonly colors: Float32Array;
  /** Each per-instance attribute's numbers, by its name. Read them after `add`. */
  readonly attributes: { readonly [K in keyof A]: Float32Array };
  /** The batch's mesh, named after the batch. */
  readonly mesh: InstancedMesh;
}

/**
 * One instanced mesh that frame systems fill each frame, from `Three.batch`.
 * A frame system yields it to get the batch as this frame sees it, made the
 * first time a system of the app yields it.
 *
 * @category Models
 */
export interface Batch<A extends Attributes = {}> {
  /** The batch's name, which its mesh has. */
  readonly name: string;
  [Symbol.iterator](): Effect.EffectIterator<
    Effect.Effect<BatchFrame<A>, never, Scene>
  >;
}

/**
 * A batch whose look is built from a bundle's assets, from `Three.batch`
 * with `from`. A frame system yields it to get the batch as this frame sees
 * it, or `undefined` while the bundle isn't loaded.
 *
 * @category Models
 */
export interface BundledBatch<A extends Attributes = {}> {
  /** The batch's name, which its mesh has. */
  readonly name: string;
  [Symbol.iterator](): Effect.EffectIterator<
    Effect.Effect<BatchFrame<A> | undefined, never, Scene | Assets.Store>
  >;
}

/**
 * Makes a batch: one instanced mesh, with a look, that the game's frame
 * systems fill each frame. A system yields the batch, makes room for a run
 * of rows with `add`, and writes each instance's matrix, and its colour and
 * attributes, at `offset + i`.
 *
 *   const Sparks = Three.batch("game/Sparks", {
 *     geometry: new OctahedronGeometry(0.1),
 *     material: sparkMaterial,
 *     attributes: { fade: 1 },
 *   })
 *
 *   const DrawSparks = System.frame("game/DrawSparks", function* () {
 *     const out = yield* Sparks
 *     const { age, count, matrix, x, y, z } = yield* System.Kept(Flying)
 *     const offset = out.add(0, count)
 *     for (let k = 0; k < count; k++) {
 *       matrix.makeTranslation(x[k], y[k], z[k]).toArray(out.matrices, (offset + k) * 16)
 *       out.attributes.fade[offset + k] = 1 - age[k] / LIFE
 *     }
 *   })
 *
 * **When to use**
 *
 * Use to draw what `Three.instances` doesn't: instances placed by game code
 * that reads the whole frame, such as turned to face the hero, colours worked
 * out each frame, attributes a shader reads, several kinds in one draw call,
 * or things kept in the game's own arrays and not in the world. For a kind
 * drawn where its transform puts it, use `Three.instances`.
 *
 * **Details**
 *
 * - Each app has its own batch, made the first frame one of its systems
 *   yields it, named after it, and added to the scene. When the app is
 *   closed, the mesh is removed and disposed of, with the geometry and the
 *   material once no other system draws with them.
 * - The first `add` of a frame starts the batch over. `Three.Render` draws
 *   what was added in the frame: a batch nothing adds to in a frame draws
 *   nothing, such as one whose systems `System.runIf` turns off.
 * - `add` allocates nothing until the room runs out, and then doubles it.
 *   Read `matrices`, `colors` and `attributes` after it.
 * - With `from`, the look is built from a bundle's assets each time they
 *   load, and the batch is `undefined` while they aren't loaded. When the
 *   bundle is released, the mesh is disposed of, then `free` receives what
 *   `look` returned. A batch built from a reloaded bundle starts with the
 *   room the one before had grown to.
 * - It requires `Three.plugin`, and with `from`, `Assets.plugin`, as the
 *   system's type shows.
 *
 * **Gotchas**
 *
 * - A row's instance is `offset + i`, not `i`: the batch holds the rows of
 *   every run added before.
 * - Instances are drawn in no particular order.
 *
 * @category Constructors
 */
export function batch<const A extends Attributes = {}>(
  name: string,
  options: Look & BatchOptions<A>
): Batch<A>;
export function batch<
  B extends Entries,
  L extends Look = Look,
  const A extends Attributes = {},
>(
  name: string,
  options: BatchOptions<A> & {
    /** The bundle the look is built from. The batch is drawn while it is loaded. */
    readonly from: Assets.Bundle<B>;
    /**
     * Builds the look from the bundle's assets, once each time they are
     * loaded. Anything it returns besides a geometry and a material is kept
     * for `free`.
     */
    readonly look: (assets: Assets.Loaded<B>) => L;
    /**
     * Called with what `look` returned, after the mesh is removed from the
     * scene, when the assets are released or the app is closed.
     */
    readonly free?: (look: L) => void;
  }
): BundledBatch<A>;
export function batch(
  name: string,
  options: BatchOptions &
    (
      | Look
      | {
          readonly from: Assets.Bundle<Entries>;
          readonly look: (assets: never) => Look;
          readonly free?: (look: Look) => void;
        }
    )
): Batch | BundledBatch {
  return "from" in options
    ? new BundledBatchHandle(name, options)
    : new BatchHandle(name, options);
}
