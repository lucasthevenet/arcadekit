/**
 * Draws every entity of a kind as one instance of one mesh, for crowds.
 *
 *   import * as Instances from "@arcadekit/three/Instances"
 *
 *   const Rocks = Instances.instances("game/Rocks", {
 *     of: Rock,
 *     transform: Transform3d,
 *     geometry: new IcosahedronGeometry(1),
 *     material: new MeshStandardMaterial({ color: "#8a8f98" }),
 *   })
 *
 * `@arcadekit/three/Three` gives the same exports. The system it makes
 * requires `Three.plugin`.
 */
import type * as Assets from "arcadekit/Assets";
import type * as Color from "arcadekit/Color";
import type { ComponentDef, QueryView } from "arcadekit/Ecs";
import type * as Query from "arcadekit/Query";
import type * as System from "arcadekit/System";
import type { BufferGeometry, InstancedMesh, Material } from "three";

import * as internal from "./InstancesSystem.ts";
import type { Entries, KindOptions, Needs, TransformOf } from "./Three.ts";

/**
 * The components a kind's `place` reads, as `Query.all` takes them.
 *
 * @category Type-level
 */
export type Reads = readonly (ComponentDef | Query.Maybe)[];

/** The loop `eachChunk` hands the columns of these components to. */
type Run<R extends Reads> = Parameters<
  QueryView<Query.Reading<Query.Unwrapped<R>>>["eachChunk"]
>[0];

/**
 * How the game places each instance of a kind, in place of the system: the
 * components it reads, and a loop that writes the instances from them.
 *
 *   const matrix = new Matrix4()
 *
 *   place: {
 *     reads: [Transform3d.Position, Query.maybe(Elite)],
 *     write: (matrices, colors, first, start, end, position, elite) => {
 *       const size = elite === undefined ? 1 : 1.5
 *       for (let i = start; i < end; i++) {
 *         matrix.makeScale(size, size, size)
 *         matrix.setPosition(position.x[i]!, position.y[i]!, position.z[i]!)
 *         matrix.toArray(matrices, (first + i - start) * 16)
 *       }
 *     },
 *   }
 *
 * `Three.instances` says how it is called.
 *
 * @category Options
 */
export interface Placement<R extends Reads = Reads> {
  /**
   * The components `write` reads, as `Query.all` takes them: `Query.maybe`
   * for one an entity may lack. An entity is drawn only if it has each of the
   * others.
   */
  readonly reads: R & { readonly [K in keyof R]: Query.Untagged<R[K]> };
  /**
   * Writes the instances of a run of rows: the matrix of row `i` as sixteen
   * numbers of `matrices` from `(first + i - start) * 16`, and with `color`
   * its colour as three numbers of `colors` from `(first + i - start) * 3`.
   * It is given the columns of `reads` and the entities' ids, as `eachChunk`
   * hands them out.
   */
  readonly write: (
    matrices: Float32Array,
    colors: Float32Array | undefined,
    first: number,
    ...run: Parameters<Run<R>>
  ) => void;
}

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
 * The options of `Three.instances` and `Three.instancesFrom`.
 *
 * @category Options
 */
export interface InstancesShared<R extends Reads = Reads> extends KindOptions {
  /**
   * `Color.Rgb`, for each instance to have its entity's colour, which
   * multiplies the material's own. An entity without one is drawn in the
   * material's own colour, as if its colour were white.
   *
   *   Three.instances("game/Rocks", { of: Rock, transform: Transform3d, geometry, material, color: Color.Rgb })
   *
   * Each entity's colour is drawn by the space its `space` names:
   *
   * - `Color.Srgb` is a colour as a hex code writes it. The renderer works in
   *   linear colour, so a lookup table converts each number: a hex code's byte
   *   over 255 exactly, and any other number to the nearest sixteenth of a
   *   byte. A number below 0 is drawn as 0 and one over 1 as 1, as CSS
   *   clamps an sRGB colour. NaN or an infinity isn't a colour, and fails the
   *   frame with an error that names the entity.
   * - `Color.Linear` is the renderer's own numbers, passed through as they are.
   *   A number over 1 is brighter than white, which a renderer with bloom can
   *   show.
   *
   * With `smooth`, a colour is interpolated between two ticks like a position,
   * however far it changes, since `snap` doesn't apply to it. It is
   * interpolated in the game's numbers, then converted by the space it has at
   * the later tick.
   *
   * With `place`, the game's `write` gives each instance its colour, and the
   * system reads no `Color.Rgb`.
   */
  readonly color?: typeof Color.Rgb;
  /**
   * How many instances the mesh has room for at first. Defaults to 256. The
   * room doubles when it runs out, which is the only time the system
   * allocates.
   */
  readonly capacity?: number;
  /**
   * Called with the mesh each time one is created, to make it cast shadows or
   * to put it on a layer, for example. The mesh isn't frustum culled, since its
   * instances can be anywhere. A game that knows where they are can turn
   * culling on here.
   */
  readonly prepare?: (mesh: InstancedMesh) => void;
  /**
   * The game's own placing of each instance, in place of the system's: the
   * components it reads, and a loop that writes each instance's matrix from
   * them, and its colour when the kind has `color`. `Three.instances` says
   * how.
   */
  readonly place?: Placement<R>;
}

