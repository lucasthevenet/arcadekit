/**
 * The view bridge connects a game's menus and HUD to the game. A game's UI is
 * built with Effect UI, through `@arcadekit/effect-ui`, which reads the bridge
 * of each run; any other UI reads the same bridge.
 *
 *   // What the UI may see, and its value before the game publishes anything.
 *   const Hud = View.define("game/Hud", { score: 0, lives: 3 })
 *
 *   // The game publishes its value, once per frame.
 *   const ShowHud = View.publish(Hud, function*() {
 *     const score = yield* Singleton.Read(Score)
 *     return { score: score.points, lives: score.lives }
 *   })
 *   const Game = Plugin.make("Game", {
 *     plugins: [View.plugin],
 *     systems: [ShowHud],
 *     handlers: [newGame],
 *   })
 *   const Arcade = App.define({ plugins: [Game] })
 *
 *   // A run hands the UI its bridge, and nothing else.
 *   const run = yield* Driver.start(Arcade, { hz: 60 })
 *   run.ui.changes(Hud)      // Stream<{ score: number, lives: number }>
 *   yield* run.ui.send(NewGame)
 *
 * A view is a value the game exposes to the UI. It is published from the frame
 * stage, once per frame while the UI watches it, and only when it differs from
 * the value the UI already has. An unchanged value costs the UI nothing, and a
 * view the UI doesn't watch costs the game nothing.
 *
 * A fact of the run that the UI reacts to once, such as an offer opened or the
 * run ended, is an event of the game. The UI reads it as a Stream, which hands
 * it each one once, in the frame after the tick that emitted it:
 *
 *   ui.events(RunEnded)   // Stream<{ score: number }>
 *
 * The UI acts by sending actions, like any other input source. The app makes
 * the bridge when it is made, and it sends only the actions the game has a
 * handler for. Any other action doesn't compile. What the bridge sends is
 * issued in the input stage, before the next tick, and is logged, so a replay
 * needs no UI.
 *
 * Neither side holds the other. The UI holds the bridge, which holds values but
 * no world. The game publishes to whoever is listening. When no one is, on a
 * server or in a replay, it publishes and computes nothing. Given the same
 * actions, a game with a UI and the same game without one have the same hash,
 * log and save.
 */
import { Context, Effect, Equal, Exit, Layer, Queue, Stream } from "effect";

import * as Action from "./Action.ts";
import { jsonFormOf } from "./ActionIntake.ts";
import type * as App from "./App.ts";
import * as Event from "./Event.ts";
import type { EventBus } from "./EventBus.ts";
import type { Rows } from "./EventColumns.ts";
import * as Plugin from "./Plugin.ts";
import * as Services from "./Services.ts";
import type * as Singleton from "./Singleton.ts";
import * as System from "./System.ts";
import { make as makeSystem } from "./SystemBuild.ts";
import { Intake, Outlet, Ui } from "./ViewServices.ts";

// --- a view ----------------------------------------------------------------------

/**
 * A value the UI may see: its name, and its value before the game publishes.
 *
 * @category Models
 */
export interface View<A> {
  readonly name: string;
  readonly initial: A;
}

/**
 * Declares a value the UI may see. `initial` is the UI's value until the game
 * first publishes, and determines its type, unless the type is given:
 *
 *   const Hud = View.define("game/Hud", { score: 0 })
 *   const Menu = View.define<{ phase: Phase }>("game/Menu", { phase: "title" })
 *   const Party = View.define<readonly Entity[]>("game/Party", [])
 *
 * A view is only a key, with no part of the game in it, so the UI can import
 * the module that declares it, along with the actions it may send.
 *
 * Its value is plain data, made of strings, numbers, booleans, and arrays and
 * objects of them. Two values are compared as data. Its name is its identity on
 * a bridge, which refuses two different views with the same name.
 *
 * @category Constructors
 */
export const define = <A>(name: string, initial: A): View<A> => ({
  name,
  initial,
});

/**
 * The singleton reads in `A`, in its arrays and objects up to 32 levels deep.
 * A recursive type has no last level, so the search stops there.
 */
