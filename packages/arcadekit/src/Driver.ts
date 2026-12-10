/**
 * A driver decides when an app ticks. An app advances only through
 * `tick(delta)`, so the same game runs in real time, turn by turn, or as fast
 * as possible in a test.
 *
 *   Driver.run(Duel, { hz: 60 })                      // the usual entry point
 *   const run = yield* Driver.start(Duel, { hz: 60 }) // a run that a UI owns
 *   const step = Driver.fixedStep(app, { hz: 60 })    // by hand: yield* step(seconds)
 *   yield* Driver.frames(app, { hz: 60 })             // in a page, once per repaint
 *   yield* Driver.interval(app, { hz: 60 })           // on a timer
 *
 * A session ticks at the `hz` all its peers are made with, so its driver
 * takes no `hz`: `Driver.frames(session)`.
 *
 * What a driver steps returns an Effect from each step, and the driver
 * yields it: one Effect a tick, and one a frame. It fails with what a tick
 * or a frame fails with.
 */
import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Schedule,
} from "effect";
import type { Scope } from "effect";

import type * as Action from "./Action.ts";
import * as App from "./App.ts";
import * as DriverDisplay from "./DriverDisplay.ts";
import type * as Plugin from "./Plugin.ts";
import type * as Save from "./Save.ts";
import type * as View from "./View.ts";
import { Ui } from "./ViewServices.ts";

/**
 * Anything with a `tick` that takes the length of the tick in seconds. A
 * driver takes a `Tickable`, so it works with every kind of app.
 *
 * @typeParam E what a tick, the input stage or the frame stage fails with
 *
 * @category Models
 */
export interface Tickable<E = never> {
  readonly tick: (delta: number) => Effect.Effect<void, E>;
  /**
   * An app's input stage, which a driver runs just before each tick when
   * present. A tick reads no device, so the game reads them here.
   */
  readonly input?: () => Effect.Effect<void, E>;
  /**
   * An app's frame stage, which a driver runs after each call's ticks when
   * present.
   */
  readonly frame?: (alpha: number, delta?: number) => Effect.Effect<void, E>;
  /**
   * Whether nothing is waiting for a tick, as `app.settled` reports it. A
   * driver reads it only with `ticks: "whenNeeded"`, and ticks a tickable
   * without it on every tick.
   */
  readonly settled?: boolean;
  /** Absent. Something that ticks at an `hz` of its own is `Paced`. */
  readonly hz?: never;
}

/**
 * Anything that ticks at an `hz` of its own: a session, or a session
 * connected to a room. A driver runs it at `hz` ticks a second, and
 * takes neither `hz` nor `ticks` for it.
 *
 * @typeParam E what its tick or its frame stage fails with
 *
 * @category Models
 */
export interface Paced<E = never> {
  /** The ticks per second it runs at. */
  readonly hz: number;
  /**
   * How many ticks it is ahead of the peers it plays with, as a session's
   * `lead` says. While it is 2 or more, a driver runs its ticks at half their
   * rate, so that the others catch up.
   */
  readonly lead?: number;
  /**
   * Runs its input stage, then its next tick if that tick can run. What it
   * succeeds with is the session's: whether the tick ran.
   */
  readonly tick: () => Effect.Effect<unknown, E>;
  /** Its frame stage, which a driver runs after each call's ticks. */
  readonly frame: (alpha: number, delta?: number) => Effect.Effect<void, E>;
}

/** What a tick of a `Paced` fails with. */
type FailureOf<T> = T extends Paced<infer E> ? E : never;

/**
 * Options for how a driver steps an app.
 *
 * @category Options
 */
export interface StepOptions {
  /** The ticks per second the game runs at, whatever the frame rate. */
  readonly hz: number;
  /**
   * The most ticks one call runs, after a stall. Defaults to 5. The ticks
   * still owed after that are dropped, so a page that froze doesn't run a
   * burst of ticks to catch up.
   */
  readonly maxStepsPerCall?: number;
  /**
   * When the game ticks. `"always"`, the default, ticks at `hz` in real time.
   * `"whenNeeded"` ticks at `hz` only while `app.settled` is false, for a
   * game that moves only when its player does, and rests in between.
   *
   * At rest, no tick runs and game time stands still. The input stage still
   * runs every frame, so a key press, a UI button or a message is handled in
   * the frame it arrives in. The frame stage draws the game at its last tick,
   * with a `Frame.alpha` of 1. Telling whether a tick changed the game costs
   * a hash of the world each tick, about 10 µs for a thousand entities.
   */
  readonly ticks?: "always" | "whenNeeded";
}

