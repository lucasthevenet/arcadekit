/**
 * Plays arcadekit games in an Effect UI app. A canvas that a component draws
 * hosts the runs: it owns its renderer for as long as it lives, a run starts
 * on it and is replaced on it, and with no run it can play a backdrop.
 *
 *   class Screen extends Arcade.Canvas<Screen>()("game/Screen", {
 *     game: Catch,
 *     args: Schema.Struct({ seed: Schema.Number }),
 *     options: ({ seed }) => ({ hz: 60, seed }),
 *     layer: (canvas) => Three.layerWebGL({ canvas }),
 *   }) {}
 *
 *   // The component that owns the canvas, with one per instance.
 *   Component.provide(StageView, Screen.layer, { local: true })
 *   // Its view: the run that `model.run` names plays on the canvas.
 *   h.canvas.onMount(Screen.mount({ run: model.run, paused: model.paused }))
 *   // Its subscriptions and its update.
 *   Screen.view("hud", Hud, (hud) => Msg.ChangedHud(hud), { every: "100 millis" })
 *   Screen.events("ended", Ended, ({ score }) => Msg.Ended({ score }))
 *   $.run(Screen.send(Start))
 *
 * The UI reads a run through Subscriptions and acts on it through Commands,
 * so no DOM callback holds the run, and nothing runs an Effect by hand.
 */
import { Command, Mount, Subscription } from "@effect/ui";
import type { Component } from "@effect/ui";
import type * as Action from "arcadekit/Action";
import type * as App from "arcadekit/App";
import * as Browser from "arcadekit/Browser/Browser";
import * as Driver from "arcadekit/Driver";
import type * as Event from "arcadekit/Event";
import * as Input from "arcadekit/Input";
import type * as Message from "arcadekit/Message";
import type * as Plugin from "arcadekit/Plugin";
import type * as Save from "arcadekit/Save";
import * as Seed from "arcadekit/Seed";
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
import type { Duration, Scope } from "effect";

// --- what a game gives a canvas --------------------------------------------------

/** A game of any type, as `App.define` makes it. */
type AnyGame = App.Game<App.Systems, App.Handlers, App.Plugins>;

/** The actions of a union of handlers. */
type ActionOf<HU> = HU extends Action.AnyHandler ? HU["action"] : never;

/**
 * The actions a run of `G` takes from its UI: every action the game has a
 * handler for.
 *
 * @category Type-level
 */
export type SendsOf<G> =
  G extends App.Game<infer _S, infer H, infer P>
    ? ActionOf<App.AllHandlers<H, P>>
    : never;

/**
 * A run of `G`, as `Driver.start` hands it back, with its bridge.
 *
 * @category Type-level
 */
export type RunOf<G> =
  G extends App.Game<infer S, infer H, infer P>
    ? Driver.Running<
        App.App<App.TickError<S, P>, App.AllHandlers<H, P>>,
        App.TickError<S, P>,
        View.BridgeOf<H, P>
      >
    : never;

/**
 * What a run of `G` ends with when it fails: making its app, or a tick or a
 * frame.
 *
 * @category Type-level
 */
export type ErrorOf<G> =
  G extends App.Game<infer S, infer _H, infer P>
    ? Plugin.ErrorOf<P[number]> | Save.LoadRefused | App.TickError<S, P>
    : never;

/** What a run of `G` needs from outside the canvas, but its scope. */
type NeedsOf<G> =
  G extends App.Game<infer S, infer H, infer P>
    ? Exclude<App.External<S, H, P>, Scope.Scope>
    : never;

/** How a run starts: its driver's options and its app's. */
type RunOptions = Driver.StepOptions &
  App.StartOptions<Save.Save | undefined> & {
    /**
     * The run's seed, given to it with `Seed.withSeed`. With none, the run
     * draws a fresh seed.
     */
    readonly seed?: string | number;
  };

/**
 * What a canvas plays, and what it gives each run on it.
 *
 * @typeParam G the game a run plays
 * @typeParam A what a run is started with, such as its seed
 * @typeParam B the game of the backdrop
 * @typeParam ROut what the canvas's layer gives every run, such as its renderer
 *
 * @category Models
 */
export interface Definition<
  G extends AnyGame,
  A extends Schema.Top,
  B extends AnyGame,
  ROut,
  E,
  RIn,
