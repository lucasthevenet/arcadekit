/**
 * A player's program: the party's game, and what it does beside it, which a
 * page runs on its canvas and a test runs with no page.
 *
 * `alone` begins the player's own game, which it plays from the first frame
 * and opens to friends when its player asks. `joined` joins a friend's, by
 * the code it is open on. Beside the game, the program follows what the
 * game shows, `Status`: it opens the room once its player asked, the leader
 * asks the matchmaker for a match once the lobby begins one, and each player
 * of the match plays it in the match's room once the party's game says
 * where, while the party's room stays open. Once the match is over, the
 * leader gathers the party again, and the next match is the same.
 */
import { Room, Session } from "@arcadekit/net";
import { Driver, Seed, Singleton, World } from "arcadekit";
import type { App, View } from "arcadekit";
import { Effect, Fiber, Option, Random, Stream } from "effect";

import { Course, Match } from "./match.ts";
import { Entry, HZ, find } from "./matchmaker.ts";
import type { Address, Where } from "./matchmaker.ts";
import { Back, Found, Opened, Party, PartyGame, Status } from "./party.ts";

/** The channel of a party's room its game is played on. */
const CHANNEL = "party";

/** The room a party's code names. */
const roomOf = (code: string) => `party-${code}`;
/** The leader a party's code names: the host of its game. */
const leaderOf = (code: string) => code.slice(0, code.lastIndexOf("-"));

/** What a player's program is given: the relay, the matchmaker's room on it, and the player's name. */
export interface Options extends Where {
  readonly me: string;
  /** Hears how each match the player played ended for it. */
  readonly told?: (played: Played) => Effect.Effect<void>;
}

/** How a match ended for a player: its room, map and winner, and the player's last tick and hash. */
export interface Played {
  readonly me: string;
  readonly room: string;
  readonly map: string;
  readonly winner: string;
  readonly tick: number;
  readonly hash: number;
}

type Seen = typeof Status.initial;

/** What the program reads of the party's game: its views. */
interface Seeing {
  readonly changes: <A>(view: View.View<A>) => Stream.Stream<A>;
}

/** The handlers of a game, whose actions its app takes. */
type Handled<G> =
  G extends App.Game<infer _S, infer H, infer P>
    ? App.AllHandlers<H, P>
    : never;

/** The party's game as the program reaches it: the session, which takes actions and says how far its ticks are final. */
interface Gathering {
  readonly app: Pick<
    App.Steered<unknown, Handled<typeof PartyGame>>,
    "enqueue"
  >;
  readonly confirmed: number;
}

/** The first status the party's game shows that `ok` takes. */
const until = (ui: Seeing, ok: (status: Seen) => boolean) =>
  ui
    .changes(Status)
    .pipe(
      Stream.filter(ok),
      Stream.runHead,
      Effect.flatMap(
        Option.match({ onNone: () => Effect.never, onSome: Effect.succeed })
      )
    );

/**
 * Plays a match in its room until its referee ends it, and says how it
 * ended for this player. It runs only the referee's turns, `ahead: 0`: a
 * step shows a trip there and back after the key, and every player ends on
 * the referee's last tick, the one it won on.
 */
const play = ({ relay, me }: Options, match: Address) =>
  Effect.scoped(
    Effect.gen(function* () {
      const room = yield* Room.join({ relay, room: match.room, me });
      const live = yield* Session.join(Match, room, {
        channel: match.channel,
        host: match.host,
        hz: HZ,
        entry: Entry,
        ahead: 0,
      });
      yield* Driver.frames(live).pipe(
        Effect.catchTag("SessionDropped", () => Effect.void)
      );
      const course = yield* live.app.read(Singleton.Read(Course));
      return {
        me,
        room: match.room,
        map: course.map,
        winner: course.winner,
        tick: live.app.time.tick,
        hash: (yield* live.app.read(World)).hash(),
      } satisfies Played;
    })
  );

/**
 * Each match the party's game says its player plays: it plays it, once the
 * tick that said where is final, and the leader gathers the party again
 * once it is over. A match it can't play, which ended before it came, is
 * one it waits out in the party.
 */