/**
 * Options for how a driver steps a session, which ticks at its own `hz` and
 * never rests.
 *
 * @category Options
 */
export interface PacedOptions {
  /**
   * The most ticks one call runs, after a stall, as in `StepOptions`.
   * Defaults to 5.
   */
  readonly maxStepsPerCall?: number;
  /** Absent. Its type is the compiler's error for a driver given one. */
  readonly hz?: "A session ticks at the hz it was made with, the same on every peer: give its driver no hz.";
  /** Absent. Its type is the compiler's error for a driver given one. */
  readonly ticks?: "A session ticks continuously, since the other peers wait for its messages: give its driver no ticks.";
}

/**
 * How a driver steps what it is given: how long a tick is, whether it rests,
 * and how far ahead of its peers it is.
 */
interface Pace<E> {
  readonly app: Tickable<E>;
  readonly dt: number;
  readonly maxSteps: number;
  readonly whenNeeded: boolean;
  readonly lead: () => number;
  /** Whether the run is paused, which runs frames and no tick. */
  readonly paused?: () => boolean;
  /**
   * Whether a run set aside goes on with its ticks, and runs no frame stage
   * between them. A session does, since its peers wait for its ticks.
   */
  readonly ticksAside: boolean;
  /** Whether the run is set aside. */
  readonly aside?: () => boolean;
}

/** The lead at which a driver runs a session's ticks at half their rate. */
const SLOW_AT = 2;

/** Returns how a driver steps an app at `hz`, or a session at its own `hz`. */
const paceOf = <E>(
  target: Tickable<E> | Paced<E>,
  options: StepOptions | PacedOptions | undefined
): Pace<E> => {
  const maxSteps = options?.maxStepsPerCall ?? 5;
  if (target.hz !== undefined) {
    // A session reads its devices in its own tick.
    return {
      app: { tick: () => Effect.asVoid(target.tick()), frame: target.frame },
      dt: 1 / target.hz,
      maxSteps,
      whenNeeded: false,
      lead: () => target.lead ?? 0,
      ticksAside: true,
    };
  }
  // The signatures give an app the options with `hz`.
  const { hz, ticks } = options as StepOptions;
  return {
    app: target,
    dt: 1 / hz,
    maxSteps,
    whenNeeded: ticks === "whenNeeded",
    lead: () => 0,
    ticksAside: false,
  };
};

const EPSILON = 1e-9;

/** Returns what `fixedStep` returns for a pace. */
const stepper = <E>({
  app,
  dt,
  maxSteps,
  whenNeeded,
  lead,
  paused,
  aside,
}: Pace<E>): ((realDelta: number) => Effect.Effect<number, E>) => {
  let accumulator = 0;
  // Whether the call before this one found the game at rest.
  let resting = false;
  return Effect.fnUntraced(function* (realDelta: number) {
    if (paused?.() === true) {
      // The time paused is not owed, and the frame stays where it was
      // between two ticks.
      if (app.frame !== undefined && aside?.() !== true) {
        yield* app.frame(Math.min(1, accumulator / dt), realDelta);
      }
      return 0;
    }
    // The time spent at rest is not owed. A game at rest has one tick
    // ready, so that the tick a move asks for runs in the frame the move
    // arrives in, and no more than that one.
    accumulator = resting ? dt : accumulator + realDelta;
    resting = false;
    let steps = 0;
    // The epsilon stops float error from swallowing a tick: 1 - 59 * (1 / 60)
    // is a hair less than 1 / 60.
    while (accumulator + EPSILON >= dt && steps < maxSteps) {
      if (app.input !== undefined) {
        yield* app.input();
      }
      if (whenNeeded) {
        // Asked after the input stage, which is where a move comes in.
        if (app.settled === true) {
          resting = true;
          break;
        }
      }
      yield* app.tick(dt);
      // A session well ahead of its peers takes the time of two ticks for
      // each, as GGPO's time sync has the peer that is ahead wait.
      accumulator = Math.max(0, accumulator - (lead() >= SLOW_AT ? 2 : 1) * dt);
      steps++;
    }
    if (resting) {
      // All the way to its last tick: that is where the game stands.
      accumulator = dt;
    } else if (steps === maxSteps && accumulator >= dt) {
      // After a long stall, drop the backlog instead of spiralling.
      accumulator = 0;
    }
    // What is left is part of a tick: how far the frame is into the next.
    if (app.frame !== undefined && aside?.() !== true) {
      yield* app.frame(Math.min(1, accumulator / dt), realDelta);
    }
    return steps;
  });
};

