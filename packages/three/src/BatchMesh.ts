import {
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
} from "three";
import type { Scene as ThreeScene } from "three";

import type { Look } from "./Instances.ts";
import type { Holdings, Kept } from "./SceneHoldings.ts";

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
  /** Called with the mesh once it is made. */
  readonly prepare?: ((mesh: InstancedMesh) => void) | undefined;
}

/**
 * One instanced mesh, refilled each frame by the systems that add to it.
 * The first add after the scene was drawn starts the frame's instances over,
 * and `Three.Render` finishes the batch before it draws: a batch that nothing
 * added to in a frame draws nothing.
 *
 * @internal
 */
export class BatchMesh implements Kept {
  readonly mesh: InstancedMesh;
  /** The instances' matrices, sixteen numbers each. Replaced when the room doubles. */
  matrices: Float32Array;
  /** The instances' colours, three numbers each, or none for a batch without them. */
  colors: Float32Array;
  private capacity: number;
  private count = 0;
  /** Whether the batch was finished since its last add. */
  private finished = true;
  /** The part of each buffer uploaded to the renderer, the same objects every frame. */
  private readonly range = { start: 0, count: 0 };
  private readonly colorRange = { start: 0, count: 0 };
  private readonly colored: boolean;

  constructor(
    private readonly scene: ThreeScene,
    name: string,
    look: Look,
    options: BatchMeshOptions,
    private readonly holdings: Holdings
  ) {
    holdings.hold(look.geometry);
    holdings.hold(look.material);
    this.capacity = Math.max(1, Math.floor(options.capacity ?? 256));
    this.colored = options.color === true;
    this.matrices = new Float32Array(this.capacity * 16);
    this.colors = new Float32Array(this.colored ? this.capacity * 3 : 0);
    this.mesh = new InstancedMesh(look.geometry, look.material, 0);
    this.mesh.name = name;
    // Its instances are wherever the game puts them, which a bounding sphere
    // worked out once would not follow.
    this.mesh.frustumCulled = false;
    this.attach();
    options.prepare?.(this.mesh);
    scene.add(this.mesh);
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
    this.attach();
  }

  /**
   * Sets the mesh's instance count, and the ranges to upload to the
   * renderer: what was added since the batch was last finished.
   */
  readonly finish = (): void => {
    const { mesh } = this;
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
    const matrices = mesh.instanceMatrix;
    this.range.count = count * 16;
    matrices.updateRanges.length = 0;
    matrices.updateRanges.push(this.range);
    matrices.needsUpdate = true;
    const colors = mesh.instanceColor;
    if (colors !== null) {
      this.colorRange.count = count * 3;
      colors.updateRanges.length = 0;
      colors.updateRanges.push(this.colorRange);
      colors.needsUpdate = true;
    }
  };

  /** How many instances the buffers have room for. */
  get room(): number {
    return this.capacity;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.dispose();
    this.holdings.letGo();
  }
}
