import * as Assets from "arcadekit/Assets";
import type * as Color from "arcadekit/Color";
import * as Query from "arcadekit/Query";
import * as System from "arcadekit/System";

import type { Batch, BundledBatch } from "./Batch.ts";
import { BundledBatchHandle } from "./BatchMesh.ts";
import type { BatchHandle } from "./BatchMesh.ts";
import { Instances } from "./InstancesLoops.ts";
import { Scene } from "./Scene.ts";
import type { SceneShape } from "./Scene.ts";
import type { KindOptions, Needs } from "./Three.ts";
import { isFlat, placedBy, required } from "./ThreeKind.ts";
import type { Placeable, Placing } from "./ThreeKind.ts";
import { storesOf } from "./ThreeSmooth.ts";

/** The options of `Three.instances`, as its system reads them. */
type Kind = KindOptions & { readonly color?: typeof Color.Rgb | undefined };

/**
 * Reads a kind's queries each frame and draws them into a batch. An
 * entity's table has a rotation or not, and a scale or not, and for a kind
 * with a colour, a colour or not: one query hands out each run with the
 * columns its table has, and the loop is chosen once per run.
 */
const drawer = (options: Kind & Placing) => {
  const smooth = options.smooth === true;
  const flat = isFlat(options);
  const marked = required(options);
  const excluded = options.without ?? [];
  const { color } = options;
  const { Position, Rotation, Scale } = options.transform;
  const Plain = Query.all(
    Position,
    Query.maybe(Rotation),
    Query.maybe(Scale)
  ).pipe(Query.with(...marked), Query.without(...excluded));
  const Painted =
    color === undefined
      ? undefined
      : Query.all(
          Position,
          Query.maybe(Rotation),
          Query.maybe(Scale),
          Query.maybe(color)
        ).pipe(Query.with(...marked), Query.without(...excluded));
  return function* (drawn: Instances) {
    // What the app keeps of a tick ago: asked only by a system that draws
    // between the two.
    drawn.begin(
      smooth ? yield* storesOf(flat, color !== undefined) : undefined
    );
    if (Painted === undefined) {
      (yield* Query.View(Plain)).eachChunk(drawn.drawPlain);
    } else {
      (yield* Query.View(Painted)).eachChunk(drawn.draw);
    }
  };
};

/**
 * The system of `Three.instances`. Each app has its loops, by its scene,
 * kept apart from what `Three.Render` visits each frame, which they need
 * nothing of: the batch is its handle's. What a frame does is in plain
 * functions, out of the system's generator: one that holds fewer values
 * allocates less each time it runs.
 *
 * @internal
 */
export const instances = (
  batch: Batch | BundledBatch,
  of: Placeable<Kind>
): System.System<never, Needs | Assets.Store, string, "frame"> => {
  const options = { ...of, transform: placedBy(of.transform) };
  const name = options.name ?? batch.name;
  const draw = drawer(options);
  const loops = new WeakMap<SceneShape, Instances>();
  const loopsIn = (shown: SceneShape): Instances => {
    let drawn = loops.get(shown);
    if (drawn === undefined) {
      drawn = new Instances(name, options);
      loops.set(shown, drawn);
    }
    return drawn;
  };
  // Made by `Three.batch`, whose handles are these classes.
  const handle = batch as unknown as BatchHandle | BundledBatchHandle;
  if (handle instanceof BundledBatchHandle) {
    // None while the bundle isn't loaded.
    const ready = (shown: SceneShape, store: Assets.StoreShape) => {
      const out = handle.meshIn(shown, store);
      return out === undefined ? undefined : loopsIn(shown).fill(out);
    };
    return System.frame(name, function* () {
      const drawn = ready(yield* Scene, yield* Assets.Store);
      if (drawn !== undefined) {
        yield* draw(drawn);
      }
    });
  }
  const ready = (shown: SceneShape) =>
    loopsIn(shown).fill(handle.meshIn(shown));
  return System.frame(name, function* () {
    yield* draw(ready(yield* Scene));
  });
};