type Held<A, Depth extends unknown[] = []> = Depth["length"] extends 32
  ? never
  : A extends Singleton.Read<{}>
    ? A
    : A extends (...args: never) => unknown
      ? never
      : A extends object
        ? Held<A[keyof A], [...Depth, unknown]>
        : never;
/** Refuses a value that holds a singleton read whole. */
type Fresh<A> = [Held<A>] extends [never]
  ? unknown
  : {
      readonly "A singleton read whole is the same object every frame, so it never differs: return its fields": Held<A>;
    };

// --- the bridge ------------------------------------------------------------------

type PayloadOf<D> = D extends Action.Action<string, infer P> ? P : never;
/** The actions of a union of handlers. Distributive: none for no handler. */
type ActionOf<HU> = HU extends Action.AnyHandler ? HU["action"] : never;

/**
 * An action the UI requested, waiting for the input stage.
 *
 * @internal
 */
export interface Sent {
  readonly action: Action.Any;
  readonly payload: unknown;
}

/**
 * What the UI receives: the game's views, and a way to request the actions
 * `Sends`.
 *
 * `Driver.start` hands one back as `run.ui`, and `Test.make` as `game.ui`,
 * and its actions are every action the game has a handler for: its type is
 * `View.BridgeOf` the game's. A UI names the actions it sends, as
 * `View.Bridge<typeof Start | typeof Quit>`, and takes a bridge only of a
 * game that handles each of them. A `View.Bridge` with no actions reads views
 * and sends nothing.
 *
 * @typeParam Sends the actions it sends
 *
 * @category Models
 */
export interface Bridge<
  // Without `in`, the compiler takes a bridge for one that sends more.
  in Sends extends Action.Any = never,
> {
  /**
   * Returns a view's last published value, or its initial value. It is the same
   * object until the view is published with a different value, so you can
   * compare it with `===`.
   */
  readonly get: <A>(view: View<A>) => A;
  /**
   * The view's value now, as `get` reads it, then each new value it is
   * published with, for as long as the Stream runs. The view is watched while
   * the Stream runs, and only then.
   *
   * A reader slower than the frames gets the latest value, and none of those
   * it missed: a view is a value, not a log of them.
   */
  readonly changes: <A>(view: View<A>) => Stream.Stream<A>;
  /**
   * Each event of this kind that the game's ticks emit, once each, oldest
   * first, for as long as the Stream runs: a fact of the run that the UI
   * reacts to once, such as an offer opened or the run ended.
   *
   * The app hands them over once each frame is drawn, after the frame's views
   * are published: those of every tick since the frame before. The first it
   * hands are those of the ticks since the frame before the Stream started,
   * and an event of an earlier frame never reaches it. While no Stream reads
   * an event, the bridge reads none of it.
   *
   * Under rollback, an event a tick run again emits again is handed once, and
   * one of a tick given up before a frame drew it is never handed.
   *
   * An event kept in columns, which `Event.columns` defines, is handed as an
   * object of its fields, one for each event.
   */
  readonly events: <P>(event: Event.Event<P>) => Stream.Stream<P>;
  /**
   * Requests one of the bridge's actions from the game, with its payload. Run,
   * it is issued before the game's next tick, logged, and applied or refused
   * by its handler, just as one an input system issues for a key would be. An
   * action with no payload is sent with none: `yield* ui.send(Start)`.
   *
   * It fails with `Action.InvalidPayload` for a payload the action's schema
   * does not take, as `app.enqueue` does, and nothing is issued or logged. A
   * refusal by the handler comes later, as an event.
   */
  readonly send: <D extends Action.Any>(
    // Not `D extends Sends`, under which an action of no handler that takes
    // no payload is reported as a payload missing.
    action: D & Sends,
    ...payload: Action.PayloadArgument<PayloadOf<D>>
  ) => Effect.Effect<void, Action.InvalidPayload>;
}

/**
 * The bridge the app of a game hands its UI, for a game with `View.plugin`,
 * and `undefined` for one without: it sends every action the game has a
 * handler for. `Driver.start` and `Test.make` hand one out.
 *
 *   const run = yield* Driver.start(Arcade, { hz: 60 })
 *   run.ui   // View.BridgeOf<the game's handlers, its plugins>
 *
 * @category Type-level
 */
