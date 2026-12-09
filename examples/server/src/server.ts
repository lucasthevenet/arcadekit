/**
 * A dedicated server: a process that joins a room of a relay and hosts the
 * meadow there for whoever comes. It plays nothing itself, and ticks at its
 * rate whether or not anyone is in.
 *
 * It keeps the game in a file: written every five seconds as it runs, and
 * when it stops, and read when it starts. A server begun from its save hears
 * `Session.Resumed` on its first tick, and the meadow takes away the bodies
 * of the players of the run before, none of whom is in this one.
 */
import { existsSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";

import { Room, Session } from "@arcadekit/net";
import { Save, Seed } from "arcadekit";
import { Duration, Effect, Schedule, Semaphore } from "effect";

import { Meadow } from "./game.ts";

/** The server's name in its room, by which each player joins its game. */
export const SERVER = "server";
/** The channel of the room the meadow is played on. */
export const CHANNEL = "meadow";
/** The ticks a second, the same on the server and every player. */
export const HZ = 20;
/** How often the server writes its save as it runs: every five seconds. */
const SAVE_EVERY = HZ * 5;

/** Where a server runs: its relay, its room, and the file it keeps its save in. */
export interface Where {
  readonly relay: string;
  readonly room: string;
  readonly file: string;
}

/** Reads the save `file` holds, or undefined for a server never run before. */
const load = (file: string) =>
  Effect.gen(function* () {
    if (!existsSync(file)) {
      return undefined;
    }
    return yield* Save.decode(yield* Effect.promise(() => readFile(file)));
  });

/**
 * Begins the server, in the current scope: it joins its room and hosts the
 * meadow, from its save if it has one. Its ticks run once `run` does, and
 * end when `run` is interrupted. When the scope closes, the server writes its
 * save, then leaves the game, which ends it for every player in it.
 */
export const serve = Effect.fnUntraced(function* ({
  relay,
  room,
  file,
}: Where) {
  const saved = yield* load(file);
  const joined = yield* Room.join({ relay, room, me: SERVER });
  const options = { channel: CHANNEL, hz: HZ, plays: false };
  const live =
    saved === undefined
      ? yield* Session.host(Meadow, joined, options).pipe(Seed.withSeed(1))
      : yield* Session.host(Meadow, joined, { ...options, save: saved });

  // Takes the save between two ticks, since one taken in a tick dies, and
  // writes it whole: to another file first, which then takes its place.
  const keep = Effect.gen(function* () {
    const bytes = Save.encode(yield* Save.make(live.app));
    yield* Effect.promise(async () => {
      await writeFile(`${file}.new`, bytes);
      await rename(`${file}.new`, file);
    });
  });

  // The ticks and anything that reads the game from outside take turns, one
  // at a time, so that what reads it reads it between two ticks.
  const turn = yield* Semaphore.make(1);
  const between = turn.withPermits(1);
  // How long each tick took, in milliseconds, since the last call to `took`.
  let costs: number[] = [];

  const beat = between(
    Effect.gen(function* () {
      const began = performance.now();
      yield* live.tick();
      costs.push(performance.now() - began);
      if (live.app.time.tick % SAVE_EVERY === 0) {
        yield* keep;
      }
    }).pipe(
      // An interruption waits for the tick to end: the server stops between
      // two ticks, and its last save is of a whole one.
      Effect.uninterruptible
    )
  );

  yield* Effect.addFinalizer(() =>
    between(
      Effect.gen(function* () {
        yield* keep;
        yield* live.leave;
        // It ticks on for a second before it lets its room go, which drops
        // what the socket has yet to write: the word that the game ended
        // goes out, and a player that missed it is told again when it
        // speaks.
        for (let i = 0; i < HZ; i++) {
          yield* live.tick();
          yield* Effect.sleep(1000 / HZ);
        }
      })
    ).pipe(Effect.orDie)
  );

  return {
    /** The server's game, which `between` reads. */
    app: live.app,
    /** Runs `effect` between two of the server's ticks. */
    between,
    /** How long each tick took since the last call, in milliseconds. */
    took: () => {
      const since = costs;
      costs = [];
      return since;
    },
    /**
     * Ticks the game at its rate until interrupted, on a timer of its own:
     * `Driver.interval` would tick it too, but leaves no place between two
     * ticks for the save and for what reads the game.
     */
    run: Effect.schedule(beat, Schedule.fixed(Duration.millis(1000 / HZ))),
  };
});

/** A server `serve` began. */
export type Server = Effect.Success<ReturnType<typeof serve>>;
