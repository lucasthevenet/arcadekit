/**
 * A canvas that plays arcadekit runs in an Effect UI app, on the stage of a
 * bridge that `Bridge.make` made. It owns its renderer for as long as it
 * lives, a run starts on it and is replaced on it, and with no run it can
 * play a backdrop.
 *
 *   const Screen = Canvas.make("game/Screen", {
 *     bridge: Play,
 *     args: Schema.Struct({ seed: Schema.Number }),
 *     start: ({ seed }) => Driver.start(Catch, { hz: 60 }).pipe(Seed.withSeed(seed)),
 *     layer: (canvas) => Three.layerWebGL({ canvas }),
 *   })
 *
 *   // The view of the component that provides `Play.layer`: the run that
 *   // `model.run` names plays on the canvas.
 *   h.canvas.onMount(Screen.mount({ run: model.run, paused: model.paused }))
 *
 * `start` is any Effect that hands back a run: a solo run, a session
 * connected to its peers, a replay or the game of a test plays where any
 * other does.
 */
import { Mount, Subscription } from "@effect/ui";
import type * as Action from "arcadekit/Action";
import * as Browser from "arcadekit/Browser/Browser";
import type * as Driver from "arcadekit/Driver";
import * as Input from "arcadekit/Input";
import type * as View from "arcadekit/View";
import {
  Cause,
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect";
import type { Scope } from "effect";

import * as Bridge from "./Bridge.ts";

/** A run whose bridge takes `Sends`, or a run with none, which dies when shown. */
type Playable<Sends extends Action.Any> = Driver.Running<
  unknown,
  unknown,
  View.Bridge<Sends> | undefined
>;

/** What making a run of `S` and the run itself fail with: nothing, for no `S`. */
type EndOf<S> =
  S extends Effect.Effect<infer Run, infer E, infer _R>
    ? | E
      | (Run extends Driver.Running<infer _A, infer End, infer _U>
          ? End
          : never)
    : never;

/**
 * What a canvas plays, how it starts a run, and what it gives each run on it.
 *
 * @typeParam Key the key of the bridge it plays on
 * @typeParam P the protocol of the bridge
 * @typeParam A what a run is started with, such as its seed
 * @typeParam S the Effect that makes a run
 * @typeParam B the Effect that makes the backdrop
 * @typeParam ROut what the canvas's layer gives every run, such as its renderer
 *
 * @category Models
 */
export interface Definition<
  Key extends string,
  P extends Bridge.Protocol,
  A extends Schema.Top,
  S,
  B,
  ROut,
  E,
  RIn,
> {
  /** The bridge the runs on the canvas are heard and sent to through. */
  readonly bridge: Bridge.Bridge<Key, P>;
  /**
   * What a run is started with, beside `paused`, such as its seed. A view
   * that mounts the canvas with another value replaces the run with a new
   * one. A run that must start again with the same value is given a count.
   */
  readonly args: A;
  /**
   * Makes the run that `args` names: any Effect that hands back a run, as
   * `Driver.start` does, of a game, of a session connected to its transport,
   * or of a replay. The bridge of its app takes every action of the
   * protocol.
   */
  readonly start: (args: A["Type"]) => S;
  /**
   * What the canvas gives every run on it, made once when the canvas mounts
   * and kept until it goes, such as `Three.layerWebGL({ canvas })`. The runs
   * on one canvas share it.
   */
  readonly layer?: (canvas: HTMLCanvasElement) => Layer.Layer<ROut, E, RIn>;
  /**
   * The devices a run listens to. Defaults to `{ target: canvas }`.
   */
  readonly devices?: (
    canvas: HTMLCanvasElement
  ) => Omit<Browser.Options, "sounds" | "whenHidden">;
  /**
   * Makes the run that plays on the canvas while no run does, such as a
   * title screen's sky, as `start` makes one. The UI reads nothing of it.
   */
  readonly backdrop?: B;
}

/**
 * What `Canvas.make` makes: the mount that plays runs on a canvas, and what
 * the UI reads of a run beside its game.
 *
 * @category Models
 */
export interface Canvas<Key extends string, A, S, B, ROut, E, RIn> {
  /**
   * Plays runs on the canvas for as long as it lives. It makes the canvas's
   * layer once, then plays the run `run` names, paused while `paused`. A new
   * `run` stops the run and starts another on the same canvas, with the same
   * layer. With `run` null, it plays the backdrop, if any.
   *
   * It hands the view why each run ended: the cause of a run that fails or
   * can't start, or of a layer that can't be made, and an empty cause for a
   * run that ends on its own. It goes on with the next run.
   */
  readonly mount: (args: {
    readonly run: A | null;
    readonly paused?: boolean;
  }) => Mount.Issued<
    Cause.Cause<EndOf<S> | EndOf<B> | E>,
    | Bridge.Stage<Key>
    | RIn
    | Exclude<Effect.Services<S> | Effect.Services<B>, ROut | Scope.Scope>,
    HTMLCanvasElement
  >;
  /**
   * The run on the canvas, for a Command of the game's own, such as one that
   * rebinds a control. It waits for a run, and never ends on a stage of
   * `layerOf`, which holds a bridge and no run.
   */
  readonly run: Effect.Effect<Effect.Success<S>, never, Bridge.Stage<Key>>;
  /**
   * What `f` makes of the run that plays now, as a Subscription: what is the
   * run's and not its game's, such as the peers a session waits for. It
   * follows the stage from one run to the next, and sends nothing while
   * there is none, or under `layerOf`.
   */
  readonly follow: <X, M>(
    name: string,
    f: (run: Effect.Success<S>) => Stream.Stream<X>,
    g: (value: X) => M
  ) => Subscription.Subscription<M, Bridge.Stage<Key>>;
}

/**
 * Makes a canvas that plays the runs `definition.start` makes, on the stage
 * of `definition.bridge`.
 *
 *   const Stage = Canvas.make("page/Stage", {
 *     bridge: Play,
 *     args: Schema.Struct({ seed: Schema.Number }),
 *     start: ({ seed }) => Driver.start(Catch, { hz: 60 }).pipe(Seed.withSeed(seed)),
 *     layer: (canvas) => Screen.layer(canvas),
 *   })
 *   h.canvas.onMount(Stage.mount({ run: model.run, paused: model.paused }))
 *
 * **Details**
 *
 * - `start` is any Effect that hands back a run, as `Driver.start` does.
 *   The bridge of its app takes every action of the protocol: a game with
 *   no handler for one doesn't compile. A run whose game lists no
 *   `View.plugin` has no bridge, and ends at once with a defect that names
 *   the canvas.
 * - The canvas owns its layer, such as its renderer, from when it mounts
 *   until it goes. The runs on it share it, so a new run compiles no shader
 *   again.
 * - A run lives from when its `run` is given until the view gives another or
 *   unmounts the canvas. It is stopped, and its app closed, when it goes.
 * - `paused` pauses and resumes the run's driver: no tick runs while it is
 *   paused, and its frame stage goes on drawing. A session's driver pauses
 *   too, and its peers then see this one as away: they wait for it until it
 *   goes on. A co-op pause is an action of the rules, which every peer
 *   applies on the same tick.
 * - A run listens to the devices `devices` gives, the canvas by default.
 *   They are made first, and the canvas's layer is made with them, so a
 *   layer that wraps `Input.Source` wraps the canvas's.
 * - A run follows the display, loads through the files and plays through the
 *   sound that are provided around the UI, as `Browser.runMain` provides the
 *   page's, unless `start` provides its own. A session that plays on while
 *   its tab is hidden provides `Browser.layerDisplay({ whenHidden: "play" })`.
 * - `run` is the run that plays now, for a Command of the game's own, and
 *   `follow` a Subscription of what is the run's and not its game's.
 * - On a stage of `layerOf`, the canvas plays nothing and makes no layer.
 *
 * @category Constructors
 */
export const make = <
  Key extends string,
  P extends Bridge.Protocol,
  A extends Schema.Top,
  S extends Effect.Effect<Playable<Bridge.SendsOf<P>>, unknown, unknown>,
  B extends Effect.Effect<
    Driver.Running<unknown, unknown, unknown>,
    unknown,
    unknown
  > = never,
  ROut = never,
  E = never,
  RIn = never,
>(
  name: string,
  definition: Definition<Key, P, A, S, B, ROut, E, RIn>
): Canvas<Key, A["Type"], S, B, ROut, E, RIn> => {
  const key = Bridge.keyOf(definition.bridge);
  if (key === undefined) {
    throw new Error(
      `The bridge of canvas "${name}" was not made by Bridge.make.`
    );
  }
  const Tag = Bridge.stageOf<Key>(key);
  type Args = { readonly run: A["Type"] | null; readonly paused?: boolean };
  const Args = Schema.Struct({
    run: Schema.NullOr(definition.args),
    paused: Schema.optionalKey(Schema.Boolean),
  });
  const sameRun = Schema.toEquivalence(
    Schema.NullOr(definition.args) as Schema.Schema<unknown>
  );

  const Host = Mount.makeStream(
    name,
    { args: Args },
    (element: HTMLCanvasElement, _: unknown, changes: Stream.Stream<Args>) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const slot = yield* Effect.service(Tag);
          if (slot.fixed) {
            return Stream.empty;
          }
          // The devices first, so that a layer that wraps `Input.Source`
          // wraps the canvas's. The display, the files and the sound are
          // those around the UI.
          const source = Context.get(
            yield* Layer.build(
              Browser.layer({
                ...(definition.devices?.(element) ?? { target: element }),
                sounds: false,
              })
            ),
            Input.Source
          );
          // The canvas's own, for as long as it lives: what every run on it
          // shares.
          const made = yield* Effect.exit(
            Layer.build(definition.layer?.(element) ?? Layer.empty).pipe(
              Effect.provideService(Input.Source, source)
            )
          );
          if (Exit.isFailure(made)) {
            return Stream.make(made.cause as Cause.Cause<unknown>);
          }
          // The layer's own `Input.Source`, if it gives one, over the
          // canvas's.
          const given = Context.merge(
            Context.make(Input.Source, source),
            made.value as Context.Context<never>
          );

          /**
           * Plays one run until it is replaced, and hands why it ended. A
           * run of any Effect is one shape here: what it needs and fails
           * with are `start`'s, which the type of `mount` says.
           */
          const play = <End, X, R>(
            starting: Effect.Effect<
              Driver.Running<unknown, End, unknown>,
              X,
              R
            >,
            shown: boolean
          ): Stream.Stream<
            Cause.Cause<End | X>,
            never,
            Exclude<R, Scope.Scope>
          > =>
            Stream.unwrap(
              Effect.gen(function* () {
                const started = yield* Effect.exit(
                  Effect.provide(starting, given)
                );
                if (Exit.isFailure(started)) {
                  return Stream.succeed<Cause.Cause<End | X>>(started.cause);
                }
                const run = started.value;
                if (shown) {
                  if (run.ui === undefined) {
                    return Stream.succeed<Cause.Cause<End | X>>(
                      Cause.die(
                        new Error(
                          `The run on canvas "${name}" has no bridge: its game lists no View.plugin, so the UI can read nothing of it.`
                        )
                      )
                    );
                  }
                  yield* SubscriptionRef.set(
                    slot.current,
                    Option.some({ ui: run.ui as View.Bridge, run })
                  );
                  yield* Effect.addFinalizer(() =>
                    SubscriptionRef.set(slot.current, Option.none())
                  );
                }
                // The view says whether the run is paused; the run follows.
                yield* Effect.forkScoped(
                  Stream.runForEach(changes, ({ paused }) =>
                    paused === true ? run.pause : run.resume
                  )
                );
                return Stream.fromEffect(
                  Effect.map(
                    Effect.exit(run.join),
                    (ended): Cause.Cause<End | X> =>
                      Exit.isFailure(ended) ? ended.cause : Cause.empty
                  )
                );
              })
            );

          const backdrop = definition.backdrop;
          return changes.pipe(
            Stream.changesWith((a, b) => sameRun(a.run, b.run)),
            Stream.switchMap(({ run }) =>
              run !== null
                ? play(definition.start(run), true)
                : backdrop === undefined
                  ? Stream.empty
                  : play(backdrop, false)
            )
          );
        })
      )
  );

  /** What `f` makes of each run a canvas plays on the stage. */
  const runs = <X>(
    slot: Bridge.Slot,
    f: (run: Effect.Success<S>) => Stream.Stream<X>
  ): Stream.Stream<X> =>
    Bridge.following(slot, ({ run }) =>
      run === undefined ? Stream.empty : f(run as Effect.Success<S>)
    );

  return {
    // The body erases what a run needs and fails with: the definition's
    // types say it.
    mount: (args) =>
      Host(args) as unknown as ReturnType<
        Canvas<Key, A["Type"], S, B, ROut, E, RIn>["mount"]
      >,
    run: Effect.flatMap(Effect.service(Tag), (slot) =>
      Stream.runHead(runs(slot, Stream.succeed)).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.never,
            onSome: Effect.succeed,
          })
        )
      )
    ),
    follow: (subscription, f, g) =>
      Subscription.make(
        subscription,
        Stream.unwrap(
          Effect.map(Effect.service(Tag), (slot) => runs(slot, f))
        ).pipe(Stream.map(g))
      ),
  };
};