export type BridgeOf<H extends App.Handlers, P extends App.Plugins> = [
  Port,
] extends [Plugin.ProvidedOf<P[number]>]
  ? Bridge<ActionOf<App.AllHandlers<H, P>>>
  : undefined;

/**
 * A bridge as the app makes it: with the listeners that `changes` and
 * `events` are built on.
 *
 * @internal
 */
interface Listened extends Bridge<Action.Any> {
  /**
   * Calls `listener` with the view's current value at once, as `get` reads
   * it, then each time the view is published with a new value, and returns a
   * function that unsubscribes. A listener that throws when it is published to
   * fails the frame, like any bug in the frame stage, after every other
   * listener has been called. One that throws at once throws to the caller,
   * and isn't subscribed.
   */
  readonly subscribe: <A>(
    view: View<A>,
    listener: (value: A) => void
  ) => () => void;
}

/**
 * Listens to a view of a bridge as its own `changes` does, outside any
 * Effect: for the kit's tests and benchmarks.
 *
 * @internal
 */
export const listen = <A>(
  ui: Bridge,
  view: View<A>,
  listener: (value: A) => void
): (() => void) => (ui as unknown as Listened).subscribe(view, listener);

const NOTHING: readonly Sent[] = Object.freeze([]);

/** A listener of a view or of an event: handed a value, and nothing else. */
type Listener = (value: never) => void;

interface Slot {
  readonly view: View<unknown>;
  value: unknown;
  /** Read with `get` since it was last published. */
  asked: boolean;
  readonly listeners: Set<Listener>;
}

/** An event the UI listens to: its listeners, and where they are in it. */
interface Hearing {
  /** Returns the events told since it last read, each as the UI is handed it. */
  readonly read: () => readonly unknown[];
  readonly listeners: Set<Listener>;
}

/**
 * Reads an event from the frame before on: an event kept in columns as an
 * object of its fields for each event, which a listener may keep.
 */
const readerOf = (
  events: EventBus,
  event: Event.Event<unknown>
): (() => readonly unknown[]) => {
  if (event instanceof Event.Columns) {
    const reader = events.sinceFrame(
      event as Event.Columns<Event.ColumnFields>
    );
    return () => (reader.read() as Rows).objects();
  }
  return events.sinceFrame(event).read;
};

/**
 * Hands each value to every listener that is still listening, even if one of
 * them throws, and returns what the first to throw threw: the frame then
 * fails, as for a bug there.
 */
const hand = (
  listeners: ReadonlySet<Listener>,
  values: readonly unknown[]
): { readonly error: unknown } | undefined => {
  let failure: { readonly error: unknown } | undefined;
  // Copied first: a listener may stop itself, or start another.
  const now = Array.from(listeners);
  for (const value of values) {
    for (const listener of now) {
      if (listeners.has(listener)) {
        try {
          listener(value as never);
        } catch (error) {
          failure ??= { error };
        }
      }
    }
  }
  return failure;
};

/** A UI's bridge, and the app's end of it. */
interface Opened extends PortValue {
  readonly ui: Listened;
}

