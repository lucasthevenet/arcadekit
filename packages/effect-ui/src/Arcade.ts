/**
 * Plays arcadekit games in an Effect UI app. A bridge is what the UI and the
 * game share, as Effect UI services: the views the UI watches, the events it
 * hears and the actions it sends. A canvas that a component draws plays runs
 * on the bridge's stage: it owns its renderer for as long as it lives, a run
 * starts on it and is replaced on it, and with no run it can play a backdrop.
 *
 *   const Play = Arcade.make("game/Play", { Hud, Ended, Start })
 *   const Screen = Arcade.canvas("game/Screen", {
 *     bridge: Play,
 *     args: Schema.Struct({ seed: Schema.Number }),
 *     start: ({ seed }) => Driver.start(Catch, { hz: 60 }).pipe(Seed.withSeed(seed)),
 *     layer: (canvas) => Three.layerWebGL({ canvas }),
 *   })
 *
 *   // The component that owns the canvas, with one stage per instance.
 *   Component.provide(StageView, Play.layer, { local: true })
 *   // Its view: the run that `model.run` names plays on the canvas.
 *   h.canvas.onMount(Screen.mount({ run: model.run, paused: model.paused }))
 *   // Its subscriptions and its update.
 *   Play.Hud.watch((hud) => Msg.ChangedHud(hud), { every: "100 millis" })
 *   Play.Ended.on(({ score }) => Msg.Ended({ score }))
 *   $.run(Play.Start.make())
 *   // Or a view in its `queries`, read in its view with nothing in the Model.
 *   queries: { hud: Play.Hud.query() }
 *
 * The UI reads a run through Subscriptions and queries, and acts on it through
 * Commands, so no DOM callback holds the run, and nothing runs an Effect by
 * hand. The bridge names no game: a solo run, a session connected to its
 * peers, a replay or the game of a test plays where any other does.
 */