/**
 * Returns a function that steps an app on a fixed timestep. Run what it
 * returns once per frame with the real seconds elapsed. Each step runs zero
 * or more ticks of exactly `1 / hz`, each after the app's input stage. Then
 * it runs the app's frame stage, and succeeds with the number of ticks it
 * ran. It fails with what a tick or a stage fails with.
 *
 *   const step = Driver.fixedStep(app, { hz: 60 })
 *   const ticks = yield* step(1 / 30)   // 2
 *
 * The input stage reads the devices once per tick, so each tick sees one
 * consistent state of them. A frame with no tick due reads nothing, and its
 * input waits for the next tick.
 *
 * The game ticks at a fixed rate whatever the frame rate. The frame stage
 * receives `Frame.alpha`, how far its frame is between the last tick and the
 * next, to interpolate what moves.
 *
 * With `ticks: "whenNeeded"`, it ticks only while the app isn't settled, and
 * rests in between, as `StepOptions` says.
 *
 * A session steps the same way, at its own `hz`, and takes neither `hz` nor
 * `ticks`: `Driver.fixedStep(session)`. While the session's `lead` is 2 or
 * more, each of its ticks takes the time of two.
 *
 * @category Running
 */
export function fixedStep<E>(
  app: Tickable<E>,
  options: StepOptions
): (realDelta: number) => Effect.Effect<number, E>;
export function fixedStep<E>(
  session: Paced<E>,
  options?: PacedOptions
): (realDelta: number) => Effect.Effect<number, E>;
export function fixedStep<E>(
  target: Tickable<E> | Paced<E>,
  options?: StepOptions | PacedOptions
): (realDelta: number) => Effect.Effect<number, E> {
  return stepper(paceOf(target, options));
}

/** Returns what `interval` returns for a pace. */
const beat = <E>(pace: Pace<E>): Effect.Effect<never, E> =>
  Effect.gen(function* () {
    const advance = stepper(pace);
    const period = Duration.millis(pace.dt * 1000);
    let last = yield* Clock.currentTimeNanos;
    const step = Effect.flatMap(Clock.currentTimeNanos, (now) => {
      const since = Number(now - last) / 1e9;
      last = now;
      return advance(since);
    });
    // The first beat a period from now, as a timer's.
    yield* Effect.schedule(step, Schedule.fixed(period));
    return yield* Effect.never;
  });

/**
 * Steps an app on a timer until interrupted, then stops the timer.
 *
 * Each time the timer fires, it runs one `fixedStep` step: the input stage
 * and the ticks that are due, then the frame stage. If a tick or a frame
 * fails or dies, the timer stops and the effect fails or dies with it. A
 * session's timer fires once per tick of its own `hz`, and `interval`
 * takes neither `hz` nor `ticks` for it.
 *
 * **When to use**
 *
 * Use when the app steps on Effect's `Clock`, which a test advances with
 * `TestClock`. In a page, use `frames`, which follows the display.
 *
 * @category Running
 */
export function interval<E>(
  app: Tickable<E>,
  options: StepOptions
): Effect.Effect<never, E>;
export function interval<E>(
  session: Paced<E>,
  options?: PacedOptions
): Effect.Effect<never, E>;
export function interval<E>(
  target: Tickable<E> | Paced<E>,
  options?: StepOptions | PacedOptions
): Effect.Effect<never, E> {
  return beat(paceOf(target, options));
}

/**
 * What a frame loop needs from the screen it draws to: a callback when the next
 * frame is due, and whether anyone can see it.
 *
 * @category Services
 */
export interface DisplayShape {
  /**
   * Requests a single callback when the next frame is due, with the time in
   * milliseconds. Returns a function that cancels the request.
   */
  readonly request: (callback: (now: number) => void) => () => void;
  /**
   * Whether the game is invisible: its tab is hidden, or, on the display a
   * run of `Driver.start` plays on, the program set the run aside.
   */
  readonly hidden: () => boolean;
  /**
   * Calls `listener` whenever `hidden` may have changed. Returns a function
   * that stops listening.
   */
  readonly onVisibilityChange: (listener: () => void) => () => void;
}

/**
 * The screen a frame loop follows. Nothing has to provide it. By default it
 * is a timer at 60 frames per second, the only display under Node, in a
 * worker or on a server. A page provides `Browser.display`, which follows
 * `requestAnimationFrame` and the document's visibility, with
 * `Browser.layer()` or `Browser.runMain`. A test provides one it advances by
 * hand:
 *
 *   const display = Driver.makeManualDisplay()
 *   Driver.frames(app, { hz: 60 }).pipe(Effect.provide(Driver.layer(display)))
 *
 * Each frame loop plays on a display of its own, made from the one provided:
 * hidden while that one is, and while `Driver.start`'s run is set aside. An
 * app's plugins and systems read `Display` as the display of the loop that
 * plays the app, so each reacts to a hidden display the same way, whoever
 * hid it. While it is hidden, the app runs no input stage, and its music
 * falls silent unless the page's audio sleeps meanwhile. Shown again, its
 * first frame runs no tick, its input stage holds what the devices hold, as
 * `Input.Report`'s `unseen` says, and its music plays again. An app no loop
 * plays reads a display that is never hidden, whose frames are those of the
 * display provided.
 *
 * @category Services
 */
