/**
 * The `@arcadekit/three/Three` entry point, which draws a game with Three.js.
 *
 *   import * as Transform3d from "arcadekit/Transform3d"
 *   import * as Three from "@arcadekit/three/Three"
 *
 *   // The rules: a rock has a position. They know nothing about how it looks.
 *   commands.spawn(Rock, Transform3d.Position.of({ x: 0, y: 4, z: 0 }))
 *
 *   // The page: every rock is one instance of one mesh, where its Transform3d puts it.
 *   const Rocks = Three.batch("game/Rocks", {
 *     geometry: new IcosahedronGeometry(1),
 *     material: new MeshStandardMaterial({ color: "#8a8f98" }),
 *   })
 *   const Look = Plugin.make("game/Look", {
 *     plugins: [Three.plugin],
 *     systems: [Three.instances(Rocks, { of: Rock, transform: Transform3d })],
 *   })
 *
 *   Browser.runMain(
 *     Driver.run(App.define({ plugins: [Rules, Look] }), { hz: 60 }).pipe(
 *       Effect.provide(Three.layerWebGL({ canvas }))
 *     )
 *   )
 *
 * Its systems run in the frame stage, between ticks, and only read the world. A
 * game that is drawn is the same game as one that isn't, and a server or a
 * replay installs none of this.
 *
 * An entity's components decide what is drawn. The transform its kind names
 * decides where: arcadekit's own `Transform3d`, or a flat game's `Transform2d`,
 * drawn the same way in the x-y plane, or one the game defines with
 * `Transform3d.define` or `Transform2d.define`, of the precision it picks. An
 * entity is drawn at that transform's `Position`, turned and sized by its
 * `Rotation` and `Scale` when it has them.
 *
 * What a kind is drawn with is a handle, and who is drawn and where is a
 * preset, a frame system that fills the handle:
 *
 * - `Three.batch` is one instanced mesh, with a look, that frame systems fill
 *   each frame. `Three.instances` fills one with every entity of a kind, for
 *   crowds. It reads the columns directly and writes one matrix per entity. It
 *   creates no object per entity, and allocates nothing per entity per frame.
 * - `Three.pool` keeps one `Object3D` per entity while a frame system claims
 *   it each frame, for the few entities that are more than a copy of one
 *   mesh. `Three.objects` claims one for every entity of a kind, and gives it
 *   the entity's transform each frame.
 *
 * What a preset doesn't draw, a frame system of the game's own draws into a
 * handle. A handle's look exists from the start, or is built `from` a
 * bundle's assets while the bundle is loaded. `Three.texture` makes a texture
 * asset for such a bundle, and `Three.sprite` a flat game's look from a
 * texture. After every frame-stage system has run, `Three.Render` renders the
 * scene through `Three.Renderer`.
 *
 * A flat game views its plane through `Three.camera2d`, whose unit is the
 * game's, and turns the pointer into a place of the plane with
 * `Three.toPlane`.
 *
 * Each part is also a module of its own, which gives the same exports:
 * `@arcadekit/three/Scene`, `Renderer`, `Assets`, `Instances`, `Objects`,
 * `Batch`, `Pool`, `Camera` and `Sprite`.
 */
import type * as Assets from "arcadekit/Assets";
import type { ComponentDef, RequiredOf } from "arcadekit/Ecs";
import type { Frame, Time, World } from "arcadekit/Services";
import type * as Transform2d from "arcadekit/Transform2d";
import type * as Transform3d from "arcadekit/Transform3d";
import type { Effect } from "effect";

import type { Scene } from "./Scene.ts";

export { dispose, Scene } from "./Scene.ts";
export type { SceneShape } from "./Scene.ts";
export {
  layer,
  layerRenderer,
  layerWebGL,
  makeRecorder,
  plugin,
  Render,
  Renderer,
} from "./Renderer.ts";
export type {
  Draw,
  FitOptions,
  Recorder,
  RendererLike,
  RendererShape,
} from "./Renderer.ts";
export { manager, texture } from "./Assets.ts";
export type { TextureOptions } from "./Assets.ts";
export { batch } from "./Batch.ts";
export type {
  Attributes,
  Batch,
  BatchFrame,
  BatchOptions,
  BundledBatch,
  Look,
} from "./Batch.ts";
export { pool } from "./Pool.ts";
export type { BundledPool, Pool, PoolFrame } from "./Pool.ts";
export { instances } from "./Instances.ts";
export { objects } from "./Objects.ts";
export { camera2d, toPlane } from "./Camera.ts";
export type { Bounds, Camera2dOptions } from "./Camera.ts";
export { sprite } from "./Sprite.ts";
export type { Sprite, SpriteOptions } from "./Sprite.ts";

/**
 * Which entities a preset draws, and its name. `Three.instances` and
 * `Three.objects` take these options, and a `transform` typed by
 * `Three.TransformOf`.
 *
 * @category Options
 */