const matches = (live: Gathering, ui: Seeing, options: Options) =>
  Effect.forever(
    Effect.gen(function* () {
      const status = yield* until(
        ui,
        ({ match }) => match?.players.includes(options.me) === true
      );
      const match = status.match!;
      while (live.confirmed < status.at) {
        yield* Effect.sleep(1000 / HZ);
      }
      const played = yield* Effect.option(
        Effect.tapCause(play(options, match), Effect.logWarning)
      );
      if (Option.isSome(played)) {
        yield* options.told?.(played.value) ?? Effect.void;
      }
      if (status.leader === options.me) {
        yield* Effect.orDie(
          live.app.enqueue(Back, {
            result: Option.isSome(played)
              ? `The ${played.value.winner} team won on the ${played.value.map}.`
              : "The match was lost.",
          })
        );
      }
      yield* until(ui, (now) => now.match?.room !== match.room);
    })
  );

/** The leader's: each match the lobby begins, it asks the matchmaker for, and says where it plays. */
const finds = (live: Gathering, ui: Seeing, where: Where) =>
  Effect.forever(
    Effect.gen(function* () {
      const status = yield* until(
        ui,
        ({ phase, match, map }) =>
          phase === "playing" && match === null && map !== ""
      );
      // Never so, as `until` took it: it tells the compiler the map is set.
      if (status.map === "") {
        return;
      }
      const match = yield* find(where, {
        // A ticket of its own for each match.
        party: `${status.code}-${status.began}`,
        players: status.players,
        colors: status.colors,
        map: status.map,
      });
      yield* Effect.orDie(live.app.enqueue(Found, match));
      yield* until(ui, (now) => now.match !== null || now.phase !== "playing");
    })
  );

/** Runs what the program does beside a run, for as long as the run lasts, and ends the run with it. */
const beside = <A, E, U, X>(
  run: Driver.Running<A, E, U>,
  side: Effect.Effect<never, X>
) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkScoped(side);
    return {
      app: run.app,
      ui: run.ui,
      pause: run.pause,
      resume: run.resume,
      get paused() {
        return run.paused;
      },
      setAside: run.setAside,
      bringBack: run.bringBack,
      get aside() {
        return run.aside;
      },
      stop: run.stop,
      join: Effect.raceFirst(run.join, Effect.orDie(Fiber.join(fiber))),
    } satisfies Driver.Running<A, E, U>;
  });

/**
 * Begins the player's own game, alone, from its first frame: a party of
 * one. Once its player asks to go online, it opens the game on a room of a
 * code of its own, which its friends join by, and leads the party.
 */
export const alone = (options: Options) =>
  Effect.gen(function* () {
    const run = yield* Driver.start(
      Session.alone(PartyGame, { me: options.me, hz: HZ }).pipe(
        Seed.withSeed(1)
      )
    );
    const live = run.app;
    const ui = run.ui!;
    // The room lasts as long as the run, and the game shuts before it goes.
    const opens = Effect.gen(function* () {
      yield* until(ui, ({ asked, code }) => asked && code === "");
      const code = `${options.me}-${(yield* Random.next).toString(36).slice(2, 6)}`;
      const room = yield* Room.join({
        relay: options.relay,
        room: roomOf(code),
        me: options.me,
      });
      yield* live.open(room, {
        channel: CHANNEL,
        entry: Party.entry,
        admit: Party.admit,
      });
      yield* Effect.addFinalizer(() => live.shut);
      yield* Effect.orDie(live.app.enqueue(Opened, { code }));
      return yield* Effect.never;
    });
    return yield* beside(
      run,
      Effect.raceFirst(
        Effect.scoped(opens),
        Effect.raceFirst(finds(live, ui, options), matches(live, ui, options))
      )
    );
  });

/**
 * Joins a friend's party by its code: the game its leader opened, as it is
 * now. A join past the party's size is refused, and fails with
 * `Session.JoinRefused`.
 */
export const joined = (options: Options, code: string) =>
  Effect.gen(function* () {
    const run = yield* Driver.start(
      Effect.gen(function* () {
        const room = yield* Room.join({
          relay: options.relay,
          room: roomOf(code),
          me: options.me,
        });
        return yield* Session.join(PartyGame, room, {
          channel: CHANNEL,
          host: leaderOf(code),
          hz: HZ,
          entry: Party.entry,
        });
      })
    );
    return yield* beside(run, matches(run.app, run.ui!, options));
  });