import { Command, Mount, Query, Subscription } from "@effect/ui";
import type { Component } from "@effect/ui";
import type * as Action from "arcadekit/Action";
import * as Browser from "arcadekit/Browser/Browser";
import type * as Driver from "arcadekit/Driver";
import type * as Event from "arcadekit/Event";
import * as Input from "arcadekit/Input";
import type * as Signal from "arcadekit/Signal";
import type * as View from "arcadekit/View";
import {
  Cause,
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect";
import type { Scope } from "effect";

declare const Types: unique symbol;

// --- the bridge ---------------------------------------------------------------------

/**
 * What the UI and the game share, by the names the UI calls them: views,
 * events, signals and actions.
 *
 * @category Models
 */
export interface Protocol {
  readonly [name: string]:
    | View.View<unknown>
    | Event.Event<unknown>
    | Signal.Signal<unknown>
    | Action.Any;
}

/**
 * The actions of a protocol, which the bridge of every run it plays takes.
 *
 * @category Type-level
 */
export type SendsOf<P extends Protocol> = Extract<P[keyof P], Action.Any>;

/**
 * The service of a bridge, which carries no value of its own: a phantom that
 * names the bridge in a component's requirements.
 *
 * @category Models
 */
export interface Stage<Key extends string> {
  readonly "~@arcadekit/effect-ui/Stage": Key;
}

/** The args of a view's query: its period in milliseconds, when it has one. */
const Reading = Schema.Struct({ every: Schema.optionalKey(Schema.Number) });

/**
 * A view as an entry of a component's `queries`: a stream query of Effect UI,
 * and its args.
 *
 * @category Models
 */
export interface ViewQuery<Key extends string, V> {
  readonly query: Query.StreamService<
    Stage<Key>,
    string,
    typeof Reading,
    Schema.Codec<V>,
    Schema.Never
  >;
  readonly args: () => (typeof Reading)["Type"];
}

/**
 * A view of the protocol, on the bridge.
 *
 * @category Models
 */
export interface ViewEntry<Key extends string, V> {
  /**
   * The view as an entry of a component's `queries`: the component's view
   * reads the value, and its Model keeps none of it.
   *
   *   queries: { hud: Play.Hud.query({ every: "100 millis" }) }
   *   view: (h) => AsyncResult.match(h.queries.hud, { ... })
   *
   * The value is the view's initial one while no run plays. With `every`, at
   * most one value a period, the latest.
   */
  readonly query: (options?: {
    readonly every?: Duration.Input;
  }) => ViewQuery<Key, V>;
  /**
   * The view as a Subscription: its value now, then each new value, as
   * messages. With `every`, at most one a period, the latest: a HUD that
   * changes each frame is read a few times a second.
   */
  readonly watch: <M>(
    f: (value: V) => M,
    options?: { readonly every?: Duration.Input }
  ) => Subscription.Subscription<M, Stage<Key>>;
}

/**
 * An event or a signal of the protocol, on the bridge.
 *
 * @category Models
 */
export interface EventEntry<Key extends string, X> {
  /**
   * Each one as a Subscription: once, as a message, in the frame after the
   * tick that emitted it.
   */
  readonly on: <M>(
    f: (payload: X) => M
  ) => Subscription.Subscription<M, Stage<Key>>;
}

/**
 * An action of the protocol, on the bridge.
 *
 * @category Models
 */
export interface ActionEntry<Key extends string, X, E> {
  /**
   * Sends the action, with its payload, as a Command. It waits for a run. It
   * sends nothing back, and dies on a payload the action's schema refuses:
   * the type checks its shape, and the UI checks the rest before it sends.
   */
  readonly make: (
    ...payload: Action.PayloadArgument<X>
  ) => Command.Issued<Component.Noop, Stage<Key>, Component.Noop, "Effect">;
  /**
   * Each refusal of the action by its handler as a Subscription: the payload,
   * the error and who sent it, as a message.
   */
  readonly rejected: <M>(
    f: (refused: Action.Refused<X, E>) => M
  ) => Subscription.Subscription<M, Stage<Key>>;
}

/** What the bridge has for an entry of its protocol. */
type EntryOf<Key extends string, T> =
  T extends Event.Event<infer X>
    ? EventEntry<Key, X>
    : T extends Signal.Signal<infer X>
      ? EventEntry<Key, X>
      : T extends Action.Action<string, infer X, infer E>
        ? ActionEntry<Key, X, E>
        : T extends View.View<infer V>
          ? ViewEntry<Key, V>
          : never;

/**
 * What `Arcade.make` makes: a member for each entry of the protocol, by its
 * name, and the stage's service.
 *
 * @category Models
 */
export type Bridge<Key extends string, P extends Protocol> = {
  readonly [K in keyof P]: EntryOf<Key, P[K]>;
} & {
  /**
   * The stage's service: one per component instance,
   * `Component.provide(PageView, Play.layer, { local: true })`.
   */
  readonly layer: Layer.Layer<Stage<Key>>;
  /**
   * The stage's service over a bridge a test holds, such as the one
   * `Test.make` hands back. A canvas mounted on it plays nothing.
   */
  readonly layerOf: (ui: View.Bridge<SendsOf<P>>) => Layer.Layer<Stage<Key>>;
  /** @internal Holds no value. It carries the bridge's types. */
  readonly [Types]?: { readonly key: Key; readonly protocol: P };
};

/** The members a bridge has of its own, which no entry is named. */
type Reserved = "layer" | "layerOf";

/** A protocol, with an error in place of each entry named as a member of the bridge. */
type Unreserved<P> = {
  readonly [
    K in Extract<keyof P, Reserved>
  ]: `The bridge's own member is named ${K}: give the entry another name.`;
};

/** A run on the stage: its bridge, and the run, when a canvas plays it. */
interface Shown {
  readonly ui: View.Bridge;
  readonly run: Driver.Running<unknown, unknown, unknown> | undefined;
}

/** The stage of one component instance. */
interface Slot {
  /** The run that plays now, once there is one. */
  readonly current: SubscriptionRef.SubscriptionRef<Option.Option<Shown>>;
  /** Whether a test gave the stage its bridge, so no canvas plays on it. */
  readonly fixed: boolean;
}

/** The key of each bridge, whose stage its canvases play on. */
const keys = new WeakMap<object, string>();

/** The service of a bridge's stage, by the bridge's key. */
const stageOf = <Key extends string>(key: string) =>
  Context.Service<Stage<Key>, Slot>(`${key}/Stage`);

/** The run on the stage now, once there is one. */
const playing = (slot: Slot): Effect.Effect<Shown> =>
  SubscriptionRef.changes(slot.current).pipe(
    Stream.filter(Option.isSome),
    Stream.runHead,
    Effect.flatMap((found) =>
      Option.isSome(found) ? Effect.succeed(found.value.value) : Effect.never
    )
  );

/** What `f` makes of each run on the stage, from one run to the next. */
const following = <X>(
  slot: Slot,
  f: (shown: Shown) => Stream.Stream<X>
): Stream.Stream<X> =>
  SubscriptionRef.changes(slot.current).pipe(
    Stream.switchMap((current) =>
      Option.isSome(current) ? f(current.value) : Stream.empty
    )
  );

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
 * Makes the bridge of a protocol: what the UI and the game share, as Effect
 * UI services, by the names the UI calls them.
 *
 *   const Play = Arcade.make("page/Play", { Menu, Hud, Caught, Start, Quit })
 *   Play.Hud.watch((hud) => Msg.ChangedHud(hud), { every: "100 millis" })
 *   queries: { hud: Play.Hud.query({ every: "100 millis" }) }
 *   Play.Caught.on(({ stars }) => Msg.Caught({ stars }))
 *   Play.Start.make()
 *   Play.Start.rejected(({ error }) => Msg.Refused({ reason: error._tag }))
 *
 * Each entry of the protocol is a view, an event, a signal or an action, and
 * the bridge has a member of the same name for it: `watch` and `query` for a
 * view, `on` for an event or a signal, and `make` and `rejected` for an
 * action.
 *
 * **Details**
 *
 * - The bridge names no game and no run. A canvas whose definition names it
 *   plays runs on its stage, and its Subscriptions and Commands reach the run
 *   that plays now, from one run to the next. While no run plays, the
 *   Subscriptions send nothing, a view's query holds its initial value, and
 *   `make` waits.
 * - `layer` is the stage's service, one per component instance. `layerOf`
 *   is the same over a bridge a test holds, such as the one `Test.make`
 *   hands back: a canvas mounted on it plays nothing and makes no layer, and
 *   a page's own component reads and acts on the test's game.
 * - A Subscription's key is the bridge's key and the entry's name, such as
 *   `page/Play/Hud`, and `rejected`'s ends in `/rejected`. A component
 *   watches a view once.
 * - No entry is named `layer` or `layerOf`, the names of the bridge's own
 *   members: the compiler refuses it.
 *
 * **Gotchas**
 *
 * - A view's query is one entry of the cache of a mounted root, for each
 *   `every`. Two stages of the bridge that are mounted side by side in one
 *   root read the same entry, the stage of the component that read it first.
 *   `watch` reads each component's own stage.
 *
 * @category Constructors
 */
export const make = <const Key extends string, const P extends Protocol>(
  key: Key,
  protocol: P & Unreserved<P>
): Bridge<Key, P> => {
  const Tag = stageOf<Key>(key);
  const follow = <X>(
    f: (shown: Shown) => Stream.Stream<X>
  ): Stream.Stream<X, never, Stage<Key>> =>
    Stream.unwrap(
      Effect.map(Effect.service(Tag), (slot) => following(slot, f))
    );

  // The actions the protocol sends, by name: a Command's args are data, so
  // the message log and a story read `{ action: "game/Start" }`.
  const actions = new Map<string, Action.Any>();
  const Send = Command.Service<Stage<Key>>()(`${key}/Send`, {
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
          Effect.flatMap(playing(slot), ({ ui }) =>
            Effect.orDie(
              (ui as View.Bridge<Action.Any>).send(
                actions.get(action)!,
                payload
              )
            )
          )
    )
  );
  const queryLayers: Layer.Layer<Stage<Key>, never, Stage<Key>>[] = [];
  const stageWith = (first: Option.Option<Shown>): Layer.Layer<Stage<Key>> =>
    Layer.mergeAll(sendLayer, ...queryLayers).pipe(
      Layer.provideMerge(
        Layer.effect(
          Tag,
          Effect.map(SubscriptionRef.make(first), (current) => ({
            current,
            fixed: Option.isSome(first),
          }))
        )
      )
    );

  const entries: Record<string, unknown> = {};
  for (const [name, entry] of Object.entries(protocol)) {
    if ("kind" in entry) {
      entries[name] = {
        on: <M>(f: (payload: unknown) => M) =>
          Subscription.make(
            `${key}/${name}`,
            follow((shown) => shown.ui.events(entry)).pipe(Stream.map(f))
          ),
      };
    } else if ("rejected" in entry) {
      actions.set(entry.name, entry);
      entries[name] = {
        make: (...payload: [unknown?]) =>
          Send.make({ action: entry.name, payload: payload[0] }),
        rejected: <M>(f: (refused: Action.Refused<unknown, unknown>) => M) =>
          Subscription.make(
            `${key}/${name}/rejected`,
            follow((shown) => shown.ui.events(entry.rejected)).pipe(
              Stream.map(f)
            )
          ),
      };
    } else {
      // Next to the source, which keeps only its latest while a period runs.
      const read = (shown: Shown, every: Duration.Input | undefined) =>
        every === undefined
          ? shown.ui.changes(entry)
          : atMost(every)(shown.ui.changes(entry));
      const Reads = Query.StreamService<Stage<Key>>()(`${key}/${name}/query`, {
        args: Reading,
        success: Schema.Unknown,
        // A view is computed while it is read, and only then.
        idleTimeToLive: 0,
      });
      queryLayers.push(
        Reads.toLayer(
          Effect.map(
            Effect.service(Tag),
            (slot) =>
              ({ every }) =>
                SubscriptionRef.changes(slot.current).pipe(
                  Stream.switchMap((current) =>
                    Option.isSome(current)
                      ? read(current.value, every)
                      : Stream.succeed(entry.initial)
                  )
                )
          )
        )
      );
      entries[name] = {
        query: (options?: { readonly every?: Duration.Input }) => {
          const every = options?.every;
          // Data, as the cache keys an entry by its args: `100` and
          // `"100 millis"` are one entry.
          const args =
            every === undefined ? {} : { every: Duration.toMillis(every) };
          return { query: Reads, args: () => args };
        },
        watch: <M>(
          f: (value: unknown) => M,
          options?: { readonly every?: Duration.Input }
        ) =>
          Subscription.make(
            `${key}/${name}`,
            follow((shown) => read(shown, options?.every)).pipe(Stream.map(f))
          ),
      };
    }
  }
  const bridge = {
    ...entries,
    layer: stageWith(Option.none()),
    layerOf: (ui: View.Bridge) =>
      stageWith(Option.some({ ui, run: undefined })),
  };
  keys.set(bridge, key);
  return bridge as unknown as Bridge<Key, P>;
};

// --- the canvas ---------------------------------------------------------------------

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
  P extends Protocol,
  A extends Schema.Top,
  S,
  B,
  ROut,
  E,
  RIn,
> {
  /** The bridge the runs on the canvas are heard and sent to through. */
  readonly bridge: Bridge<Key, P>;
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
 * What `Arcade.canvas` makes: the mount that plays runs on a canvas, and what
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
    | Stage<Key>
    | RIn
    | Exclude<Effect.Services<S> | Effect.Services<B>, ROut | Scope.Scope>,
    HTMLCanvasElement
  >;
  /**
   * The run on the canvas, for a Command of the game's own, such as one that
   * rebinds a control. It waits for a run, and never ends on a stage of
   * `layerOf`, which holds a bridge and no run.
   */
  readonly run: Effect.Effect<Effect.Success<S>, never, Stage<Key>>;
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
  ) => Subscription.Subscription<M, Stage<Key>>;
}

/**
 * Makes a canvas that plays the runs `definition.start` makes, on the stage
 * of `definition.bridge`.
 *
 *   const Stage = Arcade.canvas("page/Stage", {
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
export const canvas = <
  Key extends string,
  P extends Protocol,
  A extends Schema.Top,
  S extends Effect.Effect<Playable<SendsOf<P>>, unknown, unknown>,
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
  const key = keys.get(definition.bridge);
  if (key === undefined) {
    throw new Error(
      `The bridge of canvas "${name}" was not made by Arcade.make.`
    );
  }
  const Tag = stageOf<Key>(key);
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
    slot: Slot,
    f: (run: Effect.Success<S>) => Stream.Stream<X>
  ): Stream.Stream<X> =>
    following(slot, ({ run }) =>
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
