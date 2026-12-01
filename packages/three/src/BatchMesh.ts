import * as Assets from "arcadekit/Assets";
import { Effect } from "effect";
import {
  BufferGeometry,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
} from "three";
import type { Scene as ThreeScene } from "three";

import { FromAssets } from "./AssetsBuilt.ts";
import type { Attributes } from "./Batch.ts";
import type { Look } from "./Batch.ts";
import { Scene } from "./Scene.ts";
import type { SceneShape } from "./Scene.ts";
import { Holdings, heldIn } from "./SceneHoldings.ts";
import type { Kept } from "./SceneHoldings.ts";
import type { Entries } from "./Three.ts";

/**
 * How a batch's mesh is made.
 *
 * @internal
 */
export interface BatchMeshOptions {
  /** Instances the buffers have room for at first. Defaults to 256. */
  readonly capacity?: number | undefined;
  /** Whether each instance has a colour, which multiplies the material's. */
  readonly color?: boolean | undefined;
  /** Per-instance attributes, by name, with how many numbers each has. */
  readonly attributes?: Attributes | undefined;
  /** Called with the mesh once it is made. */
  readonly prepare?: ((mesh: InstancedMesh) => void) | undefined;
}

/** A per-instance attribute of a batch's own. */
interface Own {
  readonly name: string;
  readonly size: number;
  /** The part of it sent to the renderer, the same object every frame. */
  readonly range: { start: number; count: number };
  /** Replaced, with its numbers, when the room doubles. */
  attribute: InstancedBufferAttribute;
}

/**
 * One instanced mesh, refilled each frame by the systems that add to it.
 * The first add after the scene was drawn starts the frame's instances over,
 * and `Three.Render` finishes the batch before it draws: a batch that nothing
 * added to in a frame draws nothing.
 *
 * A batch with per-instance attributes draws with a geometry of its own,
 * which holds the look's index and attributes, and adds its own. Two
 * geometries that hold one attribute share its buffer on the GPU, so the
 * look's cost nothing more. Disposing of a geometry deletes the buffers of
 * all its attributes, so the batch takes the look's out of its own before
 * it disposes of it, when the room doubles or the batch is let go.
 *
 * @internal
 */
export class BatchMesh implements Kept {
  readonly mesh: InstancedMesh;
  /** The instances' matrices, sixteen numbers each. Replaced when the room doubles. */
  matrices: Float32Array;
  /** The instances' colours, three numbers each, or none for a batch without them. */
  colors: Float32Array;
  /** The per-instance attributes' numbers, by name. Each is replaced when the room doubles. */
  readonly attributes: Record<string, Float32Array> = {};
  private capacity: number;
  private count = 0;
  /** Whether the batch was finished since its last add. */
  private finished = true;
  /** The part of each buffer uploaded to the renderer, the same objects every frame. */
  private readonly range = { start: 0, count: 0 };
  private readonly colorRange = { start: 0, count: 0 };
  /** Whether each instance has a colour. */
  readonly colored: boolean;
  private readonly owns: Own[] = [];

  constructor(
    private readonly scene: ThreeScene,
    name: string,
    private readonly look: Look,
    options: BatchMeshOptions,
    private readonly holdings: Holdings
  ) {
    const shared = look.geometry.attributes;
    for (const [own, size] of Object.entries(options.attributes ?? {})) {
      if (own in shared) {
        throw new Error(
          `The batch "${name}" has an attribute "${own}" of each instance's own, and its geometry has an attribute of that name. Name it otherwise.`
        );
      }
      this.owns.push({
        name: own,
        size,
        range: { start: 0, count: 0 },
        attribute: new InstancedBufferAttribute(new Float32Array(0), size),
      });
    }
    holdings.hold(look.geometry);
    holdings.hold(look.material);
    this.capacity = Math.max(1, Math.floor(options.capacity ?? 256));
    this.colored = options.color === true;
    this.matrices = new Float32Array(this.capacity * 16);
    this.colors = new Float32Array(this.colored ? this.capacity * 3 : 0);
    this.mesh = new InstancedMesh(this.geometry(), look.material, 0);
    this.mesh.name = name;
    // Its instances are wherever the game puts them, which a bounding sphere
    // worked out once would not follow.
    this.mesh.frustumCulled = false;
    this.attach();
    options.prepare?.(this.mesh);
    scene.add(this.mesh);
  }