export const Display: Context.Reference<DisplayShape> = DriverDisplay.Display;

/**
 * Returns a layer that provides a display, such as `Driver.makeManualDisplay()`
 * in a test, as `Driver.Display`.
 *
 * @category Layers
 */
export const layer = (display: DisplayShape): Layer.Layer<never> =>
  Layer.succeed(Display, display);

/**
 * A display advanced by hand, for tests and tools.
 *
 * @category Testing
 */
export interface ManualDisplay extends DisplayShape {
  /**
   * Says that a frame is due at `now` milliseconds. It calls every pending
   * callback and returns how many it called. A callback requested meanwhile
   * waits for the next frame.
   */
  readonly frame: (now: number) => number;
  /** Hides the tab. `hidden` then returns true, and every listener is called. */
  readonly hide: () => void;
  /** Shows the tab again. */
  readonly show: () => void;
  /** The number of pending frame requests. */
  readonly pending: number;
  /** The number of listeners watching for visibility changes. */
  readonly watching: number;
}

/**
 * Makes a display that does nothing until told to: `frame(now)` runs the
 * requested frame, `hide()` and `show()` simulate the tab being hidden and
 * shown, and `pending` and `watching` show what a frame loop left behind.
 *
 * @category Testing
 */
export const makeManualDisplay = (): ManualDisplay => {
  let requests: ((now: number) => void)[] = [];
  const listeners = new Set<() => void>();
  let hidden = false;
  const setHidden = (value: boolean): void => {
    if (hidden === value) {
      return;
    }
    hidden = value;
    for (const listener of Array.from(listeners)) {
      listener();
    }
  };
  return {
    request(callback) {
      requests.push(callback);
      return () => {
        const at = requests.indexOf(callback);
        if (at !== -1) {
          requests.splice(at, 1);
        }
      };
    },
    hidden: () => hidden,
    onVisibilityChange(listener) {
      // Wrapped, so that the same function given twice is two listeners.
      const own = (): void => listener();
      listeners.add(own);
      return () => {
        listeners.delete(own);
      };
    },
    frame(now) {
      const due = requests;
      requests = [];
      for (const callback of due) {
        callback(now);
      }
      return due.length;
    },
    hide: () => setHidden(true),
    show: () => setHidden(false),
    get pending() {
      return requests.length;
    },
    get watching() {
      return listeners.size;
    },
  };
};

/**
 * What points the app a loop plays at the loop's display: the app's own, or
 * a session's app's. Nothing does for what has no app of the kit's.
 */
const followerOf = (
  played: object
): ((run: DisplayShape | undefined) => void) | undefined => {
  const app: unknown = "app" in played ? played.app : undefined;
  return (
    DriverDisplay.followers.get(played) ??
    (typeof app === "object" && app !== null
      ? DriverDisplay.followers.get(app)
      : undefined)
  );
};

/**
 * Returns what `frames` returns for a pace, which plays `played`, an app or a
 * session, on the display of its run: `run`, or one of its own made from the
 * display provided.
 */
