/* oxlint-disable effecttsgo/any-unknown-in-error-context, effecttsgo/service-not-as-class -- a throwaway prototype: its runner erases what a scene needs and fails with, which the signatures say. */
// THROWAWAY PROTOTYPE: see README.md.
/**
 * A canvas that plays the scenes of a game. A page's Model names a scene, and
 * the canvas plays it. Each bridge reads the scene on top that speaks its
 * protocol.
 *
 *   const Stage = SceneCanvas.make("game/Stage", {
 *     scenes: [Title, Solo, Own],
 *     layer: (canvas) => Three.layerWebGL({ canvas }),
 *   })
 *   h.canvas.onMount(Stage.mount({ scene: model.scene, key: model.runs }))
 */
import { Mount, Subscription } from "@effect/ui";
import * as Browser from "arcadekit/Browser/Browser";
import * as Input from "arcadekit/Input";
import type * as View from "arcadekit/View";
import {
  Context,
  Data,
  Effect,
  Exit,
  Layer,
  Option,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect";
import type { Scope } from "effect";

import * as Bridge from "../../src/Bridge.ts";
import type * as Protocol from "./protocol.ts";
import * as Scene from "./scene.ts";

/** The service of a canvas: the scenes that play on it. */
export interface Stage<Name extends string> {
  readonly "~proto/SceneCanvas/Stage": Name;
}

interface Stack {
  /** The scenes that play, the one on top last. */
  readonly playing: SubscriptionRef.SubscriptionRef<
    ReadonlyArray<Scene.AnyPlaying>
  >;
}

/** What `within` fails with when its scene does not play. */
export class NotPlaying extends Data.TaggedError("NotPlaying")<{
  readonly scene: string;
}> {}

/** A scene the page named began to play. */
export type Started<S> = S extends Scene.Any
  ? { readonly _tag: "Started"; readonly scene: Scene.NameOf<S> }
  : never;

/** A scene the page named ended, with its result or why it failed. */
export type Ended<S, E> = S extends Scene.Any
  ? {
      readonly _tag: "Ended";
      readonly scene: Scene.NameOf<S>;
      readonly exit: Exit.Exit<Scene.ResultOf<S>, Scene.ErrorOf<S> | E>;
    }
  : never;

/** The stages of the bridges of the protocols that scenes speak. */
type StagesOf<S> =
  Scene.ProtocolsOf<S> extends infer P
    ? P extends Protocol.Any
      ? Bridge.Stage<Protocol.KeyOf<P>>
      : never
    : never;

export interface SceneCanvas<
  Name extends string,
  Ss extends ReadonlyArray<Scene.Any>,
  ROut,
  E,
  RIn,
> {
  /** What a Model holds to name a scene: the union of the scenes' schemas. */
  readonly Scene: Schema.Union<{
    readonly [K in keyof Ss]: Ss[K]["schema"];
  }>;
  /** The canvas's service, which `follow` and `within` read. */
  readonly layer: Layer.Layer<Stage<Name>>;
  /**
   * Plays the scene `scene` names, paused while `paused`. Another scene, or
   * another `key`, stops the scene that plays, and then starts the next.
   */
  readonly mount: (args: {
    readonly scene: Scene.NamedOf<Ss[number]> | null;
    readonly key?: string | number;
    readonly paused?: boolean;
  }) => Mount.Issued<
    Started<Ss[number]> | Ended<Ss[number], E>,
    | StagesOf<Ss[number]>
    | RIn
    | Exclude<Scene.ServicesOf<Ss[number]>, ROut | Scope.Scope>,
    HTMLCanvasElement
  >;
  /** What `f` makes of `scene` while it plays, covered or not. */
  readonly follow: <S extends Ss[number], X, M>(
    scene: S,
    f: (run: Scene.RunOf<S>, args: Scene.ArgsOf<S>) => Stream.Stream<X>,
    g: (value: X) => M
  ) => Subscription.Subscription<M, Stage<Name>>;
  /** Runs `f` on `scene` if it plays now, covered or not. */
  readonly within: <S extends Ss[number], A, E2, R>(
    scene: S,
    f: (run: Scene.RunOf<S>, args: Scene.ArgsOf<S>) => Effect.Effect<A, E2, R>
  ) => Effect.Effect<A, E2 | NotPlaying, R | Stage<Name>>;
}

export const make = <
  const Name extends string,
  const Ss extends ReadonlyArray<Scene.Any>,
  ROut = never,
  E = never,
  RIn = never,
>(
  name: Name,
  definition: {
    readonly scenes: Ss;
    readonly layer?: (canvas: HTMLCanvasElement) => Layer.Layer<ROut, E, RIn>;
    readonly devices?: (
      canvas: HTMLCanvasElement
    ) => Omit<Browser.Options, "sounds" | "whenHidden">;
  }
): SceneCanvas<Name, Ss, ROut, E, RIn> => {
  const Tag = Context.Service<Stage<Name>, Stack>(`${name}/Stage`);
  const byName = new Map(definition.scenes.map((scene) => [scene.name, scene]));
  if (byName.size !== definition.scenes.length) {
    throw new Error(`Two scenes of canvas "${name}" have one name.`);
  }
  const keys = new Set(
    definition.scenes.flatMap((scene) => scene.protocols.map(({ key }) => key))
  );
  const Named = Schema.Union(
    definition.scenes.map((scene) => scene.schema)
  ) as unknown as SceneCanvas<Name, Ss, ROut, E, RIn>["Scene"];
  type Args = {
    readonly scene: { readonly _tag: string } | null;
    readonly key?: string | number;
    readonly paused?: boolean;
  };
  const Args = Schema.Struct({
    scene: Schema.NullOr(Named as Schema.Schema<{ readonly _tag: string }>),
    key: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number])),
    paused: Schema.optionalKey(Schema.Boolean),
  });
  const sameScene = Schema.toEquivalence(
    Schema.NullOr(Named) as Schema.Schema<unknown>
  );
  type Told = {
    readonly _tag: "Started" | "Ended";
    readonly scene: string;
    readonly exit?: Exit.Exit<unknown, unknown>;
  };

  const Host = Mount.makeStream(
    name,
    { args: Args },
    (element: HTMLCanvasElement, _: unknown, changes: Stream.Stream<Args>) =>
      Stream.unwrap(
        Effect.gen(function* () {
          // The stage of each protocol's bridge, where the component that
          // mounts the canvas provides it.
          const slots = new Map<string, Bridge.Slot>();
          for (const key of keys) {
            const slot = yield* Effect.serviceOption(Bridge.stageOf(key));
            if (Option.isSome(slot)) {
              if (slot.value.fixed) {
                return Stream.empty;
              }
              slots.set(key, slot.value);
            }
          }
          // The canvas's own stage, if the component provides it.
          const stage = yield* Effect.serviceOption(Tag);
          const playing = Option.isSome(stage)
            ? stage.value.playing
            : yield* SubscriptionRef.make<ReadonlyArray<Scene.AnyPlaying>>([]);

          const source = Context.get(
            yield* Layer.build(
              Browser.layer({
                ...(definition.devices?.(element) ?? { target: element }),
                sounds: false,
              })
            ),
            Input.Source
          );
          const made = yield* Effect.exit(
            Layer.build(definition.layer?.(element) ?? Layer.empty).pipe(
              Effect.provideService(Input.Source, source)
            )
          );
          if (Exit.isFailure(made)) {
            // Prototype: a layer that can't be made ends the canvas.
            return Stream.die(made.cause);
          }
          const given = Context.merge(
            Context.make(Input.Source, source),
            made.value as Context.Context<never>
          );

          let paused = false;
          /** Each bridge reads the scene on top that speaks its protocol. */
          const show = Effect.fnUntraced(function* (
            stack: ReadonlyArray<Scene.AnyPlaying>
          ) {
            for (const [key, slot] of slots) {
              const top = stack.findLast(({ scene }) =>
                scene.protocols.some((protocol) => protocol.key === key)
              );
              const shown = yield* SubscriptionRef.get(slot.current);
              if (
                (top === undefined && Option.isNone(shown)) ||
                (Option.isSome(shown) && shown.value.run === top?.run)
              ) {
                continue;
              }
              yield* SubscriptionRef.set(
                slot.current,
                top === undefined
                  ? Option.none()
                  : Option.some({ ui: top.run.ui as View.Bridge, run: top.run })
              );
            }
            // The view pauses the scene on top: the one its player plays.
            const top = stack.at(-1);
            if (top !== undefined) {
              yield* paused ? top.run.pause : top.run.resume;
            }
          });
          const watcher: Scene.Watcher = {
            began: (scene) =>
              Effect.flatMap(
                SubscriptionRef.updateAndGet(playing, (stack) => [
                  ...stack,
                  scene,
                ]),
                show
              ),
            ended: (scene) =>
              Effect.flatMap(
                SubscriptionRef.updateAndGet(playing, (stack) =>
                  stack.filter((other) => other !== scene)
                ),
                show
              ),
          };

          const play = ({
            _tag,
            ...args
          }: {
            readonly _tag: string;
          }): Stream.Stream<Told> =>
            Stream.unwrap(
              Effect.gen(function* () {
                const scene = byName.get(_tag)! as unknown as Scene.Scene<
                  string,
                  {},
                  Scene.AnyRun,
                  unknown,
                  unknown,
                  never,
                  []
                >;
                const started = yield* Effect.exit(
                  Scene.start(scene, args).pipe(
                    Effect.provideService(Scene.Watching, watcher),
                    Effect.provide(given)
                  )
                );
                if (Exit.isFailure(started)) {
                  return Stream.succeed<Told>({
                    _tag: "Ended",
                    scene: _tag,
                    exit: started,
                  });
                }
                yield* Effect.forkScoped(
                  Stream.runForEach(changes, (next) => {
                    paused = next.paused === true;
                    return Effect.flatMap(SubscriptionRef.get(playing), show);
                  })
                );
                return Stream.concat(
                  Stream.succeed<Told>({ _tag: "Started", scene: _tag }),
                  Stream.fromEffect(
                    Effect.map(
                      Effect.exit(started.value.result),
                      (exit): Told => ({ _tag: "Ended", scene: _tag, exit })
                    )
                  )
                );
              })
            );

          return changes.pipe(
            Stream.changesWith(
              (a, b) => a.key === b.key && sameScene(a.scene, b.scene)
            ),
            // The scene that plays is stopped, and its app closed, before
            // the next one starts.
            Stream.switchMap(({ scene }) =>
              scene === null ? Stream.empty : play(scene)
            )
          );
        })
      )
  );

  /** `scene` while it plays, covered or not. */
  const found = (
    stack: ReadonlyArray<Scene.AnyPlaying>,
    scene: Scene.Any
  ): Scene.AnyPlaying | undefined =>
    stack.find((playing) => playing.scene === scene);

  return {
    Scene: Named,
    layer: Layer.effect(
      Tag,
      Effect.map(
        SubscriptionRef.make<ReadonlyArray<Scene.AnyPlaying>>([]),
        (playing) => ({ playing })
      )
    ),
    mount: (args) =>
      Host(args) as unknown as ReturnType<
        SceneCanvas<Name, Ss, ROut, E, RIn>["mount"]
      >,
    follow: (scene, f, g) =>
      Subscription.make(
        `${name}/${scene.name}`,
        Stream.unwrap(
          Effect.map(Effect.service(Tag), ({ playing }) =>
            SubscriptionRef.changes(playing).pipe(
              Stream.map((stack) => found(stack, scene)),
              Stream.changes,
              Stream.switchMap((playing) =>
                playing === undefined
                  ? Stream.empty
                  : f(playing.run as never, playing.args as never)
              )
            )
          )
        ).pipe(Stream.map(g))
      ),
    within: <S extends Ss[number], A, E2, R>(
      scene: S,
      f: (run: Scene.RunOf<S>, args: Scene.ArgsOf<S>) => Effect.Effect<A, E2, R>
    ) =>
      Effect.flatMap(Effect.service(Tag), ({ playing }) =>
        Effect.flatMap(
          SubscriptionRef.get(playing),
          (stack): Effect.Effect<A, E2 | NotPlaying, R> => {
            const here = found(stack, scene);
            return here === undefined
              ? Effect.fail(new NotPlaying({ scene: scene.name }))
              : f(here.run as never, here.args as never);
          }
        )
      ),
  };
};
