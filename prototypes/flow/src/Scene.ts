/**
 * A scene is one run: its world, the arguments it is played with, and every
 * way it ends. The class declares that and nothing else.
 *
 * A scene whose world is enough has no Layer. The game starts that world.
 * A scene that can be rejected needs something from outside, a room or a
 * file, and `toLayer` is where that behaviour lives. A test provides a fake
 * with another layer, the same way.
 *
 *   export class Solo extends Scene.Tag("Solo", { world: RunWorld }) {}
 *
 *   export class Coop extends Scene.Tag("Coop", {
 *     world: CoopWorld,
 *     args: { code: Schema.NullOr(Schema.String) },
 *     rejects: [RoomFull, HostGone],
 *   }) {}
 *   export const CoopLive = Coop.toLayer(Effect.gen(function* () {
 *     const rooms = yield* Rooms
 *     return ({ code }) => (code === null ? Link.alone : rooms.join(code))
 *   }))
 *
 * What the scene shows is a look, and the host lists it. This module
 * imports no renderer.
 *
 * `@effect/ui/testing` and `@arcadekit/three` also export a `Scene`. This
 * one is the game's. A file that imports both names one of them.
 */
import type { Event as GameEvent } from "arcadekit/Event";
import { Context, Effect, Layer } from "effect";
import type * as Schema from "effect/Schema";

import * as Link from "./Link.ts";
import type * as Look from "./Look.ts";
import type * as Protocol from "./Protocol.ts";

/** A rejection a scene declares: a tagged error class. */
export interface RejectClass {
  new (...args: never): object;
}

/** What `Scene.Tag` is given. Schemas and names, no behaviour. */
export interface Definition {
  /** The pure rules. A linked scene may play a session of them instead. */
  readonly world: Look.World;
  /**
   * The arguments the scene is played with, as the fields of a struct.
   * A scene with none is played with nothing.
   */
  readonly args?: Record<string, Schema.Schema<unknown>>;
  /**
   * Every way the scene fails. Declaring any means the scene has no
   * default Layer: those failures come from the outside, and `toLayer`
   * is what can raise them.
   */
  readonly rejects?: readonly RejectClass[];
  /**
   * The event that ends the scene successfully, with its payload. A scene
   * without one runs until the game stops it.
   */
  readonly ends?: GameEvent<unknown>;
  /** The published slices a client of this scene may reach. */
  readonly protocols?: readonly Protocol.Protocol<
    string,
    Record<string, Protocol.Entry>
  >[];
}

/** The arguments of a definition, or void when it declares none. */
export type ArgsOf<Def> = Def extends { readonly args: infer Fields }
  ? [Fields] extends [undefined]
    ? void
    : {
        readonly [K in keyof Fields]: Fields[K] extends Schema.Schema<infer A>
          ? A
          : never;
      }
  : void;

/** The rejection instances a definition lists. */
export type RejectsOf<Def> = Def extends {
  readonly rejects: readonly (infer C)[];
}
  ? C extends new (...args: never) => infer E
    ? E
    : never
  : never;

/** What a scene that declares `ends` succeeds with. */
export type DoneOf<Def> = Def extends { readonly ends: GameEvent<infer P> }
  ? P
  : void;

/**
 * What a scene's Layer provides: how one set of arguments becomes a run.
 * `Link.alone` plays the scene's world. Anything else is a session.
 */
export interface Open<Args, E> {
  readonly open: (args: Args) => Link.Target<E>;
}

/**
 * The class `Scene.Tag` returns. It is the service, so `yield* Solo` is
 * the scene's `open`.
 */
export interface Class<
  Id extends string,
  Args,
  E,
  Shape extends Open<Args, E>,
  Protocols extends readonly Protocol.Protocol<
    string,
    Record<string, Protocol.Entry>
  >[],
> extends Context.ServiceClass<Shape, Id, Shape> {
  readonly id: string;
  /** The arguments type, carried so a policy can return them. Nothing reads it. */
  readonly argsType: Args;
  readonly world: Look.World;
  readonly linked: boolean;
  readonly ends: GameEvent<unknown> | undefined;
  readonly protocols: Protocols;
  /** The Layer of a scene that needs nothing from outside, otherwise absent. */
  readonly layer: Layer.Layer<Shape> | undefined;
  /**
   * Attaches the behaviour. The Effect yields the contracts the scene
   * needs and returns the function from arguments to a run. It may fail
   * only with the rejections the scene declares.
   */
  toLayer<R>(
    make: Effect.Effect<(args: Args) => Link.Target<E>, never, R>
  ): Layer.Layer<Shape, never, R>;
}

/**
 * Declares a scene. The class is the declaration: a world, arguments and
 * rejections. A scene that lists rejections is linked, and the game will
 * not start it until a Layer is given.
 */
export const Tag = <
  const Id extends string,
  const Fields extends Record<string, Schema.Schema<unknown>> | undefined =
    undefined,
  const Rejects extends readonly RejectClass[] | undefined = undefined,
  const Protocols extends readonly Protocol.Protocol<
    string,
    Record<string, Protocol.Entry>
  >[] = readonly [],
>(
  id: Id,
  definition: {
    readonly world: Look.World;
    readonly args?: Fields;
    readonly rejects?: Rejects;
    readonly ends?: GameEvent<unknown>;
    readonly protocols?: Protocols;
  }
): Class<
  Id,
  ArgsOf<{ readonly args: Fields }>,
  RejectsOf<{ readonly rejects: Rejects }>,
  Open<
    ArgsOf<{ readonly args: Fields }>,
    RejectsOf<{ readonly rejects: Rejects }>
  >,
  Protocols
> => {
  type Args = ArgsOf<{ readonly args: Fields }>;
  type E = RejectsOf<{ readonly rejects: Rejects }>;
  type Shape = Open<Args, E>;
  const linked = (definition.rejects?.length ?? 0) > 0;
  const protocols = definition.protocols ?? [];

  class SceneTag extends Context.Service<SceneTag, Shape>()(
    `flow/scene/${id}`
  ) {
    static readonly id = id;
    static readonly argsType = undefined as unknown as Args;
    static readonly world = definition.world;
    static readonly linked = linked;
    static readonly ends = definition.ends;
    static readonly protocols = protocols;
    static readonly layer = linked
      ? undefined
      : Layer.effect(
          SceneTag,
          Effect.succeed({ open: () => Link.alone } as Shape)
        );

    static toLayer<R>(
      make: Effect.Effect<(args: Args) => Link.Target<E>, never, R>
    ) {
      return Layer.effect(
        this,
        Effect.map(make, (open) => ({ open }) as Shape)
      );
    }
  }

  return SceneTag as unknown as Class<Id, Args, E, Shape, Protocols>;
};

/**
 * A scene as the game stores it. Wide on purpose: a scene's service is
 * invariant in its arguments, so the game does not ask every scene to be
 * the same one.
 */
export interface Ref {
  readonly id: string;
  readonly key: string;
  readonly world: Look.World;
  readonly linked: boolean;
  readonly ends: { readonly name: string } | undefined;
  readonly protocols: readonly object[];
  readonly argsType: unknown;
}