const loop = Effect.fnUntraced(function* <E>(
  pace: Pace<E>,
  played: object,
  run?: DriverDisplay.OwnDisplay
) {
  // The loop and the app it plays watch the run's display, which watches the
  // display provided while they do. The app's is hidden while the run is
  // aside. The loop's is too, unless the run goes on with its ticks then.
  const own = run ?? DriverDisplay.ownDisplay(yield* Display);
  const display = pace.ticksAside ? own.ticking : own.display;
  const advance = stepper({ ...pace, aside: () => own.aside });
  // When the frame before this one was, or undefined when time starts
  // over: at the first frame, and after the tab was hidden.
  let last: number | undefined;
  // The frame asked for, to take back, and the loop waiting for it.
  let takeBack: (() => void) | undefined;
  let waiting: ((now: number) => void) | undefined;
  const onFrame = (now: number): void => {
    takeBack = undefined;
    if (display.hidden()) {
      // Paused. Whoever watches the tab asks again when it is shown.
      last = undefined;
      return;
    }
    waiting?.(now);
  };
  const ask = (): void => {
    if (takeBack === undefined && !display.hidden()) {
      takeBack = display.request(onFrame);
    }
  };
  const giveUp = (): void => {
    takeBack?.();
    takeBack = undefined;
  };
  // The time of the next frame the display shows. The loop goes on in the
  // display's callback, so a frame's ticks and drawing run in that frame.
  const next = Effect.callback<number>((resume) => {
    waiting = (now) => {
      waiting = undefined;
      resume(Effect.succeed(now));
    };
    ask();
    return Effect.sync(() => {
      waiting = undefined;
      giveUp();
    });
  });
  const unwatch = display.onVisibilityChange(() => {
    if (display.hidden()) {
      giveUp();
      last = undefined;
    } else if (waiting !== undefined) {
      ask();
    }
  });
  // The app watches the run's display for as long as the loop plays it.
  const follow = followerOf(played);
  follow?.(own.display);
  return yield* Effect.ensuring(
    Effect.forever(
      Effect.flatMap(next, (now) => {
        const delta = last === undefined ? 0 : Math.max(0, (now - last) / 1000);
        last = now;
        return advance(delta);
      }),
      // The display paces the loop: the next frame is asked for in this one.
      { disableYield: true }
    ),
    Effect.sync(() => {
      unwatch();
      follow?.(undefined);
    })
  );
});

/**
 * Runs the frame loop, which follows the display until interrupted. Each time
 * a frame is due, it runs the ticks due at a fixed `hz`, then the app's frame
 * stage, as `fixedStep` does. In a page, a frame is due once per repaint, with
 * `requestAnimationFrame`.
 *
 *   const app = yield* Effect.acquireRelease(
 *     App.make(App.define({ plugins: [Game] })),
 *     (made) => made.close
 *   )
 *   yield* Driver.frames(app, { hz: 60 })
 *
 * It does not close the app it is given, which belongs to whatever made it.
 * `Driver.run` is the loop that makes its app and closes it.
 *
 * A session runs the ticks due at its own `hz`, and `frames` takes neither
 * `hz` nor `ticks` for it:
 *
 *   yield* Driver.frames(yield* Session.connect(session, room, { channel: "duel" }))
 *
 * - The first frame draws the game as it is and runs no tick. Time is
 *   measured from it.
 * - While the tab is hidden, the loop requests no frames, and the hidden time
 *   doesn't count. A game that becomes visible again resumes where it was.
 * - Interrupting the fiber that runs it cancels its pending frame request and
 *   stops watching the tab, so nothing is left running.
 * - If a tick or a frame fails or dies, it stops the same way and fails or
 *   dies with it.
 * - With `ticks: "whenNeeded"`, for a game that moves only when its player
 *   does, every frame is drawn but a tick runs only while something is waiting
 *   for one:
 *
 *     yield* Driver.frames(app, { hz: 60, ticks: "whenNeeded" })
 *
 * It reaches the screen through `Display`, which a test can replace.
 *
 * @category Running
 */
export function frames<E>(
  app: Tickable<E>,
  options: StepOptions
): Effect.Effect<never, E>;
export function frames<E>(
  session: Paced<E>,
  options?: PacedOptions
): Effect.Effect<never, E>;
export function frames<E>(
  target: Tickable<E> | Paced<E>,
  options?: StepOptions | PacedOptions
): Effect.Effect<never, E> {
  return loop(paceOf(target, options), target);
}

/**
 * What `Driver.run` closes when it ends, beside the app it makes: a session,
 * or a session connected to a room.
 *
 * @category Models
 */
export interface Closes {
  /** Lets go of everything it opened. */
  readonly close: Effect.Effect<void>;
}

/**
 * Runs what `made` makes until interrupted, and closes it however it ends.
 * While `paused` says so, it runs frames and no tick. It plays on `display`,
 * the display of its run, or on one of its own.
 */
const runMade = <E3, A extends (Tickable<E3> | Paced<E3>) & Closes, E, R>(
  made: Effect.Effect<A, E, R>,
  options: StepOptions | PacedOptions | undefined,
  paused: () => boolean = () => false,
  display?: DriverDisplay.OwnDisplay
): Effect.Effect<never, E | E3, Exclude<R, Scope.Scope>> =>
  // Closed however the loop ends, with nothing between the making and it
  // that an interruption could slip into.
  Effect.scoped(
    Effect.uninterruptibleMask((restore) =>
      Effect.flatMap(restore(made), (target) =>
        Effect.ensuring(
          restore(
            loop({ ...paceOf(target, options), paused }, target, display)
          ),
          target.close
        )
      )
    )
  );