> {
  /** The game each run plays. It lists `View.plugin`. */
  readonly game: G;
  /**
   * What a run is started with, beside `paused`, such as its seed. A view
   * that mounts the canvas with another value replaces the run with a new
   * one. A run that must start again with the same value is given a count.
   */
  readonly args: A;
  /**
   * A run's options, from what it is started with: `hz`, `save`, and a
   * `seed` that the canvas gives the run with `Seed.withSeed`.
   */
  readonly options: (args: A["Type"]) => RunOptions;
  /**
   * What the canvas gives every run on it, made once when the canvas mounts
   * and kept until it goes, such as `Three.layerWebGL({ canvas })`. The runs
   * on one canvas share it.
   */
  readonly layer?: (canvas: HTMLCanvasElement) => Layer.Layer<ROut, E, RIn>;
  /**
   * The devices a run listens to. Defaults to `{ target: canvas }`. A run
   * follows the page's display, loads through its files and plays through
   * its sound, which `Browser.runMain` provides around the UI: a game that
   * plays from a sheet the page isn't given doesn't compile.
   */
  readonly devices?: (
    canvas: HTMLCanvasElement
  ) => Omit<Browser.Options, "sounds">;
  /**
   * What plays on the canvas while no run does, such as a title screen's sky.
   * It has no bridge: the UI reads nothing of it.
   */
  readonly backdrop?: {
    readonly game: B;
    readonly options: RunOptions;
  };
}

/** Where the run of one component instance is, while its canvas hosts one. */
interface Slot {
  readonly current: SubscriptionRef.SubscriptionRef<
    Option.Option<Driver.Running<unknown, never, unknown>>
  >;
}

/**
 * The service of a canvas, which carries no value of its own: a phantom that
 * names the canvas in a component's requirements.
 *
 * @category Models
 */
export interface Sender<Self> {
  readonly "~@arcadekit/effect-ui/Sender": Self;
}

/**
 * What `Arcade.Canvas` makes: the service of one canvas, which a component
 * provides once per instance, and what its view, subscriptions and update
 * use.
 *
 * @category Models
 */
export interface Canvas<
  Self,
  Key extends string,
  G extends AnyGame,
  A,
  B,
  ROut,
  E,
  RIn,
> extends Context.ServiceClass<Self, Key, Slot> {
  /**
   * The canvas's service: one per component instance,
   * `Component.provide(StageView, Screen.layer, { local: true })`.
   */
  readonly layer: Layer.Layer<Self | Sender<Self>>;
  /**
   * Hosts runs of the game on the canvas for as long as it lives. It makes
   * the canvas's layer once, then plays the run `run` names, paused while
   * `paused`. A new `run` stops the run and starts another on the same
   * canvas, with the same layer. With `run` null, it plays the backdrop, if
   * any.
   *
   * It hands the view the cause of each run that fails, and of a layer that
   * can't be made, and goes on hosting the next run.
   */
  readonly mount: (args: {
    readonly run: A | null;
    readonly paused: boolean;
  }) => Mount.Issued<
    Cause.Cause<ErrorOf<G> | ErrorOf<B> | E>,
    Self | RIn | Exclude<NeedsOf<G> | NeedsOf<B>, ROut>,
    HTMLCanvasElement
  >;
  /**
   * The run on the canvas, for a Command of the game's own, such as one that
   * rebinds a control. It waits for a run.
   */
  readonly run: Effect.Effect<RunOf<G>, never, Self>;
  /**
   * A view of the run, as a Subscription: its value now, then each new
   * value, as messages. With `every`, at most one a period, the latest: a
   * HUD that changes each frame is read a few times a second. It follows the
   * canvas from one run to the next, and sends nothing while there is none.
   */
  readonly view: <V, M>(
    name: string,
    view: View.View<V>,
    f: (value: V) => M,
    options?: { readonly every?: Duration.Input }
  ) => Subscription.Subscription<M, Self>;
  /**
   * The events or the messages of the run, as a Subscription: each one once,
   * as a UI message, in the frame after the tick that emitted it. It follows
   * the canvas from one run to the next.
   */
  readonly events: <P, M>(
    name: string,
    event: Event.Event<P> | Message.Message<P>,
    f: (payload: P) => M
  ) => Subscription.Subscription<M, Self>;
  /**
   * Sends an action to the run, as a Command whose args are the action's
   * name and payload. It waits for a run. It sends nothing back, and dies
   * on a payload the action's schema refuses: the type checks its shape,
   * and the UI checks the rest before it sends.
   */
  readonly send: <D extends SendsOf<G>>(
    action: D,
    ...payload: Action.PayloadArgument<PayloadOf<D>>
  ) => Command.Issued<Component.Noop, Sender<Self>, Component.Noop, "Effect">;
}

type PayloadOf<D> = D extends Action.Action<string, infer P> ? P : never;