const open = (events: EventBus): Opened => {
  const slots = new Map<string, Slot>();
  /** Each event the UI listens to, and no other. */
  const listening = new Map<Event.Event<unknown>, Hearing>();
  let sent: Sent[] = [];
  const slotOf = (view: View<unknown>): Slot => {
    let slot = slots.get(view.name);
    if (slot === undefined) {
      slot = { view, value: view.initial, asked: false, listeners: new Set() };
      slots.set(view.name, slot);
    } else if (slot.view !== view) {
      throw new Error(
        `Two different views are both named "${view.name}". A view's name identifies it on a bridge, so give each its own, prefixed with the feature it belongs to.`
      );
    }
    return slot;
  };
  /** Hands `listener` each event of the kind, once each frame is drawn. */
  const hear = (
    event: Event.Event<unknown>,
    listener: Listener
  ): (() => void) => {
    const hearing = listening.get(event) ?? {
      // From the frame before: what the ticks since then emitted is heard.
      read: readerOf(events, event),
      listeners: new Set<Listener>(),
    };
    listening.set(event, hearing);
    hearing.listeners.add(listener);
    return () => {
      hearing.listeners.delete(listener);
      // An event nobody listens to any more is read no more.
      if (hearing.listeners.size === 0 && listening.get(event) === hearing) {
        listening.delete(event);
      }
    };
  };
  const ui: Listened = {
    get(view) {
      const slot = slotOf(view);
      slot.asked = true;
      return slot.value as never;
    },
    subscribe(view, listener) {
      const slot = slotOf(view);
      // As the UI has it now, before the listener is kept: one that throws
      // here is not subscribed.
      listener(slot.value as never);
      slot.listeners.add(listener);
      return () => {
        slot.listeners.delete(listener);
      };
    },
    changes: (view) =>
      Stream.callback(
        (queue) =>
          Effect.acquireRelease(
            Effect.sync(() =>
              ui.subscribe(view, (value) => {
                Queue.offerUnsafe(queue, value);
              })
            ),
            (stop) => Effect.sync(stop)
          ),
        // Only the latest value is kept for a reader that is behind.
        { bufferSize: 1, strategy: "sliding" }
      ),
    events: (event) =>
      // Every event is kept until it is read: each is handed once.
      Stream.callback((queue) =>
        Effect.acquireRelease(
          Effect.sync(() =>
            hear(event, (payload) => {
              Queue.offerUnsafe(queue, payload);
            })
          ),
          (stop) => Effect.sync(stop)
        )
      ),
    send: (action, ...payload) =>
      Effect.suspend(() => {
        const json = jsonFormOf(action, payload[0]);
        if (Exit.isFailure(json)) {
          return json;
        }
        sent.push({ action, payload: payload[0] });
        return Effect.void;
      }),
  };
  return {
    ui,
    watched(view) {
      const slot = slots.get(view.name);
      return slot !== undefined && (slot.asked || slot.listeners.size > 0);
    },
    publish(view, value) {
      const slot = slotOf(view);
      slot.asked = false;
      // Compared as data: an object made anew each frame with the same
      // fields is the same value, and nobody is told.
      if (Equal.equals(slot.value, value)) {
        return false;
      }
      slot.value = value;
      if (slot.listeners.size > 0) {
        const failure = hand(slot.listeners, [value]);
        if (failure !== undefined) {
          throw failure.error;
        }
      }
      return true;
    },
    tell() {
      // Nobody listens: nothing is read, and nothing is made.
      if (listening.size === 0) {
        return;
      }
      let failure: { readonly error: unknown } | undefined;
      for (const { listeners, read } of listening.values()) {
        const told = read();
        if (told.length > 0) {
          // Handed even after a failure, which `failure ??= hand(…)` skips.
          const thrown = hand(listeners, told);
          failure ??= thrown;
        }
      }
      if (failure !== undefined) {
        throw failure.error;
      }
    },
    take() {
      if (sent.length === 0) {
        return NOTHING;
      }
      const taken = sent;
      sent = [];
      return taken;
    },
  };
};

// --- the app's end of the bridge ---------------------------------------------------

/**
 * The app's end of the bridge to a UI, through which frame-stage systems
 * publish views.
 *
 * @category Services
 */
export interface PortShape {
  /**
   * Whether the UI watches a view: it listens to it, or read it with `get`
   * since it was last published. False for every view on a server, in a
   * replay, and in most tests.
   */
  readonly watched: <A>(view: View<A>) => boolean;
  /**
   * Publishes a view. It sets the view's value and notifies the UI, unless the
   * value is unchanged, and returns whether it published. A system of the frame
   * stage publishes, and a system of the tick can't require `View.Port`. A
   * value that holds a singleton read whole doesn't compile, as for
   * `View.publish`.
   */
  readonly publish: <A, V extends A>(
    view: View<A>,
    value: V & Fresh<V>
  ) => boolean;
}

