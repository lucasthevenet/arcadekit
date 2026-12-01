import * as Assets from "arcadekit/Assets";
import * as Query from "arcadekit/Query";
import * as System from "arcadekit/System";

import { FromAssets } from "./AssetsBuilt.ts";
import { BatchMesh } from "./BatchMesh.ts";
import type { InstancesOptions, InstancesShared, Look } from "./Instances.ts";
import { Instances } from "./InstancesLoops.ts";
import { Scene } from "./Scene.ts";
import type { SceneShape } from "./Scene.ts";
import { Holdings, heldIn } from "./SceneHoldings.ts";
import type { Kept } from "./SceneHoldings.ts";
import type { Entries, Needs } from "./Three.ts";
import { isFlat, placedBy, required } from "./ThreeKind.ts";
import type { Placeable, Placing } from "./ThreeKind.ts";
import { storesOf } from "./ThreeSmooth.ts";

/** The options of `Three.instancesFrom`, as its system reads them. */
interface Bundled<B extends Entries, L extends Look> extends InstancesShared {
  readonly from: Assets.Bundle<B>;
  readonly look: (assets: Assets.Loaded<B>) => L;
  readonly free?: (look: L) => void;
}

/** The instances of a look built from assets, while those assets are loaded. */
interface Sourced extends Kept {
  readonly instances: Instances;
}

/**
 * Reads a kind's queries each frame and draws them into its instances. An
 * entity's table has a rotation or not, and a scale or not, and for a kind
 * with a colour, a colour or not: one query hands out each run with the
 * columns its table has, and the loop is chosen once per run.
 */
const drawer = (options: InstancesShared & Placing) => {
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
 * The system of `Three.instances`.
 *
 * @internal
 */
export const instances = (
  name: string,
  of: Placeable<InstancesOptions>
): System.System<never, Needs, string, "frame"> => {
  const options = { ...of, transform: placedBy(of.transform) };
  const draw = drawer(options);
  // Out of the system's body, which a frame runs as a generator: one that
  // holds fewer values allocates less each time it runs.
  const made = (kept: SceneShape): Instances => {
    const { kept: held, owned } = heldIn(kept);
    let drawn = held.get(name) as Instances | undefined;
    if (drawn === undefined) {
      drawn = new Instances(
        new BatchMesh(
          kept.scene,
          name,
          options,
          { ...options, color: options.color !== undefined },
          new Holdings(owned)
        ),
        name,
        options
      );
      held.set(name, drawn);
    }
    return drawn;
  };
  return System.frame(name, function* () {
    const drawn = made(yield* Scene);
    yield* draw(drawn);
  });
};

/**
 * The system of `Three.instancesFrom`.
 *
 * @internal
 */
export const bundledInstances = <B extends Entries, L extends Look>(
  name: string,
  of: Placeable<Bundled<B, L>>
): System.System<never, Needs | Assets.Store, string, "frame"> => {
  const options = { ...of, transform: placedBy(of.transform) };
  const draw = drawer(options);
  return System.frame(name, function* () {
    const kept = yield* Scene;
    let sourced = heldIn(kept).kept.get(name) as
      | FromAssets<Sourced>
      | undefined;
    if (sourced === undefined) {
      // The room the instances came to need is kept from one loading of
      // the bundle to the next.
      let room = options.capacity ?? 256;
      const { scene } = kept;
      const { owned } = heldIn(kept);
      sourced = new FromAssets(
        yield* Assets.Store,
        options.from,
        (assets: Assets.Loaded<B>): Sourced => {
          const look = options.look(assets);
          const batch = new BatchMesh(
            scene,
            name,
            look,
            {
              ...options,
              color: options.color !== undefined,
              capacity: room,
            },
            new Holdings(owned)
          );
          return {
            instances: new Instances(batch, name, options),
            finish: batch.finish,
            dispose: () => {
              ({ room } = batch);
              batch.dispose();
              options.free?.(look);
            },
          };
        }
      );
      heldIn(kept).kept.set(name, sourced);
    }
    const drawn = sourced.now()?.instances;
    // Its assets are not there: nothing of it is in the scene.
    if (drawn === undefined) {
      return;
    }
    yield* draw(drawn);
  });
};
