/**
 * The bridge between an arcadekit game and an Effect UI app: what the UI and
 * the game share, as Effect UI services, by the names the UI calls them. The
 * views the UI reads, the events it hears and the actions it sends go
 * through it to the run that plays on its stage.
 *
 *   const Play = Bridge.make("game/Play", { Hud, Ended, Start })
 *
 *   // The component that owns the canvas, with one stage per instance.
 *   Component.provide(StageView, Play.layer, { local: true })
 *   // Its subscriptions, its queries and its update.
 *   Play.Hud.watch((hud) => Msg.ChangedHud(hud), { every: "100 millis" })
 *   Play.Ended.on(({ score }) => Msg.Ended({ score }))
 *   queries: { hud: Play.Hud.query() }
 *   $.run(Play.Start.make())
 *
 * The UI reads a run through Subscriptions and queries, and acts on it through
 * Commands, so no DOM callback holds the run, and nothing runs an Effect by
 * hand. The bridge names no game: a solo run, a session connected to its
 * peers, a replay or the game of a test plays where any other does. A canvas
 * made with `Canvas.make` plays the runs on its stage.
 */
import { Command, Query, Subscription } from "@effect/ui";
import type { Component } from "@effect/ui";
import type * as Action from "arcadekit/Action";
import type * as Driver from "arcadekit/Driver";
import type * as Event from "arcadekit/Event";
import type * as Signal from "arcadekit/Signal";
import type * as View from "arcadekit/View";
import {
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect";

declare const Types: unique symbol;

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
 * What `Bridge.make` makes: a member for each entry of the protocol, by its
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

/**
 * A run on the stage: its bridge, and the run, when a canvas plays it.
 *
 * @internal
 */
export interface Shown {
  readonly ui: View.Bridge;
  readonly run: Driver.Running<unknown, unknown, unknown> | undefined;
}

/**
 * The stage of one component instance.
 *
 * @internal
 */
export interface Slot {
  /** The run that plays now, once there is one. */
  readonly current: SubscriptionRef.SubscriptionRef<Option.Option<Shown>>;
  /** Whether a test gave the stage its bridge, so no canvas plays on it. */
  readonly fixed: boolean;
}

/** The key of each bridge, whose stage its canvases play on. */
const keys = new WeakMap<object, string>();

/**
 * The key of a bridge that `make` made, whose stage its canvases play on.
 *
 * @internal
 */
export const keyOf = (bridge: object): string | undefined => keys.get(bridge);

/**
 * The service of a bridge's stage, by the bridge's key.
 *
 * @internal
 */
export const stageOf = <Key extends string>(key: string) =>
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

/**
 * What `f` makes of each run on the stage, from one run to the next.
 *
 * @internal
 */
export const following = <X>(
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
 *   const Play = Bridge.make("page/Play", { Menu, Hud, Caught, Start, Quit })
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
 * - The bridge names no game and no run. A canvas whose definition names it,
 *   made with `Canvas.make`, plays runs on its stage, and its Subscriptions and Commands reach the run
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