  /**
   * The geometry the mesh draws with: the look's, or one of its own that
   * holds the look's parts and the per-instance attributes, as many as the
   * room has.
   */
  private geometry(): BufferGeometry {
    const shared = this.look.geometry;
    if (this.owns.length === 0) {
      return shared;
    }
    const own = new BufferGeometry();
    own.name = shared.name;
    own.setIndex(shared.index);
    for (const [part, attribute] of Object.entries(shared.attributes)) {
      own.setAttribute(part, attribute);
    }
    own.morphAttributes = shared.morphAttributes;
    own.morphTargetsRelative = shared.morphTargetsRelative;
    for (const { count, materialIndex, start } of shared.groups) {
      own.addGroup(start, count, materialIndex);
    }
    own.setDrawRange(shared.drawRange.start, shared.drawRange.count);
    for (const one of this.owns) {
      const numbers = new Float32Array(this.capacity * one.size);
      numbers.set(
        one.attribute.array.subarray(
          0,
          Math.min(numbers.length, one.attribute.array.length)
        )
      );
      one.attribute = new InstancedBufferAttribute(numbers, one.size);
      one.attribute.setUsage(DynamicDrawUsage);
      this.attributes[one.name] = numbers;
      own.setAttribute(one.name, one.attribute);
    }
    return own;
  }

  /**
   * Disposes of the batch's own geometry, and so of its per-instance
   * attributes' buffers, once the look's parts are out of it: their buffers
   * are the look's, which other meshes may draw with.
   */
  private letGoOfGeometry(): void {
    const own = this.mesh.geometry;
    if (own === this.look.geometry) {
      return;
    }
    own.setIndex(null);
    for (const part of Object.keys(this.look.geometry.attributes)) {
      own.deleteAttribute(part);
    }
    own.dispose();
  }

  private attach(): void {
    const matrices = new InstancedBufferAttribute(this.matrices, 16);
    matrices.setUsage(DynamicDrawUsage);
    this.mesh.instanceMatrix = matrices;
    if (this.colored) {
      const colors = new InstancedBufferAttribute(this.colors, 3);
      colors.setUsage(DynamicDrawUsage);
      this.mesh.instanceColor = colors;
    }
  }

  /**
   * Makes room for rows `start` to `end`, and returns the offset: row i is
   * instance `offset + i`. Read the buffers after it, which it may replace.
   */
  add(start: number, end: number): number {
    if (this.finished) {
      this.finished = false;
      this.count = 0;
    }
    const at = this.count;
    const needed = at + end - start;
    if (needed > this.capacity) {
      this.grow(needed, at);
    }
    this.count = needed;
    return at - start;
  }

  /** Doubles the room until `needed` instances fit, keeping the first `kept`. */
  private grow(needed: number, kept: number): void {
    let { capacity } = this;
    while (capacity < needed) {
      capacity *= 2;
    }
    const matrices = new Float32Array(capacity * 16);
    matrices.set(this.matrices.subarray(0, kept * 16));
    this.matrices = matrices;
    if (this.colored) {
      const colors = new Float32Array(capacity * 3);
      colors.set(this.colors.subarray(0, kept * 3));
      this.colors = colors;
    }
    // A buffer cannot grow where it is: the renderer lets go of the ones it
    // made for the old attributes, and makes new ones.
    this.mesh.dispose();
    this.capacity = capacity;
    if (this.owns.length > 0) {
      this.letGoOfGeometry();
      this.mesh.geometry = this.geometry();
    }
    this.attach();
  }