/**
 * The options of `Three.instances`, whose look exists when the system is
 * created.
 *
 * @category Options
 */
export interface InstancesOptions<R extends Reads = Reads>
  extends InstancesShared<R>, Look {}

/**
 * Makes a frame-stage system that draws every entity of a kind as one instance
 * of one mesh.
 *
 *   const Rocks = Three.instances("game/Rocks", {
 *     of: Rock,
 *     transform: Transform3d,
 *     geometry: new IcosahedronGeometry(1),
 *     material: new MeshStandardMaterial({ color: "#8a8f98" }),
 *   })
 *
 * **When to use**
 *
 * Use for crowds, many entities that look the same. For the few entities that
 * are more than a copy of one mesh, use `Three.objects`. For a look built from
 * a bundle's textures or models, use `Three.instancesFrom`.
 *
 * **Details**
 *
 * An entity is drawn while it has what `of` specifies, none of `without`, and
 * the `Position` of the kind's `transform`. It is rotated and scaled by that
 * module's `Rotation` and `Scale` when it has them. A kind of `Transform2d`
 * draws in the x-y plane, at z = 0. A kind reads nothing of the other module.
 *
 * - Each frame, it reads the columns directly with `eachChunk`, and writes one
 *   matrix per entity into the mesh's instance buffer. It creates no object,
 *   matrix or vector per entity. It reallocates the buffer only to double it
 *   when it is full.
 * - A `Rotation` is drawn as the rotation it represents, whatever its length,
 *   so it neither skews nor scales the instance. A `Rotation` whose four fields
 *   are 0, as one added without a value is, means no rotation.
 * - Entities are drawn where the last tick left them, unless `smooth` is set.
 * - The mesh is created on the first frame, named after the system, and added
 *   to the scene. When the app is closed, the mesh is removed and disposed
 *   of. So are the geometry and the material, once no other system draws with
 *   them, so share them between systems freely.
 * - It requires `Three.plugin`, and its name must be unique among the app's
 *   systems.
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
 *   the shorter arc.
 * - An entity that wasn't drawn in the previous frame is drawn where it is: a
 *   new entity, one in a slot that belonged to another, one that was hidden,
 *   and every entity on the first frame, after a load, or after a frame in
 *   which no system drew it smoothly. So is an entity whose transform's
 *   `Teleports` count changed since the previous frame, and one that moved
 *   farther than `snap` in a tick.
 * - It reads the app's store, as `Transform3d.smooth` and `Transform2d.smooth`
 *   do, so a frame system of the game's own, such as a camera that follows an
 *   entity, draws it where its instance is.
 * - When several ticks ran since the last frame, an entity moves from where it
 *   was last drawn. When none ran, it stays between the same two positions as
 *   in the previous frame. A position changed without a tick becomes the new
 *   end of that move, which keeps its start.
 * - What interpolation keeps, each component's value a tick ago, is the app's,
 *   and isn't part of the world. The game's hash, log and save are the same with it or without.
 *
 * With `place`, the game places each instance itself, from components of its
 * own, such as an enemy that faces the hero, bobs, and grows when it is an
 * elite:
 *
 * - Each frame, `write` is called once per run of rows of the entities drawn,
 *   with the columns of `reads` and the entities' ids, as `eachChunk` hands
 *   them out. Before them come the mesh's buffers, and `first`, the instance
 *   of row `start`.
 * - It writes each instance's matrix, all sixteen numbers in the order
 *   `Matrix4.toArray` writes them. With `color`, it writes each instance's
 *   colour too, in the renderer's linear numbers, as `Color.toArray` writes
 *   a Three.js colour. A number it doesn't write is what the buffer held
 *   before, from an earlier frame.
 * - An entity is drawn while it has what `of` specifies, none of `without`,
 *   the `Position` of the kind's `transform`, and each component of `reads`
 *   not taken with `Query.maybe`. The system reads nothing else of the
 *   entity.
 * - `matrices` and `colors` are the mesh's own buffers, which are replaced
 *   when the room doubles, so `write` keeps neither past its call.
 * - The system calls `write` once per run, never per entity. For a `reads`
 *   of up to eight components, it allocates nothing to call it.
 * - It throws when it is also given `smooth: true`, since it has nothing of
 *   its own to draw between two ticks.
 *
 * **Gotchas**
 *
 * - Instances are drawn in no particular order.
 *
 * @category Systems
 */
