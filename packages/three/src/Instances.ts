/**
 * Draws every entity of a kind as one instance of a batch, for crowds.
 *
 *   import * as Batch from "@arcadekit/three/Batch"
 *   import * as Instances from "@arcadekit/three/Instances"
 *
 *   const Rocks = Batch.batch("game/Rocks", {
 *     geometry: new IcosahedronGeometry(1),
 *     material: new MeshStandardMaterial({ color: "#8a8f98" }),
 *   })
 *   const DrawRocks = Instances.instances(Rocks, { of: Rock, transform: Transform3d })
 *
 * `@arcadekit/three/Three` gives the same exports. The system it makes
 * requires `Three.plugin`.
 */
import type * as Color from "arcadekit/Color";
import type * as System from "arcadekit/System";

import type { Attributes, Batch, BundledBatch } from "./Batch.ts";
import * as internal from "./InstancesSystem.ts";
import type { HandleNeeds, KindOptions, Needs, TransformOf } from "./Three.ts";

/**
 * Makes a frame-stage system that draws every entity of a kind as one
 * instance of a batch, where its transform puts it.
 *
 *   const Rocks = Three.batch("game/Rocks", {
 *     geometry: new IcosahedronGeometry(1),
 *     material: new MeshStandardMaterial({ color: "#8a8f98" }),
 *   })
 *   const DrawRocks = Three.instances(Rocks, { of: Rock, transform: Transform3d })
 *
 * **When to use**
 *
 * Use for crowds, many entities that look the same. For the few entities that
 * are more than a copy of one mesh, use `Three.objects`. For instances placed
 * by code of the game's own, fill a batch in a frame system of the game's.
 *
 * **Details**
 *
 * An entity is drawn while it has what `of` specifies, none of `without`, and
 * the `Position` of the kind's `transform`. It is rotated and scaled by that
 * transform's `Rotation` and `Scale` when it has them. A kind of a flat
 * transform, `Transform2d` or one of `Transform2d.define`, draws in the x-y
 * plane, at z = 0. A kind reads nothing of any other transform. A matrix
 * holds 32-bit floats, so a 64-bit transform is drawn rounded to them.
 *
 * - Each frame, it reads the columns directly with `eachChunk`, and adds one
 *   matrix per entity to the batch. It creates no object, matrix or vector
 *   per entity, and allocates nothing per entity per frame.
 * - A `Rotation` is drawn as the rotation it represents, whatever its length,
 *   so it neither skews nor scales the instance. A `Rotation` whose four fields
 *   are 0, as one added without a value is, means no rotation.
 * - Entities are drawn where the last tick left them, unless `smooth` is set.
 * - The system is named after the batch, unless `name` gives it another. Its
 *   name must be unique among the app's systems, so two presets that fill one
 *   batch each have a `name`.
 * - A batch built `from` a bundle is drawn while the bundle is loaded, and
 *   the system then also requires `Assets.Store`, as its type shows.
 * - In a frame the system doesn't run, such as one that `System.runIf` turns
 *   off, it adds nothing to the batch. A batch nothing adds to in a frame
 *   draws nothing.
 * - It requires `Three.plugin`.
 *
 * With `color: Color.Rgb`, each instance has its entity's colour, which
 * multiplies the material's own, in a batch made with `color: true`. An
 * entity without one is drawn in the material's own colour. A colour in
 * `Color.Srgb` is converted to the renderer's linear numbers by a lookup
 * table, a hex code's byte over 255 exactly and any other number to the
 * nearest sixteenth of a byte, clamped to 0 and 1 as CSS clamps it. NaN or
 * an infinity isn't a colour, and fails the frame with an error that names
 * the entity. A colour in `Color.Linear` is passed through as it is.
 *
 * With `smooth: true`, each entity is interpolated between its last two
 * positions, at `Frame.alpha` of the way from where it was a tick ago to where
 * it is now:
 *
 * - The image is then up to one tick behind the game. Just after a tick, at an
 *   `alpha` of 0, an entity is drawn where it was before the tick. A game that
 *   ticks only when needed receives an `alpha` of 1 while it rests, and is
 *   drawn where it is. So is a game stepped by hand and drawn with
 *   `app.frame()`, whose `alpha` is 1.
 * - Positions, scales and colours are interpolated linearly. A rotation takes
 *   the shorter arc. A colour is interpolated however far it changes, then
 *   converted by the space it has at the later tick.
 * - An entity that wasn't drawn in the previous frame is drawn where it is: a
 *   new entity, one in a slot that belonged to another, one that was hidden,
 *   and every entity on the first frame, after a load, or after a frame in
 *   which no system drew it smoothly. So is an entity whose transform's
 *   `Teleports` count changed since the previous frame, and one that moved
 *   farther than `snap` in a tick.
 * - It reads the app's store, as its transform's `smooth` does, such as
 *   `Transform3d.smooth`, so a frame system of the game's own, such as a
 *   camera that follows an entity, draws it where its instance is.
 * - When several ticks ran since the last frame, an entity moves from where it
 *   was last drawn. When none ran, it stays between the same two positions as
 *   in the previous frame. A position changed without a tick becomes the new
 *   end of that move, which keeps its start.
 * - What interpolation keeps, each component's value a tick ago, is the app's,
 *   and isn't part of the world. The game's hash, log and save are the same with it or without.
 *
 * **Gotchas**
 *
 * - With `color`, the batch is made with `color: true`, or the first frame
 *   fails with an error that says so.
 * - Instances are drawn in no particular order.
 *
 * @category Systems
 */
export function instances<
  const O extends KindOptions["of"],
  H extends Batch<Attributes> | BundledBatch<Attributes>,
>(
  batch: H,
  options: KindOptions & {
    readonly color?: typeof Color.Rgb;
    readonly of: O;
    readonly transform: TransformOf<O>;
  }
): System.System<never, Needs | HandleNeeds<H>, string, "frame"> {
  return internal.instances(batch, options) as System.System<
    never,
    Needs | HandleNeeds<H>,
    string,
    "frame"
  >;
}