  /**
   * Sets the mesh's instance count, and the ranges to upload to the
   * renderer: what was added since the batch was last finished.
   */
  readonly finish = (): void => {
    const { mesh, owns } = this;
    if (this.finished) {
      this.count = 0;
    }
    this.finished = true;
    const { count } = this;
    mesh.count = count;
    if (count === 0) {
      return;
    }
    // Only what is drawn is sent. The one range is the same object every
    // frame: the renderer empties the list once it has sent it.
    sent(mesh.instanceMatrix, this.range, count * 16);
    if (mesh.instanceColor !== null) {
      sent(mesh.instanceColor, this.colorRange, count * 3);
    }
    for (let k = 0; k < owns.length; k++) {
      const { attribute, range, size } = owns[k]!;
      sent(attribute, range, count * size);
    }
  };

  /** How many instances the buffers have room for. */
  get room(): number {
    return this.capacity;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.dispose();
    this.letGoOfGeometry();
    this.holdings.letGo();
  }
}

/** The options of a batch built from a bundle's assets. */
interface Bundled extends BatchMeshOptions {
  readonly from: Assets.Bundle<Entries>;
  readonly look: (assets: never) => Look;
  readonly free?: ((look: Look) => void) | undefined;
}

/**
 * A batch whose look exists from the start: what `Three.batch` makes. Each
 * app has its mesh, kept with what the scene holds, by the batch.
 *
 * @internal
 */
export class BatchHandle {
  private readonly use: Effect.Effect<BatchMesh, never, Scene>;
  /** The mesh of the app whose scene this is, made the first time it is asked for. */
  readonly meshIn: (shown: SceneShape) => BatchMesh;

  constructor(
    readonly name: string,
    options: Look & BatchMeshOptions
  ) {
    this.meshIn = (shown) => {
      const { kept, owned } = heldIn(shown);
      let made = kept.get(this) as BatchMesh | undefined;
      if (made === undefined) {
        made = new BatchMesh(
          shown.scene,
          name,
          options,
          options,
          new Holdings(owned)
        );
        kept.set(this, made);
      }
      return made;
    };
    this.use = Effect.map(Scene, this.meshIn);
  }

  [Symbol.iterator]() {
    return this.use[Symbol.iterator]();
  }
}

/**
 * A batch whose look is built from a bundle's assets: what `Three.batch`
 * makes with `from`.
 *
 * @internal
 */
export class BundledBatchHandle {
  private readonly use: Effect.Effect<
    BatchMesh | undefined,
    never,
    Scene | Assets.Store
  >;
  /**
   * The mesh of the app whose scene this is, built from what its store holds
   * loaded, or none while it holds none.
   */
  readonly meshIn: (
    shown: SceneShape,
    store: Assets.StoreShape
  ) => BatchMesh | undefined;

  constructor(
    readonly name: string,
    options: Bundled
  ) {
    this.meshIn = (shown, store) => {
      const { kept, owned } = heldIn(shown);
      let sourced = kept.get(this) as FromAssets<Sourced> | undefined;
      if (sourced === undefined) {
        // The room the batch came to need is kept from one loading of the
        // bundle to the next.
        let room = options.capacity ?? 256;
        sourced = new FromAssets(store, options.from, (assets: never) => {
          const look = options.look(assets);
          const batch = new BatchMesh(
            shown.scene,
            name,
            look,
            { ...options, capacity: room },
            new Holdings(owned)
          );
          return {
            batch,
            finish: batch.finish,
            dispose: () => {
              ({ room } = batch);
              batch.dispose();
              options.free?.(look);
            },
          };
        });
        kept.set(this, sourced);
      }
      return sourced.now()?.batch;
    };
    this.use = Effect.zipWith(Scene, Assets.Store, this.meshIn);
  }

  [Symbol.iterator]() {
    return this.use[Symbol.iterator]();
  }
}

/** A batch built from assets, while those assets are loaded. */
interface Sourced extends Kept {
  readonly batch: BatchMesh;
}

/** Marks the first `count` numbers of an attribute to be sent to the renderer. */
const sent = (
  attribute: InstancedBufferAttribute,
  range: { start: number; count: number },
  count: number
): void => {
  range.count = count;
  attribute.updateRanges.length = 0;
  attribute.updateRanges.push(range);
  attribute.needsUpdate = true;
};
