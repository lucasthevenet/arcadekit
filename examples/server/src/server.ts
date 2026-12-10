/**
 * A dedicated server: a process that joins a room of a relay and hosts the
 * meadow there for whoever comes. It plays nothing itself, and ticks at its
 * rate whether or not anyone is in.
 *
 * It keeps the game in a file named after its room, `<room>.save`: written
 * every five seconds as it runs, and when it stops, and read when it starts.
 * Two servers on two rooms in one folder keep two files, and a room whose
 * name is not a plain file name is refused. A server begun from
 * its save hears `Session.Resumed` on its first tick, and the meadow takes
 * away the bodies of the players of the run before, none of whom is in this
 * one.
 */
import { existsSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { Room, Session } from "@arcadekit/net";
import { Save, Seed } from "arcadekit";
import { Data, Duration, Effect, Schedule, Semaphore } from "effect";

import { Meadow } from "./game.ts";

/** The server's name in its room, by which each player joins its game. */
export const SERVER = "server";
/** The channel of the room the meadow is played on. */
export const CHANNEL = "meadow";
/** The ticks a second, the same on the server and every player. */
export const HZ = 20;
/** How often the server writes its save as it runs: every five seconds. */
const SAVE_EVERY = HZ * 5;

/** Where a server runs: its relay, its room, and the folder it keeps its save in. */
export interface Where {
  readonly relay: string;
  readonly room: string;
  readonly folder: string;
}

/**
 * A room whose name is not a plain file name, which `serve` refuses: it
 * keeps its save in a file named after its room, and "a/b" would put it in a
 * folder that may not be there, "../a" outside its folder.
 */
export class NotAFileName extends Data.TaggedError("ServerNotAFileName")<{
  readonly room: string;
}> {
  override get message(): string {
    return `The server keeps its save in a file named after its room, and "${this.room}" is not a plain file name: name the room without "/" or "\\", and other than "." or "..".`;
  }
}

/** Whether `room` names a file of its own in a folder. */
const plain = (room: string) =>
  room !== "" &&
  room !== "." &&
  room !== ".." &&
  !room.includes("/") &&
  !room.includes("\\") &&
  !room.includes("\0");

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
 * meadow, from its save in `folder` if it has one. Its ticks run once `run`
 * does, and end when `run` is interrupted. When the scope closes, the server
 * writes its save, then leaves the game, which ends it for every player in
 * it. A room whose name is not a plain file name it refuses before it does
 * anything, with `NotAFileName`.
 */
export const serve = Effect.fnUntraced(function* ({
  relay,
  room,
  folder,
}: Where) {
  if (!plain(room)) {
    return yield* new NotAFileName({ room });
  }
  const file = path.join(folder, `${room}.save`);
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
  // at a time, so that what reads several things of it reads them all on one
  // tick: a fiber may give way to another between two of its reads.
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
        // Stands in for a defect of the kit, which a room let go right after
        // `leave` has: it drops the word that the game ended, which the
        // socket has yet to write. A second is time to write it.
        yield* Effect.sleep("1 second");
      })
    ).pipe(Effect.orDie)
  );

  return {
    /** The file it keeps its save in, `<room>.save` in its folder. */
    file,
    /** The tick of the save it began from, or undefined for a new world. */
    began: saved === undefined ? undefined : live.app.time.tick,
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
     * Ticks the game at its rate until interrupted, on a timer of its own
     * rather than a driver's, so that it can say what each tick costs: a
     * driver runs the tick where nothing outside it can time it. The save
     * would find a place between two ticks under a driver too, since a tick
     * runs to its end at once.
     */
    run: Effect.schedule(beat, Schedule.fixed(Duration.millis(1000 / HZ))),
  };
});

/** A server `serve` began. */
export type Server = Effect.Success<ReturnType<typeof serve>>;