export interface KindOptions {
  /**
   * The component that marks an entity as one of the kind, or several
   * components, all of which it must have. An entity is drawn while it has
   * them, none of `without`, and the `Position` of the kind's `transform`.
   * One of them is that `Position` or requires it, so that a spawn or an add
   * of it gives the entity one, and a kind whose components don't doesn't
   * compile:
   *
   *   const Rock = Component.tag("game/Rock", { requires: [Transform3d.Position] })
   */
  readonly of: ComponentDef | readonly ComponentDef[];
  /** Components that keep an entity from being drawn, such as one that hides it. */
  readonly without?: readonly ComponentDef[];
  /**
   * Whether each entity is drawn between its last two positions, at
   * `Frame.alpha` of the way from where it was a tick ago to where it is now,
   * instead of where the last tick left it. Defaults to false. With it, a game
   * whose ticks and frames don't line up moves smoothly, up to a tick behind.
   * `Three.instances` says what is interpolated.
   */
  readonly smooth?: boolean;
  /**
   * With `smooth`, the farthest an entity may move in one tick and still be
   * interpolated, in scene units. An entity that moves farther is drawn where
   * it is. Defaults to no limit. An entity that the game teleports, such as
   * one that wraps from one edge to the other, is drawn where it landed with
   * no `snap`, when it counts the teleport in its transform's `Teleports`.
   */
  readonly snap?: number;
  /**
   * The preset's system's name. Defaults to its handle's name. Give one when
   * two presets fill one handle, since the app's systems each have a name of
   * their own.
   */
  readonly name?: string;
}

/** A name the compiler reads, and `never` for one it only knows as `string`. */
type Known<N> = string extends N ? never : N;

/** The names that a component is or requires, as far as the compiler reads them. */
type Gives<D> = D extends { readonly name: infer N extends string }
  ? Known<N> | Known<RequiredOf<D>>
  : never;

/**
 * The transforms' positions that the components of `of` are or require. A
 * transform's `Position` is named after it, as `"arcadekit/Transform3d.Position"`.
 */
type Positions<O> = Extract<
  Gives<O extends readonly (infer D)[] ? D : O>,
  `${string}.Position`
>;

/** The positions of `all` that one of the types `of` may be neither is nor requires. */
type Missing<O, All> = O extends unknown ? Exclude<All, Positions<O>> : never;

/** The positions that every type `of` may be is or requires. */
type Placed<O> = Exclude<Positions<O>, Missing<O, Positions<O>>>;

/** The transforms whose `Position` is one of these, each of its parts named after it. */
type Owning<P> = P extends `${infer N}.Position`
  ? Transform3d.Transform<N> | Transform2d.Transform<N>
  : never;

/**
 * The type of `transform` in `Three.instances` and `Three.objects`: the transform whose components place the entities of a kind
 * of `of`. It is `Transform3d`, or `Transform2d` for a flat game, whose
 * entities are drawn in the x-y plane at z = 0, or one the game defines with
 * `Transform3d.define` or `Transform2d.define`. It is the transform whose
 * `Position` `of` is or requires, whichever of the components of its type it
 * is. An entity is drawn at that transform's `Position`, turned and sized by
 * its `Rotation` and `Scale` when it has them. A kind reads nothing of any
 * other transform, so a kind of `Transform2d` draws an entity that has both
 * positions from its `Transform2d` components alone. Each of its parts is
 * named after it, so one put together from two transforms doesn't compile.
 *
 *   Three.instances(Three.batch("game/Cards", { geometry, material }), {
 *     of: Card,
 *     transform: Transform2d,
 *   })
 *
 *   const Place = Transform3d.define("game/Place", { precision: "f64" })
 *   const Enemy = Component.tag("game/Enemy", { requires: [Place.Position] })
 *   Three.instances(Three.batch("game/Enemies", { geometry, material }), {
 *     of: Enemy,
 *     transform: Place,
 *   })
 *
 * A helper that makes kinds types its own `transform` with it, so that it
 * can't pair a component with another transform:
 *
 *   const crowd = <const O extends Three.KindOptions["of"]>(
 *     name: string,
 *     of: O,
 *     transform: Three.TransformOf<O>
 *   ) =>
 *     Three.instances(Three.batch(name, { geometry, material }), {
 *       of,
 *       transform,
 *     })
 *
 *   crowd("game/Rocks", Rock, Transform3d)
 *   crowd("game/Lifted", Rock, Transform2d) // doesn't compile
 *
 * A helper that takes `of` and `transform` as two unions doesn't compile:
 * the compiler can't tell that a call pairs a 3D marker with `Transform2d`,
 * whose entities, spawned with the marker alone, are never drawn. Nor does
 * an `of` typed as a plain `ComponentDef`: the compiler knows its name and
 * its requirements only as `string`, and can't tell that it requires a
 * `Position`. For an `of` that requires no transform's `Position`, it is a
 * type whose `Position`'s name is the reason, which the compiler reports as
 * the error of the call.
 *
 * @category Type-level
 */
export type TransformOf<O> = [Placed<O>] extends [never]
  ? {
      readonly Position: {
        readonly name: `The kind's "of" doesn't require one transform's Position, whichever of its components it is, so an entity spawned with it alone may never be drawn. Add the kind's transform's Position to its component's requires, and type it as that component itself.`;
      };
    }
  : Owning<Placed<O>>;

/**
 * The assets of a bundle, whatever their types: what a look built `from` a
 * bundle is given, in `Three.batch` and `Three.pool`.
 *
 * @category Type-level
 */
export type Entries = Readonly<Record<string, Assets.Asset<unknown>>>;

/**
 * What a system of `Three.instances`, `Three.objects` or `Three.camera2d`
 * requires from an app. One whose handle is built `from` a bundle
 * requires `Assets.Store` too.
 *
 * @category Type-level
 */
export type Needs = Frame | Scene | Time | World;

/**
 * What a system that yields a handle requires for it: `Three.Scene`, and
 * `Assets.Store` too for one built `from` a bundle. A preset's system
 * requires it beside `Three.Needs`.
 *
 * @category Type-level
 */
export type HandleNeeds<H> = H extends {
  [Symbol.iterator](): Effect.EffectIterator<
    Effect.Effect<unknown, never, infer R>
  >;
}
  ? R
  : never;
