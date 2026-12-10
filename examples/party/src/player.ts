/**
 * A player's program: the party's game, and what it does beside it, which a
 * page runs on its canvas and a test runs with no page.
 *
 * `alone` begins the player's own game, which it plays from the first frame
 * and opens to friends when its player asks. `joined` joins a friend's, by
 * the code it is open on. Beside the game, the program follows what the
 * game shows, `Status`, and sends the game's actions as its UI does: it
 * opens the room once its player asked, the leader asks the matchmaker for a
 * match once the lobby begins one, for as long as the party looks, and each
 * player of the match plays it in the match's room once the party's game
 * says where, while the party's room stays open. Once the match is over, the
 * leader gathers the party again, and the next match is the same. A relay
 * gone for longer than `reconnectFor` ends the run, for the leader as for a
 * member, with `Room.Closed`, and the player plays alone again; a member is
 * let go sooner, after its `awayFor`, as `party.ts` says.
 */
import { Session } from "@arcadekit/net";
import { Driver, Seed, Singleton, World } from "arcadekit";
import type { View } from "arcadekit";
import { Effect, Fiber, Option, Predicate, Random, Stream } from "effect";

import { Course, Match, colorsOf } from "./match.ts";
import { Entry, HZ, find, joinRoom } from "./matchmaker.ts";
import type { MatchAddress, Matchmaking } from "./matchmaker.ts";
import {
  Back,
  Found,
  Opened,
  Party,
  PartyGame,
  Status,
  Stopped,
} from "./party.ts";

/** The channel of a party's room its game is played on. */
const CHANNEL = "party";
/**
 * How long, in milliseconds, a member waits for its leader, and the leader
 * for a member, from when the relay says the other's socket closed, before
 * it lets the other go. A page that closes says no word as it goes, so it is
 * how long a member's page shows a party whose leader's page closed before
 * it says the party ended. A leader whose link goes silent while its socket
 * stays open is not let go after it: the relay says nothing of it, and the
 * member waits until the link comes back. Ten seconds is a wait a player
 * bears, and longer than a network takes to come back from a short drop;
 * the kit's minute is for a game that waits for its host to come back.
 */
export const AWAY_FOR = 10_000;

/** The room a party's code names. */
const roomOf = (code: string) => `party-${code}`;
/** The leader a party's code names: the host of its game. */
const leaderOf = (code: string) => code.slice(0, code.lastIndexOf("-"));

/**
 * What a player's program is given: the relay, the matchmaker's room on it,
 * how long its rooms try to connect again, and the player's name.
 */
export interface Options extends Matchmaking {
  readonly me: string;
  /** Hears how each match the player played ended for it. */
  readonly told?: (played: Played) => Effect.Effect<void>;
}

/**
 * How a match ended for a player: its room, map and winner, "" for nobody,
 * the color of each runner, and the player's last tick and hash.
 */
export interface Played {
  readonly me: string;
  readonly room: string;
  readonly map: string;
  readonly winner: string;
  readonly colors: Readonly<Record<string, string>>;
  readonly tick: number;
  readonly hash: number;
}

type Seen = typeof Status.initial;

/** The first of what the party's game shows in which `pick` finds something. */
const first = <A>(ui: View.Bridge, pick: (status: Seen) => A | undefined) =>
  ui
    .changes(Status)
    .pipe(
      Stream.map(pick),
      Stream.filter(Predicate.isNotUndefined),
      Stream.runHead,
      Effect.flatMap(
        Option.match({ onNone: () => Effect.never, onSome: Effect.succeed })
      )
    );

/** The first status the party's game shows that `ok` takes. */
const until = (ui: View.Bridge, ok: (status: Seen) => boolean) =>
  first(ui, (status) => (ok(status) ? status : undefined));

/**
 * Plays a match in its room until its referee ends it, and says how it
 * ended for this player. It runs only the referee's turns, `ahead: 0`: a
 * step shows a trip there and back after the key, and every player ends on
 * the referee's last tick, the one the race ended on.
 */
const playMatch = (options: Options, match: MatchAddress) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { me } = options;
      const room = yield* joinRoom(options, match.room, me);
      const live = yield* Session.join(Match, room, {
        channel: match.channel,
        host: match.host,
        hz: HZ,
        entry: Entry,
        ahead: 0,
        awayFor: AWAY_FOR,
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
        colors: yield* colorsOf(live.app),
        tick: live.app.time.tick,
        hash: (yield* live.app.read(World)).hash(),
      } satisfies Played;
    })
  );

/** What the leader says of how a match went. */
const result = (played: Option.Option<Played>) =>
  Option.match(played, {
    onNone: () => "The match was lost.",
    onSome: ({ winner, map }) =>
      winner === ""
        ? `Nobody ran the race on the ${map}.`
        : `The ${winner} team won on the ${map}.`,
  });