/** The bridge of a run, seen by name, for what the Command's args say. */
interface Sending {
  readonly send: (
    action: Action.Any,
    payload: unknown
  ) => Effect.Effect<void, Action.InvalidPayload>;
}

/**
 * Keeps a stream's latest value, handed at most once every `every`: the
 * first at once, then the latest after each period.
 */
const atMost =
  (every: Duration.Input) =>
  <A, E, R>(self: Stream.Stream<A, E, R>): Stream.Stream<A, E, R> =>
    // One at a time: the next is read once the period has passed, and the
    // source keeps only its latest meanwhile.
    Stream.flatMap(self, (value) =>
      Stream.concat(
        Stream.make(value),
        Stream.drain(Stream.fromEffect(Effect.sleep(every)))
      )
    );

/**
 * Makes the service of a canvas that plays `definition.game`.
 *
 *   class Screen extends Arcade.Canvas<Screen>()("game/Screen", {
 *     game: Catch,
 *     args: Schema.Struct({ seed: Schema.Number }),
 *     options: ({ seed }) => ({ hz: 60, seed }),
 *   }) {}
 *
 * **Details**
 *
 * - The canvas owns its layer, such as its renderer, from when it mounts
 *   until it goes. The runs on it share it, so a new run compiles no shader
 *   again.
 * - A run lives from when its `run` is given until the view gives another or
 *   unmounts the canvas. It is stopped, and its app closed, when it goes.
 * - `paused` pauses and resumes the run: no tick runs while it is paused,
 *   and its frame stage goes on drawing.
 * - A run listens to the devices `devices` gives, the canvas by default,
 *   and plays through the page's sound.
 * - A view or an event Subscription and `send` follow the canvas: they reach
 *   the run that plays now. `send` and `run` wait for one.
 *
 * @category Constructors
 */