/**
 * Runs a game until interrupted: makes its app, runs it, and closes the app
 * when it ends. It is a game's usual entry point.
 *
 *   const Duel = App.define({ plugins: [Game] })
 *   Browser.runMain(Driver.run(Duel, { hz: 60 }).pipe(Seed.withSeed(1)), {
 *     target: canvas,
 *   })
 *
 * It takes the options of `App.make` beside its own, a `save` among them.
 * Give a new game its seed with `Seed.withSeed`. With no seed and no save,
 * the run draws a fresh seed. It runs `frames` on the app it makes: once
 * per repaint, the ticks due at `hz`, then the frame stage. It never ends
 * on its own. A program that
 * makes its app itself runs `frames` instead, and closes the app itself. A
 * UI that starts, pauses and stops runs of a game uses `Driver.start`.
 *
 * Interrupting it stops the loop and closes the app. No frame is left
 * requested, no device is listened to, and everything the plugins' layers
 * acquired is released. It also closes the app when a tick or a frame fails
 * or dies. The platform's `runMain` interrupts it when the page closes or the
 * process is told to stop.
 *
 * A program that does something with the app as it runs, such as keeping
 * its saves, starts it with `Driver.start`, which hands back the app.
 *
 * Provide what the game needs from outside to `Driver.run` as a whole, so it
 * stays provided for as long as the game runs. It fails with what making the
 * app, a tick or a frame fails with, so a program catches what the
 * game's systems fail with by its tag, and dies with what one of them dies
 * with.
 *
 * Outside a page, the display is a timer, so
 * `NodeRuntime.runMain(Driver.run(...))` runs the same game under Node.
 *
 * Given an effect that makes a session connected to a channel of its room,
 * it runs at the session's own `hz`, and takes neither `hz` nor `ticks`. It
 * closes the connection when it ends, and the connection's `close` closes
 * the session and its channel. It fails with what the session's tick fails with: what the
 * game's systems fail with, `Drift.Unlike`, `Drift.Drifted`,
 * `Save.Refused`, `Session.AwayTooLong` and `Room.Closed`.
 *
 * @category Running
 */
export function run<
  S extends App.Systems = readonly [],
  H extends App.Handlers = readonly [],
  P extends App.Plugins = readonly [],
  SV extends Save.Save | undefined = undefined,
>(
  game: App.Game<S, H, P>,
  options: StepOptions & App.StartOptions<SV>
): Effect.Effect<
  never,
  | Plugin.ErrorOf<P[number]>
  | (SV extends Save.Save ? Save.LoadRefused : never)
  | App.TickError<S, P>,
  Exclude<App.External<S, H, P>, Scope.Scope>
>;
export function run<A extends Paced<unknown> & Closes, E, R>(
  session: Effect.Effect<A, E, R>,
  options?: PacedOptions
): Effect.Effect<never, E | FailureOf<A>, Exclude<R, Scope.Scope>>;
export function run<
  S extends App.Systems,
  H extends App.Handlers,
  P extends App.Plugins,
  E,
  R,
  E3,
>(
  target: App.Game<S, H, P> | Effect.Effect<Paced<E3> & Closes, E, R>,
  options?: (StepOptions | PacedOptions) &
    App.StartOptions<Save.Save | undefined>
) {
  return Effect.isEffect(target)
    ? runMade<E3, Paced<E3> & Closes, E, R>(target, options)
    : runMade<
        App.TickError<S, P>,
        App.App<App.TickError<S, P>, App.AllHandlers<H, P>>,
        Plugin.ErrorOf<P[number]> | Save.LoadRefused,
        App.External<S, H, P>
      >(App.make(target, options), options);
}

/**
 * What `Driver.start` hands back: the app it made, and what a UI needs to
 * pause, resume and stop the run.
 *
 * @typeParam A the app, or the session connected to its room
 * @typeParam E what a tick or a frame fails with
 * @typeParam U its bridge, or `undefined` for a game without `View.plugin`
 *
 * @category Models
 */