/**
 * Each match the party's game says its player plays: it plays it, and the
 * leader gathers the party again once it is over. A match it can't play,
 * which ended before it came, is one it waits out in the party.
 */
const matches = (ui: View.Bridge<typeof Back>, options: Options) =>
  Effect.forever(
    Effect.gen(function* () {
      const { match, leader } = yield* first(ui, ({ match, leader }) =>
        match !== null && match.players.includes(options.me)
          ? { match, leader }
          : undefined
      );
      const played = yield* Effect.option(
        Effect.tapCause(playMatch(options, match), Effect.logWarning)
      );
      if (Option.isSome(played)) {
        yield* options.told?.(played.value) ?? Effect.void;
      }
      if (leader === options.me) {
        yield* Effect.orDie(ui.send(Back, { result: result(played) }));
      }
      yield* until(ui, (now) => now.match?.room !== match.room);
    })
  );

/**
 * The leader's: each match the lobby begins, it asks the matchmaker for, and
 * says where it plays. A leader that stops looking asks the matchmaker to
 * withdraw the ticket instead, and gathers the party again once it did, or
 * says where the match it was already put in plays.
 */
const finds = (
  ui: View.Bridge<typeof Found | typeof Stopped>,
  options: Options
) =>
  Effect.forever(
    Effect.gen(function* () {
      const ticket = yield* first(
        ui,
        ({ phase, match, map, code, began, players, colors }) =>
          phase === "playing" && match === null && map !== ""
            ? // A ticket of its own for each match.
              { party: `${code}-${began}`, players, colors, map }
            : undefined
      );
      const found = yield* find(
        options,
        ticket,
        until(ui, ({ stopping }) => stopping)
      );
      yield* Option.match(found, {
        onSome: (match) => Effect.orDie(ui.send(Found, match)),
        onNone: () => Effect.orDie(ui.send(Stopped)),
      });
      yield* until(ui, (now) => now.match !== null || now.phase !== "playing");
    })
  );

/**
 * The bridge of a run of the party's game. The game lists `View.plugin`, so
 * its run has one, which the type of a session's run doesn't say.
 */
const bridgeOf = <U>(ui: U | undefined) =>
  ui === undefined
    ? Effect.die(
        new Error("The party's game lists View.plugin: its run has a bridge.")
      )
    : Effect.succeed(ui);

/**
 * The run of the party's game, with what the program does beside it, for
 * as long as the run lasts. The kit's run has no place for work beside it,
 * and its `join` ends with its loop alone, so this is the kit's run with a
 * `join` that ends with that work too, and fails with what it fails with: a
 * canvas hears why a run ended from `join`, and the program's work may fail,
 * as a relay that can't be reached does, which the page says in a sentence.
 */
const beside = <A, E, U, X>(
  run: Driver.Running<A, E, unknown>,
  ui: U,
  side: Effect.Effect<never, X>
) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkScoped(side);
    return {
      app: run.app,
      ui,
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
      join: Effect.raceFirst(run.join, Fiber.join(fiber)),
    } satisfies Driver.Running<A, E | X, U>;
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
    const ui = yield* bridgeOf(run.ui);
    // The room lasts as long as the run, and the game shuts before it goes.
    const opens = Effect.gen(function* () {
      yield* until(ui, ({ asked, code }) => asked && code === "");
      const code = `${options.me}-${(yield* Random.next).toString(36).slice(2, 6)}`;
      const room = yield* joinRoom(options, roomOf(code), options.me);
      yield* live.open(room, {
        channel: CHANNEL,
        entry: Party.entry,
        admit: Party.admit,
        awayFor: AWAY_FOR,
      });
      yield* Effect.addFinalizer(() => live.shut);
      yield* Effect.orDie(ui.send(Opened, { code }));
      // The party lasts as long as its room. The room's `changes` fails with
      // `Room.Closed` once its socket has closed for good, the relay gone
      // for longer than `reconnectFor`, and the run ends with it, which the
      // page says; it ends only as the room is let go, with the run.
      yield* Stream.runDrain(room.changes);
      return yield* Effect.never;
    });
    return yield* beside(
      run,
      ui,
      Effect.raceFirst(
        Effect.scoped(opens),
        Effect.raceFirst(finds(ui, options), matches(ui, options))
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
        const room = yield* joinRoom(options, roomOf(code), options.me);
        return yield* Session.join(PartyGame, room, {
          channel: CHANNEL,
          host: leaderOf(code),
          hz: HZ,
          entry: Party.entry,
          // It runs only its leader's turns: a click in the lobby shows a
          // trip there and back after it, which a menu bears, and what the
          // party's game shows is final as it shows it, such as where a
          // match plays, so nothing waits for its ticks to be.
          ahead: 0,
          awayFor: AWAY_FOR,
        });
      })
    );
    const ui = yield* bridgeOf(run.ui);
    return yield* beside(run, ui, matches(ui, options));
  });
