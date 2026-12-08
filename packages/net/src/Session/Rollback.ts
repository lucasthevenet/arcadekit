import * as Action from "arcadekit/Action";
import type * as App from "arcadekit/App";
import type * as Save from "arcadekit/Save";
import * as Timeline from "arcadekit/Timeline";
import { Effect, Exit } from "effect";

/**
 * Returns the hash check an app's log recorded at the tick the app is at,
 * if it recorded one there: after a tick, the one its `hashEvery` asked for.
 *
 * @internal
 */
export const recorded = (
  app: Pick<App.Any, "actionLog" | "time">
): number | undefined => {
  const last = app.actionLog.at(-1);
  return last !== undefined &&
    Action.isHashCheck(last) &&
    last.tick === app.time.tick
    ? last.hash
    : undefined;
};

/**
 * What a session that runs ahead keeps to go back with: the game as it was
 * before each tick it ran unsure of, and how often it went back. A session
 * every peer orders keeps one, and so does a peer of a host that runs ahead
 * of it. Each says what a tick is run with, and which ticks it is sure of.
 *
 * @internal
 */
export interface Rollback<E> {
  /**
   * Runs the tick the app is at with what `deliver` queues for it, and tells
   * the session the hash check the tick recorded, if it did. Unless `sure`,
   * it keeps the game as it was first, to go back to: it fails with
   * `Save.Refused` when the game can't be captured, and the tick doesn't run
   * then.
   */
  readonly run: (
    sure: boolean,
    deliver: () => void
  ) => Effect.Effect<void, E | Save.Refused>;
  /**
   * Goes back to before the tick `from`, which it ran unsure of, and runs
   * each tick again with `step` up to the tick `to`, or until `step`
   * succeeds with false. It fails when a tick didn't run at all, and
   * otherwise succeeds with how the first tick that failed failed, if one
   * did, so that the session sees what the ticks it ran again changed
   * first.
   */
  readonly back: (
    from: number,
    to: number,
    step: Effect.Effect<boolean, E | Save.Refused>
  ) => Effect.Effect<
    Exit.Exit<never, E | Save.Refused> | undefined,
    E | Save.Refused
  >;
  /** Forgets the game as it was before each tick before `final`, which no rewind goes back past. */
  readonly prune: (final: number) => void;
  /** How many moments it keeps: one for each tick it ran unsure of that isn't final yet. */
  readonly kept: number;
  /** How many times it went back. */
  readonly rewinds: number;
  /** How many ticks it ran again in all. */
  readonly resimulated: number;
}

/**
 * Keeps what a session that runs ahead goes back with, for the app the
 * reins step, ticks of `delta` seconds, and tells `took` each hash check a
 * tick recorded.
 *
 * @internal
 */
export const rollback = <E, HU>(
  reins: App.Reins<E, HU>,
  delta: number,
  took: (tick: number, hash: number) => void
): Rollback<E> => {
  const { app } = reins;
  // The game as it was before each tick run unsure of, to go back to.
  const moments = new Map<number, Timeline.Moment>();
  let rewinds = 0;
  let resimulated = 0;

  const run = Effect.fnUntraced(function* (sure: boolean, deliver: () => void) {
    const tick = app.time.tick;
    if (sure) {
      moments.delete(tick);
    } else {
      moments.set(tick, yield* Timeline.capture(app));
    }
    deliver();
    const exit = yield* Effect.exit(reins.tick(delta));
    // The hash check the tick recorded, if it did.
    const hash = recorded(app);
    if (hash !== undefined) {
      took(app.time.tick, hash);
    }
    return yield* exit;
  });

  const back = Effect.fnUntraced(function* (
    from: number,
    to: number,
    step: Effect.Effect<boolean, E | Save.Refused>
  ) {
    yield* Timeline.rewind(app, moments.get(from)!, { again: true });
    rewinds++;
    let failed: Exit.Exit<never, E | Save.Refused> | undefined;
    while (app.time.tick < to) {
      const tick = app.time.tick;
      const exit = yield* Effect.exit(step);
      resimulated++;
      if (Exit.isFailure(exit)) {
        failed ??= Exit.failCause(exit.cause);
        if (app.time.tick === tick) {
          // The tick did not run at all: it could not be captured.
          return yield* failed;
        }
      } else if (!exit.value) {
        break;
      }
    }
    return failed;
  });

  return {
    run,
    back,
    prune(final) {
      // A peer that runs nothing ahead keeps nothing, and pays for no look.
      if (moments.size === 0) {
        return;
      }
      for (const tick of moments.keys()) {
        if (tick < final) {
          moments.delete(tick);
        }
      }
    },
    get kept() {
      return moments.size;
    },
    get rewinds() {
      return rewinds;
    },
    get resimulated() {
      return resimulated;
    },
  };
};