export interface Running<A, E = never, U = undefined> {
  /** The app the run made. The run closes it when it stops. */
  readonly app: A;
  /**
   * The bridge the run's app hands its UI, for a game with `View.plugin`: its
   * views to read with `changes`, its events to hear with `events`, and its
   * actions to `send`. It is `undefined` for a game without `View.plugin`,
   * whose type says so. A session's is `undefined` when its game lists no
   * `View.plugin`.
   */
  readonly ui: U;
  /**
   * Pauses the run. A paused run runs no tick and no input stage, and the
   * game stands still. Its frame stage runs each frame as before:
   * `Frame.time` and `Frame.delta` go on, and `Frame.alpha` stays where it
   * was. Pausing a paused run does nothing.
   */
  readonly pause: Effect.Effect<void>;
  /**
   * Resumes a paused run. The time it was paused doesn't count: the ticks
   * owed start from the first frame after it. Resuming a run that isn't
   * paused does nothing.
   */
  readonly resume: Effect.Effect<void>;
  /** Whether the run is paused. */
  readonly paused: boolean;
  /**
   * Sets the run aside, for another run to play in its place: the program
   * hides the run's display, as a hidden tab hides it. The run and its app
   * do what they do while their tab is hidden, since its app's plugins read
   * `Driver.Display` as that display. It asks for no frame, so no tick, no
   * input stage and no frame stage runs and it draws nothing, and its music
   * falls silent but for a channel another run has played on since. Its app
   * stays open and its world stays as it was. Setting aside a run set aside,
   * or one that has stopped, does nothing.
   *
   * A session set aside goes on with its ticks, since its peers wait for
   * them. It runs no frame stage, reads no device and plays no sound.
   */
  readonly setAside: Effect.Effect<void>;
  /**
   * Brings back a run set aside: its display is shown again, unless the tab
   * hides it still, and the run goes on as after a tab shown again. It is
   * where it stood, paused if it was, with no tick owed for the time away:
   * its first frame back draws and runs no tick. The game holds what its
   * devices hold then, with no press and no release, as `Input.Report`'s
   * `unseen` says. Its music plays what the game asks for from its next
   * frame, from the top of the track, even if another run played on its
   * channel meanwhile, and that run stopping later leaves it playing. A
   * track that played once isn't played again. Bringing back a run that
   * isn't aside does nothing.
   */
  readonly bringBack: Effect.Effect<void>;
  /**
   * Whether the run is set aside, which hides its display whether its tab is
   * shown or not. A run that has stopped isn't.
   */
  readonly aside: boolean;
  /**
   * Stops the run, as closing the scope it was started in does: the loop
   * stops, and the app is closed. Stopping a run that has stopped does
   * nothing.
   */
  readonly stop: Effect.Effect<void>;
  /**
   * Waits for the run to end. It fails or dies with what a tick or a frame
   * fails or dies with, once the run has closed the app, and is interrupted
   * when the run is stopped.
   */
  readonly join: Effect.Effect<never, E>;
}

/**
 * The bridge of a session's app: `undefined` when its game lists no
 * `View.plugin`, which a session's type doesn't say.
 */
type SessionBridge<A> = A extends {
  readonly app: App.Steered<infer _E, infer HU>;
}
  ? View.Bridge<HU extends Action.AnyHandler ? HU["action"] : never> | undefined
  : undefined;

/**
 * Runs what `made` makes as `runMade` does, in a fiber of the scope, and
 * hands back the run once its app is made, with the bridge its app handed
 * its UI.
 */
const startMade = <E3, A extends (Tickable<E3> | Paced<E3>) & Closes, E, R, U>(
  made: Effect.Effect<A, E, R>,
  options: StepOptions | PacedOptions | undefined
): Effect.Effect<Running<A, E3, U>, E, R | Scope.Scope> =>
  // A start interrupted while it makes the app stops its run, with nothing
  // between the fork and the wait that an interruption could slip into.
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      let paused = false;
      // The run's display, which a hidden tab hides, and so does setting
      // the run aside.
      const own = DriverDisplay.ownDisplay(yield* Display);
      // What the app hands its UI as it is made, with `View.plugin`.
      let ui: unknown;
      // The app, or why it wasn't made, which the start succeeds or fails
      // with. The run itself fails only as a tick or a frame does.
      const making = yield* Deferred.make<A, E>();
      const fiber = yield* Effect.forkScoped(
        runMade<E3, A, never, R>(
          made.pipe(
            Effect.provideService(Ui, (bridge) => {
              ui = bridge;
            }),
            Effect.onExit((exit) => Deferred.done(making, exit)),
            Effect.catchCause(() => Effect.interrupt)
          ),
          options,
          () => paused,
          own
        ),
        { startImmediately: true }
      );
      // A run forked into a scope that is closed already never starts.
      fiber.addObserver(() => Deferred.doneUnsafe(making, Effect.interrupt));
      const app = yield* Effect.onInterrupt(
        restore(Deferred.await(making)),
        () => Fiber.interrupt(fiber)
      );
      return {
        app,
        ui: ui as U,
        pause: Effect.sync(() => {
          paused = true;
        }),
        resume: Effect.sync(() => {
          paused = false;
        }),
        get paused() {
          return paused;
        },
        setAside: Effect.sync(() => {
          if (fiber.pollUnsafe() === undefined) {
            own.setAside(true);
          }
        }),
        bringBack: Effect.sync(() => own.setAside(false)),
        get aside() {
          return own.aside && fiber.pollUnsafe() === undefined;
        },
        stop: Fiber.interrupt(fiber),
        join: Fiber.join(fiber),
      };
    })
  );