interface PortValue extends PortShape {
  readonly take: () => readonly Sent[];
  /** Hands the UI the events it listens to: undefined with no UI there. */
  readonly tell: (() => void) | undefined;
}

/**
 * An app's end of the bridge. `View.plugin` provides it, `View.publish`
 * publishes through it, and so can your own frame system.
 *
 *   (yield* View.Port).publish(Hud, value)
 *
 * @category Services
 */
export class Port extends Context.Service<Port, PortShape>()(
  "arcadekit/View.Port"
) {}

const alone: PortValue = {
  watched: () => false,
  publish: () => false,
  take: () => NOTHING,
  tell: undefined,
};

const portLayer = Layer.unwrap(
  Effect.gen(function* () {
    const mount = yield* Ui;
    let port = alone;
    if (mount !== undefined) {
      // A plugin's layer is built on the tick's own services: the app's bus.
      const { ui, ...opened } = open((yield* Services.Events) as EventBus);
      const unmount = mount(ui);
      if (typeof unmount === "function") {
        yield* Effect.addFinalizer(() => Effect.sync(unmount));
      }
      port = opened;
    }
    return Layer.mergeAll(
      Layer.succeed(Port, port),
      Layer.succeed(Intake, { take: port.take }),
      Layer.succeed(Outlet, { tell: port.tell })
    );
  })
);

/** Issues the UI's requests as actions, before the tick: input like any other. */
const Send = System.input("arcadekit/View.Send", function* () {
  const sent = (yield* Intake).take();
  if (sent.length === 0) {
    return;
  }
  const { enqueue } = yield* Action.Actions;
  for (const one of sent) {
    enqueue(one.action, one.payload);
  }
});

/**
 * Connects an app to its UI: it makes the bridge and hands it to the UI when
 * the app is made, as `Driver.start` and `Test.make` ask. A plugin whose
 * systems are made with
 * `View.publish`, whose UI sends actions, or whose UI hears events lists it
 * in `plugins`.
 *
 * - The UI's requests are issued in the input stage, just before a tick, in the
 *   order they were sent, with `Actions.enqueue`: logged, and applied at the
 *   start of the tick.
 * - The events the UI reads with `ui.events` are handed to it once the frame
 *   stage has run, after the views are published. While it reads none, the
 *   frame reads none.
 * - Where no UI asks for the bridge, as on a server, in a replay and in most
 *   tests, the plugin does nothing.
 *
 * @category Plugins
 */
export const plugin = Plugin.make("arcadekit/View", {
  layer: portLayer,
  systems: [Send],
});

/**
 * Makes a frame-stage system that publishes a view. Each frame the UI watches
 * the view, it computes the value, and publishes it if it differs from the
 * UI's.
 *
 *   const ShowHud = View.publish(Hud, function*() {
 *     const score = yield* Singleton.Read(Score)
 *     return { score: score.points, lives: score.lives }
 *   })
 *
 * - The body can read whatever a frame-stage system can: singletons, states,
 *   queries, events and assets. It can't change the game.
 * - Values are compared as data, field by field at any depth, so the body can
 *   return a new object every frame and the UI is only notified when a field
 *   differs.
 * - Several ticks within one frame produce one publication, of the latest
 *   value.
 * - The body runs only while the UI watches the view: while it has a listener,
 *   and in the frame after the UI reads it with `get`. When no UI is there, on
 *   a server or in a replay, it doesn't run at all.
 * - It accepts `System.runIf` like any system. A view that isn't published
 *   keeps its last value. For a view that belongs to one part of the game
 *   and shouldn't show elsewhere, add `System.otherwise(View.reset(view))`.
 * - The system is named `View.publish(<the view's name>)`. Use one per view.
 *
 * **When to use**
 *
 * Use `when` for a view that is costly to compute from a few cheap inputs. It
 * reads them and returns them, and the body runs again only when they differ,
 * compared as data, from what they were when it last ran:
 *
 *   const ShowShop = View.publish(Shop, {
 *     when: function*() { return (yield* Singleton.Read(Purse)).gold }
 *   }, function*() {
 *     return priceEveryItem(yield* Singleton.Read(Purse), yield* Query.View(Items))
 *   })
 *
 * `when` and the body return data, such as `(yield* Singleton.Read(Purse)).gold` or a spread
 * of `yield* Singleton.Read(Purse)`. A singleton read whole, `yield* Singleton.Read(Purse)` or
 * `(yield* World).singleton(Purse)`, doesn't compile as either, even inside
 * arrays and objects up to 32 levels deep: it is the world's own object, the
 * same every frame, so it would never differ.
 *
 * **Gotchas**
 *
 * - The UI reads a view it doesn't listen to a frame late: `get` returns the
 *   value last published, and the next frame publishes the view again.
 * - Given `when`, the body runs again only when what `when` returns changes.
 *   Anything else the body reads shows as it was when the body last ran.
 *
 * @category Systems
 */