export const Canvas =
  <Self>() =>
  <
    const Key extends string,
    G extends AnyGame,
    A extends Schema.Top,
    B extends AnyGame = never,
    ROut = never,
    E = never,
    RIn = never,
  >(
    key: Key,
    definition: Definition<G, A, B, ROut, E, RIn>
  ): Canvas<Self, Key, G, A["Type"], B, ROut, E, RIn> => {
    const Tag = Context.Service<Self, Slot>()(key);

    /** The run now, once there is one. */
    const awaitRun = (slot: Slot): Effect.Effect<RunOf<G>> =>
      SubscriptionRef.changes(slot.current).pipe(
        Stream.filter(Option.isSome),
        Stream.runHead,
        Effect.flatMap((found) =>
          Option.isSome(found)
            ? Effect.succeed(found.value.value as unknown as RunOf<G>)
            : Effect.never
        )
      );

    /** What `f` makes of each run, from one run to the next. */
    const follow = <X>(
      f: (run: RunOf<G>) => Stream.Stream<X>
    ): Stream.Stream<X, never, Self> =>
      Stream.unwrap(
        Effect.map(Effect.service(Tag), (slot) =>
          SubscriptionRef.changes(slot.current).pipe(
            Stream.switchMap((current) =>
              Option.isSome(current)
                ? f(current.value as unknown as RunOf<G>)
                : Stream.empty
            )
          )
        )
      );

    // The actions `send` was given, by name: a Command's args are data, so
    // the message log and a story read `{ action: "game/Start" }`.
    const actions = new Map<string, Action.Any>();

    const Send = Command.Service<Sender<Self>>()(`${key}/Send`, {
      args: { action: Schema.String, payload: Schema.Unknown },
    });
    const sendLayer = Send.toLayer(
      Effect.map(
        Effect.service(Tag),
        (slot) =>
          ({
            action,
            payload,
          }: {
            readonly action: string;
            readonly payload: unknown;
          }) =>
            Effect.flatMap(awaitRun(slot), (run) =>
              Effect.orDie(
                (run.ui as unknown as Sending).send(
                  actions.get(action)!,
                  payload
                )
              )
            )
      )
    );

    const slotLayer = Layer.effect(
      Tag,
      Effect.map(
        SubscriptionRef.make<
          Option.Option<Driver.Running<unknown, never, unknown>>
        >(Option.none()),
        (current) => ({ current })
      )
    );

    const Args = Schema.Struct({
      run: Schema.NullOr(definition.args),
      paused: Schema.Boolean,
    });
    const sameRun = Schema.toEquivalence(
      Schema.NullOr(definition.args) as Schema.Schema<unknown>
    );

    type Args = { readonly run: A["Type"] | null; readonly paused: boolean };

    const Host = Mount.makeStream(
      `${key}/Host`,
      { args: Args },
      (canvas: HTMLCanvasElement, _: unknown, changes: Stream.Stream<Args>) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const slot = yield* Effect.service(Tag);
            // The canvas's own, for as long as it lives: what every run on
            // it shares.
            const made = yield* Effect.exit(
              Layer.build(definition.layer?.(canvas) ?? Layer.empty)
            );
            if (Exit.isFailure(made)) {
              return Stream.make(
                made.cause as Cause.Cause<E | Save.LoadRefused>
              );
            }
            const context = made.value;
            // The devices its runs listen to. The display, the files and the
            // sound are the page's, from around the UI.
            const source = Context.get(
              yield* Layer.build(
                Browser.layer({
                  ...(definition.devices?.(canvas) ?? { target: canvas }),
                  sounds: false,
                })
              ),
              Input.Source
            );

            /**
             * Plays one run until it is replaced, and hands why it failed.
             * A run of any game is one shape here: what it needs and fails
             * with are the game's, which the type of `mount` says.
             */
            const play = (
              game: AnyGame,
              options: RunOptions,
              shown: boolean
            ): Stream.Stream<Cause.Cause<Save.LoadRefused>> =>
              Stream.unwrap(
                Effect.gen(function* () {
                  const { seed, ...start } = options;
                  const making = Driver.start(game as App.Game, start);
                  const started = yield* Effect.exit(
                    (seed === undefined
                      ? making
                      : making.pipe(Seed.withSeed(seed))
                    ).pipe(
                      Effect.provide(context as Context.Context<never>),
                      Effect.provideService(Input.Source, source)
                    )
                  );
                  if (Exit.isFailure(started)) {
                    return Stream.make(started.cause);
                  }
                  const run = started.value;
                  if (shown) {
                    yield* SubscriptionRef.set(slot.current, Option.some(run));
                    yield* Effect.addFinalizer(() =>
                      SubscriptionRef.set(slot.current, Option.none())
                    );
                  }
                  // The view says whether the run is paused; the run follows.
                  yield* Effect.forkScoped(
                    Stream.runForEach(changes, ({ paused }) =>
                      paused ? run.pause : run.resume
                    )
                  );
                  return Stream.fromEffect(
                    Effect.map(Effect.exit(run.join), (ended) =>
                      Exit.isFailure(ended) ? ended.cause : Cause.empty
                    )
                  );
                })
              );

            return changes.pipe(
              Stream.changesWith((a, b) => sameRun(a.run, b.run)),
              Stream.switchMap(({ run }) =>
                run !== null
                  ? play(definition.game, definition.options(run), true)
                  : definition.backdrop === undefined
                    ? Stream.empty
                    : play(
                        definition.backdrop.game,
                        definition.backdrop.options,
                        false
                      )
              )
            );
          })
        )
    );

    const members: Pick<
      Canvas<Self, Key, G, A["Type"], B, ROut, E, RIn>,
      "layer" | "mount" | "run" | "view" | "events" | "send"
    > = {
      layer: sendLayer.pipe(Layer.provideMerge(slotLayer)),
      // The body erases what a run needs and fails with: the definition's
      // types say it.
      mount: (args: Args) =>
        Host(args) as unknown as Mount.Issued<
          Cause.Cause<ErrorOf<G> | ErrorOf<B> | E>,
          Self | RIn | Exclude<NeedsOf<G> | NeedsOf<B>, ROut>,
          HTMLCanvasElement
        >,
      run: Effect.flatMap(Effect.service(Tag), awaitRun),
      view: <V, M>(
        name: string,
        view: View.View<V>,
        f: (value: V) => M,
        options?: { readonly every?: Duration.Input }
      ) => {
        const every = options?.every;
        return Subscription.make(
          name,
          follow((run) => {
            const values = (run.ui as View.Bridge).changes(view);
            // Next to the source, which keeps only its latest while the
            // period runs.
            return every === undefined ? values : atMost(every)(values);
          }).pipe(Stream.map(f))
        );
      },
      events: <P, M>(
        name: string,
        event: Event.Event<P> | Message.Message<P>,
        f: (payload: P) => M
      ) =>
        Subscription.make(
          name,
          follow((run) => (run.ui as View.Bridge).events(event)).pipe(
            Stream.map(f)
          )
        ),
      send: (action: Action.Any, ...payload: [unknown?]) => {
        actions.set(action.name, action);
        return Send.make({ action: action.name, payload: payload[0] });
      },
    };
    // The canvas is its service, which a class extends, with its members
    // beside it.
    return Object.assign(Tag, members) as Canvas<
      Self,
      Key,
      G,
      A["Type"],
      B,
      ROut,
      E,
      RIn
    >;
  };