/**
 * Starts a game and hands back its run, for a UI that starts, pauses and
 * stops it. It makes the app and runs it as `Driver.run` does, in a fiber of
 * the scope it is started in, and succeeds with the app and its controls
 * once the app is made.
 *
 *   const run = yield* Driver.start(Duel, { hz: 60 }).pipe(Seed.withSeed(1))
 *   yield* run.pause
 *   yield* run.resume
 *   yield* run.setAside    // another run plays on its canvas
 *   yield* run.bringBack
 *   yield* run.stop
 *
 * It takes the options of `Driver.run`.
 *
 * For a game with `View.plugin`, the run hands back the bridge its app made,
 * as `ui`: a UI reads the game's views with `run.ui.changes(Hud)`, hears its
 * events with `run.ui.events(Ended)`, and sends actions with
 * `run.ui.send(Start)`. For a game without it, `ui` is `undefined`.
 *
 * The run belongs to the scope it is started in. Closing the scope stops it
 * as `stop` does: the loop stops, no frame is left requested, and the app is
 * closed. A run started in the scope of a program that `Browser.runMain`
 * runs is stopped when the page closes.
 *
 * - A paused run runs no tick and no input stage, so the game stands still.
 *   Its frame stage runs each frame, with `Frame.time` going on and
 *   `Frame.alpha` held, so what a frame system animates on its own clock,
 *   such as a sky or a camera, goes on. The app stays open: its devices are
 *   listened to, and the page's sound goes on, music included.
 * - The time a run was paused doesn't count. Ticks are owed again from the
 *   first frame after `resume`, so the game doesn't catch up.
 * - While its tab is hidden, a run asks for no frame, paused or not.
 * - When a tick or a frame fails or dies, the run closes its app, and `join`
 *   fails or dies with it. Nothing else reports it.
 * - Runs started in one scope run side by side, each with its own loop and
 *   its own app. Pausing or stopping one leaves the others as they are.
 * - A paused run still draws. A program that plays a match in a second run
 *   sets its own aside before the match starts, so that only the match
 *   draws, and brings it back after. A run set aside is a run whose display
 *   the program hides: it does what it does while its tab is hidden, and
 *   comes back as a tab shown again does, where it stood, with what its
 *   plugins' layers acquired, its frame stage's time and the fields no save
 *   holds. A session's peers wait for its ticks, so a session set aside
 *   goes on with them, and only its frame stage, devices and sound stop.
 *
 * It fails with what making the app fails with. Given an effect that makes a
 * session connected to its room, it runs the session at its own `hz`,
 * as `Driver.run` does, and takes neither `hz` nor `ticks`.
 *
 * @category Running
 */
export function start<
  S extends App.Systems = readonly [],
  H extends App.Handlers = readonly [],
  P extends App.Plugins = readonly [],
  SV extends Save.Save | undefined = undefined,
>(
  game: App.Game<S, H, P>,
  options: StepOptions & App.StartOptions<SV>
): Effect.Effect<
  Running<
    App.App<App.TickError<S, P>, App.AllHandlers<H, P>>,
    App.TickError<S, P>,
    View.BridgeOf<H, P>
  >,
  Plugin.ErrorOf<P[number]> | (SV extends Save.Save ? Save.LoadRefused : never),
  App.External<S, H, P> | Scope.Scope
>;
export function start<A extends Paced<unknown> & Closes, E, R>(
  session: Effect.Effect<A, E, R>,
  options?: PacedOptions
): Effect.Effect<
  Running<A, FailureOf<A>, SessionBridge<A>>,
  E,
  R | Scope.Scope
>;
export function start<
  S extends App.Systems,
  H extends App.Handlers,
  P extends App.Plugins,
  E,
  R,
  E3,
>(
  target: App.Game<S, H, P> | Effect.Effect<Paced<E3> & Closes, E, R>,
  options?: (StepOptions | PacedOptions) &
    App.StartOptions<Save.Save | undefined>
) {
  return Effect.isEffect(target)
    ? startMade<E3, Paced<E3> & Closes, E, R, unknown>(target, options)
    : startMade<
        App.TickError<S, P>,
        App.App<App.TickError<S, P>, App.AllHandlers<H, P>>,
        Plugin.ErrorOf<P[number]> | Save.LoadRefused,
        App.External<S, H, P>,
        View.BridgeOf<H, P>
      >(App.make(target, options), options);
}