export function instances<
  const O extends KindOptions["of"],
  const R extends Reads = Reads,
>(
  name: string,
  options: InstancesOptions<R> & {
    readonly of: O;
    readonly transform: TransformOf<O>;
  }
): System.System<never, Needs, string, "frame"> {
  return internal.instances(name, options);
}

/**
 * The options of `Three.instancesFrom`, whose look is built from assets that
 * are loaded later and released again, such as a level's texture.
 *
 * @category Options
 */
export interface InstancesFromOptions<
  B extends Entries,
  L extends Look = Look,
  R extends Reads = Reads,
> extends InstancesShared<R> {
  /** The bundle the look is built from. The instances are drawn while it is loaded. */
  readonly from: Assets.Bundle<B>;
  /**
   * Builds the look from the bundle's assets, once each time they are loaded.
   * Anything it returns besides a geometry and a material is kept for `free`.
   */
  readonly look: (assets: Assets.Loaded<B>) => L;
  /**
   * Called with what `look` returned, after the mesh is removed from the scene,
   * when the assets are released or the app is closed. Use it to dispose
   * of anything `look` created besides the geometry and the material, which are
   * disposed of for you. The bundle releases the assets themselves.
   */
  readonly free?: (look: L) => void;
}

/**
 * Makes a frame-stage system that draws every entity of a kind as one instance
 * of one mesh, whose look is built from assets, such as a level's texture or a
 * model's mesh. It is given as the bundle the look comes `from` and a function
 * that builds it:
 *
 *   const Cards = Three.instancesFrom("game/Cards", {
 *     of: Card,
 *     transform: Transform2d,
 *     from: Deck,
 *     look: ({ face }) => Three.sprite(face, { height: 4 }),
 *   })
 *
 * **When to use**
 *
 * Use for a look made of a bundle's textures or models, which exist only while
 * the bundle is loaded. For a look that exists from the start, use
 * `Three.instances`.
 *
 * **Details**
 *
 * It draws as `Three.instances` does, which says how, with a look that exists
 * only while its assets are loaded:
 *
 * - The entities are drawn only while the app has the bundle loaded, which
 *   `Assets.during` or a system of your own manages. At any other time, no
 *   mesh of the kind is in the scene.
 * - `look` is called once each time the bundle loads. When the bundle is
 *   released or the app is closed, the mesh is disposed of, with the
 *   geometry and the material once no other system draws with them. Then
 *   `free` receives what `look` returned. A mesh built from a reloaded bundle
 *   starts with the room the previous one had grown to.
 * - The bundle may hold any assets. A model's mesh, from `Gltf.mesh`, is a
 *   look too, and only a bundle with a model brings Three.js's glTF loader.
 * - It also requires `Assets.plugin`, as the system's type shows.
 *
 * @category Systems
 */
export function instancesFrom<
  B extends Entries,
  const O extends KindOptions["of"],
  L extends Look = Look,
  const R extends Reads = Reads,
>(
  name: string,
  options: InstancesFromOptions<B, L, R> & {
    readonly of: O;
    readonly transform: TransformOf<O>;
  }
): System.System<never, Needs | Assets.Store, string, "frame"> {
  return internal.bundledInstances(name, options);
}