export function publish<
  A,
  V extends A,
  Eff extends Effect.Effect<unknown, unknown, unknown>,
>(
  view: View<A>,
  body: System.FrameBody<Eff, V> & Fresh<V>
): System.System<
  System.GenError<Eff>,
  System.GenServices<Eff> | Port,
  string,
  "frame"
>;
export function publish<
  A,
  V extends A,
  D,
  WhenEff extends Effect.Effect<unknown, unknown, unknown>,
  Eff extends Effect.Effect<unknown, unknown, unknown>,
>(
  view: View<A>,
  options: { readonly when: System.FrameBody<WhenEff, D> & Fresh<D> },
  body: System.FrameBody<Eff, V> & Fresh<V>
): System.System<
  System.GenError<WhenEff | Eff>,
  System.GenServices<WhenEff | Eff> | Port,
  string,
  "frame"
>;
export function publish<
  A,
  Eff extends Effect.Effect<unknown, unknown, unknown>,
>(
  view: View<A>,
  ...args:
    | [body: () => Generator<Eff, A, never>]
    | [
        options: { readonly when: () => Generator<Eff, unknown, never> },
        body: () => Generator<Eff, A, never>,
      ]
): System.System<
  System.GenError<Eff>,
  System.GenServices<Eff> | Port,
  string,
  "frame"
> {
  const name = `View.publish(${view.name})`;
  if (args.length === 1) {
    const read = Effect.gen(args[0]);
    return makeSystem(name, "frame", function* () {
      const port = yield* Port;
      if (port.watched(view)) {
        // `View.publish` refused a read whole when it was given the body.
        port.publish<unknown, unknown>(view, yield* read);
      }
    });
  }
  const [{ when }, body] = args;
  const inputs = Effect.gen(when);
  const read = Effect.gen(body);
  // Each app has a port of its own, and the system may be in several apps.
  const last = new WeakMap<
    PortShape,
    { readonly inputs: unknown; readonly value: A }
  >();
  return makeSystem(name, "frame", function* () {
    const port = yield* Port;
    if (!port.watched(view)) {
      return;
    }
    const now = yield* inputs;
    let memo = last.get(port);
    if (memo === undefined || !Equal.equals(memo.inputs, now)) {
      memo = { inputs: now, value: yield* read };
      last.set(port, memo);
    }
    port.publish<unknown, unknown>(view, memo.value);
  });
}

/**
 * Publishes a view's initial value again, which is what a UI should show for a
 * view whose part of the game isn't active.
 *
 *   const ShowHud = View.publish(Hud, readHud).pipe(
 *     System.runIf(State.is(Phase, "playing")),
 *     System.otherwise(View.reset(Hud))
 *   )
 *
 * A view that isn't published keeps its last value, so the score of a level the
 * player left would stay on screen. Passed to `System.otherwise`, this
 * publishes the initial value instead while the system doesn't run. The UI is
 * notified once, as for any value, since after that the value is unchanged.
 * Like publishing, it is for the stages between ticks.
 *
 * @category Utilities
 */
export const reset = <A>(view: View<A>): Effect.Effect<void, never, Port> =>
  // Where no UI is there, this publishes to nobody.
  Effect.map(Effect.service(Port), (port) => {
    port.publish<unknown, unknown>(view, view.initial);
  });
