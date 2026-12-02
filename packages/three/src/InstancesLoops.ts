import * as Color from "arcadekit/Color";
import { entityGeneration, entityIndex } from "arcadekit/Ecs";
import type { Entity, EntityColumn } from "arcadekit/Ecs";

import type { BatchMesh } from "./BatchMesh.ts";
import * as matrices from "./InstancesMatrices.ts";
import type { KindOptions } from "./Three.ts";
import { isFlat } from "./ThreeKind.ts";
import type { Placing } from "./ThreeKind.ts";
import { smoothOf } from "./ThreeSmooth.ts";
import type { Smooth, Stores } from "./ThreeSmooth.ts";
import type { Angle, Columns, Rgb, Xy, Xyz, Xyzw } from "./Util/Columns.ts";

/**
 * How finely a colour is converted; the table has one more entry than this.
 * Sixteen steps for each of a byte's 255, so every byte value falls exactly on
 * a step, and any float is within a thirty-second of a byte of one.
 */
const STEPS = 4080;

/**
 * The linear value of each sRGB channel value, which is what a renderer works
 * in: the standard's transfer curve, at each of the table's steps from 0 to 1.
 * Computing a power per channel per instance per frame would cost more than the
 * rest of the instance.
 */
const LINEAR = /* @__PURE__ */ (() => {
  const table = new Float32Array(STEPS + 1);
  for (let i = 0; i <= STEPS; i++) {
    const c = i / STEPS;
    table[i] = c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return table;
})();

/**
 * The loops that fill a batch from a kind's columns, one matrix per entity,
 * and its colour for a kind that has one. Each app has its own, handed the
 * batch each frame.
 *
 * @internal
 */
export class Instances {
  /** The batch of this frame. */
  private batch!: BatchMesh;
  /** What interpolates the entities between two ticks, when the system was asked to. */
  private readonly smooth: Smooth | undefined;
  /** Whether the kind has a colour. */
  private readonly colored: boolean;
  /**
   * The four loops of the kind's transform, for a position alone, with a
   * scale, with a rotation, or with both.
   */
  private readonly placedLoop: Columns;
  private readonly sizedLoop: Columns;
  private readonly turnedLoop: Columns;
  private readonly wholeLoop: Columns;

  constructor(
    private readonly name: string,
    options: KindOptions & {
      readonly color?: typeof Color.Rgb | undefined;
    } & Placing
  ) {
    this.smooth = smoothOf(options);
    this.colored = options.color !== undefined;
    const flat = isFlat(options);
    this.placedLoop = flat ? this.placedFlat : this.placed;
    this.sizedLoop = flat ? this.sizedFlat : this.sized;
    this.turnedLoop = flat ? this.turnedFlat : this.turned;
    this.wholeLoop = flat ? this.wholeFlat : this.whole;
  }

  /**
   * Fills the instances of a run of rows, with the loop for the components
   * its table has, then their colours for a kind that has them: those of the
   * rows, or white for a table without a colour.
   */
  readonly draw = (
    start: number,
    end: number,
    position: unknown,
    rotation: unknown,
    scale: unknown,
    color: Rgb | undefined,
    entities: EntityColumn
  ): void => {
    const from = this.batch.add(start, end) + start;
    const at = from * 16;
    if (rotation === undefined) {
      if (scale === undefined) {
        this.placedLoop(at, start, end, position, entities);
      } else {
        this.sizedLoop(at, start, end, position, scale, entities);
      }
    } else if (scale === undefined) {
      this.turnedLoop(at, start, end, position, rotation, entities);
    } else {
      this.wholeLoop(at, start, end, position, rotation, scale, entities);
    }
    if (!this.colored) {
      return;
    }
    if (color === undefined) {
      this.batch.colors.fill(1, from * 3, (from + end - start) * 3);
    } else {
      this.paint(from, start, end, color, entities);
    }
  };

  /** `draw` for a kind with no colour, whose query hands out none. */
  readonly drawPlain = (
    start: number,
    end: number,
    position: unknown,
    rotation: unknown,
    scale: unknown,
    entities: EntityColumn
  ): void => {
    this.draw(start, end, position, rotation, scale, undefined, entities);
  };

  /** Writes the colours of these rows, for the instances from `from` on. */
  private paint(
    from: number,
    start: number,
    end: number,
    color: Rgb,
    entities: EntityColumn
  ): void {
    const out = this.batch.colors;
    const { space } = color;
    let { r, g, b } = color;
    if (this.smooth !== undefined) {
      ({ x: r, y: g, z: b } = this.smooth.color(start, end, r, g, b, entities));
    }
    let at = from * 3;
    for (let i = start; i < end; i++) {
      if (space[i] === Color.Linear) {
        out[at] = r[i]!;
        out[at + 1] = g[i]!;
        out[at + 2] = b[i]!;
        at += 3;
        continue;
      }
      // A hex code's numbers, each looked up in the table at the nearest of
      // its steps. One off either end of it is clamped to that end, as CSS
      // clamps an sRGB colour. NaN and an infinity are no colour.
      let u = r[i]! * STEPS + 0.5;
      let v = g[i]! * STEPS + 0.5;
      let w = b[i]! * STEPS + 0.5;
      if (
        space[i] !== Color.Srgb ||
        !(
          u >= 0 &&
          u < STEPS + 1 &&
          v >= 0 &&
          v < STEPS + 1 &&
          w >= 0 &&
          w < STEPS + 1
        )
      ) {
        if (
          space[i] !== Color.Srgb ||
          !(Number.isFinite(u) && Number.isFinite(v) && Number.isFinite(w))
        ) {
          this.refuse(entities[i]!, r[i]!, g[i]!, b[i]!, space[i]!);
        }
        // Clamped here, not by a call: once a colour has been clamped, the
        // compiler may keep a call here as a call, and then puts the three
        // steps of every colour, in range or not, on the heap each frame.
        u = u < 0 ? 0 : u < STEPS + 1 ? u : STEPS;
        v = v < 0 ? 0 : v < STEPS + 1 ? v : STEPS;
        w = w < 0 ? 0 : w < STEPS + 1 ? w : STEPS;
      }
      out[at] = LINEAR[u | 0]!;
      out[at + 1] = LINEAR[v | 0]!;
      out[at + 2] = LINEAR[w | 0]!;
      at += 3;
    }
  }

  private refuse(
    entity: Entity,
    r: number,
    g: number,
    b: number,
    space: number
  ): never {
    const why =
      space === Color.Srgb
        ? "each number of a colour in Color.Srgb is finite. One below 0 is drawn as 0 and one over 1 as 1, but NaN and an infinity, such as a division by zero leaves, have no colour to be drawn as."
        : `its space is ${space}, and a colour's space is Color.Srgb (${Color.Srgb}) or Color.Linear (${Color.Linear}).`;
    throw new Error(
      `Three.instances("${this.name}") was given the colour (${r}, ${g}, ${b}) by the entity of slot ${entityIndex(entity)}, generation ${entityGeneration(entity)}, which is no colour: ${why}`
    );
  }

  /** Takes the batch it fills in this frame. */
  fill(batch: BatchMesh): this {
    if (this.colored && !batch.colored) {
      throw new Error(
        `Three.instances("${this.name}") gives each instance its entity's Color.Rgb, and its batch has no colour of each instance. Make the batch with color: true.`
      );
    }
    this.batch = batch;
    return this;
  }

  /** Starts a frame, with the app's store when the kind is drawn smoothly. */
  begin(stores: Stores | undefined): void {
    if (stores !== undefined) {
      this.smooth?.begin(stores);
    }
  }

  readonly placed = (
    at: number,
    start: number,
    end: number,
    position: Xyz,
    entities: EntityColumn
  ): void => {
    const { smooth } = this;
    if (smooth !== undefined) {
      position = smooth.position(start, end, position, entities);
    }
    matrices.placed(this.batch.matrices, at, start, end, position);
  };

  readonly sized = (
    at: number,
    start: number,
    end: number,
    position: Xyz,
    scale: Xyz,
    entities: EntityColumn
  ): void => {
    const { smooth } = this;
    if (smooth !== undefined) {
      position = smooth.position(start, end, position, entities);
      scale = smooth.scale(start, end, scale, entities);
    }
    matrices.sized(this.batch.matrices, at, start, end, position, scale);
  };

  readonly turned = (
    at: number,
    start: number,
    end: number,
    position: Xyz,
    rotation: Xyzw,
    entities: EntityColumn
  ): void => {
    const { smooth } = this;
    if (smooth !== undefined) {
      position = smooth.position(start, end, position, entities);
      rotation = smooth.rotation(start, end, rotation, entities);
    }
    matrices.turned(this.batch.matrices, at, start, end, position, rotation);
  };

  readonly whole = (
    at: number,
    start: number,
    end: number,
    position: Xyz,
    rotation: Xyzw,
    scale: Xyz,
    entities: EntityColumn
  ): void => {
    const { smooth } = this;
    if (smooth !== undefined) {
      position = smooth.position(start, end, position, entities);
      rotation = smooth.rotation(start, end, rotation, entities);
      scale = smooth.scale(start, end, scale, entities);
    }
    matrices.whole(
      this.batch.matrices,
      at,
      start,
      end,
      position,
      rotation,
      scale
    );
  };

  readonly placedFlat = (
    at: number,
    start: number,
    end: number,
    position: Xy,
    entities: EntityColumn
  ): void => {
    const { smooth } = this;
    if (smooth !== undefined) {
      position = smooth.flatPosition(start, end, position, entities);
    }
    matrices.placedFlat(this.batch.matrices, at, start, end, position);
  };

  readonly sizedFlat = (
    at: number,
    start: number,
    end: number,
    position: Xy,
    scale: Xy,
    entities: EntityColumn
  ): void => {
    const { smooth } = this;
    if (smooth !== undefined) {
      position = smooth.flatPosition(start, end, position, entities);
      scale = smooth.flatScale(start, end, scale, entities);
    }
    matrices.sizedFlat(this.batch.matrices, at, start, end, position, scale);
  };

  readonly turnedFlat = (
    at: number,
    start: number,
    end: number,
    position: Xy,
    rotation: Angle,
    entities: EntityColumn
  ): void => {
    const { smooth } = this;
    if (smooth !== undefined) {
      position = smooth.flatPosition(start, end, position, entities);
      rotation = smooth.flatRotation(start, end, rotation, entities);
    }
    matrices.turnedFlat(
      this.batch.matrices,
      at,
      start,
      end,
      position,
      rotation
    );
  };

  readonly wholeFlat = (
    at: number,
    start: number,
    end: number,
    position: Xy,
    rotation: Angle,
    scale: Xy,
    entities: EntityColumn
  ): void => {
    const { smooth } = this;
    if (smooth !== undefined) {
      position = smooth.flatPosition(start, end, position, entities);
      rotation = smooth.flatRotation(start, end, rotation, entities);
      scale = smooth.flatScale(start, end, scale, entities);
    }
    matrices.wholeFlat(
      this.batch.matrices,
      at,
      start,
      end,
      position,
      rotation,
      scale
    );
  };
}
