/**
 * A lobby in a session, as `Lobby.plugin` makes it, over an in-memory room:
 * a host and the peers that join it gather, play a match the lobby begins,
 * come back and play the next, each on the host's world. A peer that comes
 * in reads the lobby from its save, a host refuses one past the most that
 * play, and a game played alone is opened to a friend. A match every peer
 * orders is made from what the lobby holds, on a channel of its own.
 */
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import {
  Action,
  App,
  Driver,
  Input,
  Plugin,
  Random,
  Replay,
  Save,
  Seed,
  Singleton,
  State,
  System,
  View,
  World,
} from "arcadekit";
import { Rng } from "arcadekit/Ecs";
import { Effect, Exit, Scope, Stream } from "effect";
import { SecureRandom } from "effect/crypto";
import { TestClock } from "effect/testing";

import { Ui } from "../../arcadekit/src/ViewServices.ts";
import {
  HZ as COIN_HZ,
  CoinGame,
  DELTA,
} from "../../arcadekit/test/coinGame.ts";
import { Hub, Lobby, Room, Session } from "../src/index.ts";
import { sureOf } from "./hallway.ts";
import { failure, until } from "./hosts.ts";
import { End, Match, Party, Rules, Score } from "./party.ts";
import { players } from "./peers.ts";

const HZ = 60;
const CHANNEL = "party";

/** What a lobby screen does as its players gather: it draws on every tick. */
const Churn = System.tick("party/Churn", function* () {
  (yield* Random).int(0, 9);
});

/** The party's game: its lobby, its rules, a UI's views, and its churn. */
const Gathering = App.define({
  plugins: [
    View.plugin,
    Party,
    Rules,
    Plugin.make("party/Churning", { systems: [Churn] }),
  ],
});

/** Each peer's page, by name: the bridge its app hands its UI. */
type Pages = Map<string, View.Bridge<Action.Any>>;

/** How a peer comes to the party. */
interface Coming {
  /** Where its app hands its UI's bridge, if anywhere. */
  readonly pages?: Pages;
  readonly awayFor?: number;
  readonly watch?: boolean;
  /** What its parts of a match are drawn from: the platform's by default. */
  readonly random?: SecureRandom.SecureRandom["Service"];
  /** The channel of the party's game: `"party"` by default. */
  readonly channel?: string;
  /** Whether it runs ahead as far as a peer does by default, not in lockstep. */
  readonly runsAhead?: boolean;
}

/** Hands the app made in `self` a UI, whose bridge goes to `pages`. */
const shown =
  (name: string, pages: Pages | undefined) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    pages === undefined
      ? self
      : Effect.provideService(self, Ui, (bridge) => {
          pages.set(name, bridge);
        });

/** The host of the party, in `room`. */
const hosting = (room: Room.Room, coming: Coming = {}) =>
  Session.host(Gathering, room, {
    channel: coming.channel ?? CHANNEL,
    hz: HZ,
    hashEvery: 1,
    entry: Party.entry,
    admit: Party.admit,
    ...(coming.awayFor === undefined ? {} : { awayFor: coming.awayFor }),
  }).pipe(Seed.withSeed(5), shown(room.me, coming.pages));

/**
 * The host of the party, in `room`, whose own `admit` takes a second to
 * check a peer, as a matchmaker might, then calls `Party.admit`: before the
 * check as well, if `before`.
 */
const checking = (room: Room.Room, before: boolean) =>
  Session.host(Gathering, room, {
    channel: CHANNEL,
    hz: HZ,
    hashEvery: 1,
    entry: Party.entry,
    admit: (asking) =>
      Effect.andThen(
        before
          ? Effect.andThen(Party.admit(asking), Effect.sleep("1 second"))
          : Effect.sleep("1 second"),
        Party.admit(asking)
      ),
  }).pipe(Seed.withSeed(5));

/** The host of the party, in `room`, which goes on from `save`: a server, unless it `plays`. */
const resuming = (room: Room.Room, save: Save.Save, plays = true) =>
  Session.host(Gathering, room, {
    channel: CHANNEL,
    hz: HZ,
    hashEvery: 1,
    entry: Party.entry,
    admit: Party.admit,
    save,
    plays,
  });

/** A peer that joins the party `host` hosts, in `room`, and runs its turns alone. */
const joining = (room: Room.Room, host: string, coming: Coming = {}) =>
  Session.join(Gathering, room, {
    channel: coming.channel ?? CHANNEL,
    host,
    hz: HZ,
    hashEvery: 1,
    entry: Party.entry,
    ...(coming.runsAhead === true ? {} : { ahead: 0 }),
    ...(coming.awayFor === undefined ? {} : { awayFor: coming.awayFor }),
    ...(coming.watch === undefined ? {} : { watch: coming.watch }),
  }).pipe(shown(room.me, coming.pages), (joined) =>
    coming.random === undefined
      ? joined
      : Effect.provideService(joined, SecureRandom.SecureRandom, coming.random)
  );

type Host = Effect.Success<ReturnType<typeof hosting>>;

/** A peer of the party: its name, its room, the tick it came in at, and its connection. */
interface Seat {
  readonly name: string;
  readonly room: Room.Room;
  readonly start: number;
  readonly connected: Pick<Host, "app" | "drifted" | "leave" | "confirmed"> & {
    readonly tick: () => Effect.Effect<boolean, { readonly _tag: string }>;
  };
}

/** Each of `names` joins the party `host` hosts, as each of `seats` ticks: it dies on one that fails. */
const coming = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  host: string,
  seats: readonly Seat[],
  names: readonly string[],
  options: Coming = {}
) {
  const rooms = yield* Effect.forEach(names, (name) => hub.join(name));
  const done = yield* until(
    hub,
    seats.map((seat) => seat.connected),
    rooms.map((room) => joining(room, host, options))
  );
  return yield* Effect.forEach(done, ({ exit }, at) =>
    Exit.isSuccess(exit)
      ? Effect.succeed<Seat>({
          name: names[at]!,
          room: rooms[at]!,
          start: exit.value.app.time.tick,
          connected: exit.value,
        })
      : Effect.die(failure(exit))
  );
});

/** The party: its host, `host`, and each of `names` that joins it. */
const party = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  host: string,
  names: readonly string[],
  options: Coming = {}
) {
  const room = yield* hub.join(host);
  const seat: Seat = {
    name: host,
    room,
    start: 0,
    connected: yield* hosting(room, options),
  };
  return [seat, ...(yield* coming(hub, host, [seat], names, options))];
});

/**
 * Steps the hub, then each of `seats`, `steps` times, as the clock moves a
 * tick's time. `act` runs before each step.
 */
const play = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  seats: readonly Seat[],
  steps: number,
  act: (step: number) => Effect.Effect<void> = () => Effect.void
) {
  for (let step = 0; step < steps; step++) {
    yield* act(step);
    hub.step();
    for (const seat of seats) {
      yield* Effect.orDie(seat.connected.tick());
    }
    yield* TestClock.adjust(1000 / HZ);
    yield* Effect.yieldNow;
  }
});

/** Steps the hub and every one of `seats` but the host until each is at the host's tick. */
const level = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  host: Seat,
  seats: readonly Seat[]
) {
  const goal = host.connected.app.time.tick;
  for (
    let step = 0;
    step < 200 && seats.some((seat) => seat.connected.app.time.tick < goal);
    step++
  ) {
    hub.step();
    for (const seat of seats) {
      if (seat !== host) {
        yield* Effect.orDie(seat.connected.tick());
      }
    }
  }
});

const held = (seat: Seat) =>
  Effect.map(seat.connected.app.read(Singleton.Read(Party.Held)), (read) => ({
    ...read,
  }));

const phase = (seat: Seat) =>
  Effect.map(
    seat.connected.app.read(State.Reader(Lobby.Phase)),
    (read) => read.value
  );

const match = (seat: Seat) =>
  Effect.map(seat.connected.app.read(Singleton.Read(Match)), (read) => ({
    ...read,
  }));

/** Plays until every one of `seats` is in `wanted`, and dies if one isn't soon. */
const reaching = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  seats: readonly Seat[],
  wanted: "gathering" | "playing"
) {
  for (let step = 0; step < 300; step++) {
    const phases = yield* Effect.forEach(seats, phase);
    if (phases.every((one) => one === wanted)) {
      return;
    }
    yield* play(hub, seats, 1);
  }
  return yield* Effect.die(new Error(`not every peer is ${wanted}`));
});

/** Where a peer stands: its tick, its world's hash, its log and its drift. */
const where = Effect.fnUntraced(function* (seat: Seat) {
  return {
    tick: seat.connected.app.time.tick,
    hash: (yield* seat.connected.app.read(World)).hash(),
    log: seat.connected.app.actionLog,
    drifted: seat.connected.drifted,
  };
});

/**
 * Where each of `seats` stands, and where it stands at the host's tick, with
 * the host's world and its log from the tick it came in at, for
 * `expectAsHost`.
 */
const beside = Effect.fnUntraced(function* (
  host: Seat,
  seats: readonly Seat[]
) {
  const theirs = yield* where(host);
  return {
    stood: yield* Effect.forEach(seats, where),
    asHost: seats.map((seat) => ({
      ...theirs,
      log: theirs.log.filter((entry) => entry.tick >= seat.start),
      drifted: undefined,
    })),
  };
});

/** Checks that each peer is at the host's tick, with its world and its log. */
const expectAsHost = ({
  stood,
  asHost,
}: Effect.Success<ReturnType<typeof beside>>): void => {
  expect(stood).toEqual(asHost);
};

/**
 * Steps the hub and `seat`, which may run past its host, until it is sure of
 * every tick the host ran, and returns what each is sure of: the host's log
 * from the tick the peer came in at, and the peer's, each as far as the
 * host's tick, with the peer's drift, for `expectSureAsHost`.
 */
const sureBeside = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  host: Seat,
  seat: Seat
) {
  const goal = host.connected.app.time.tick;
  for (let step = 0; step < 200 && seat.connected.confirmed < goal; step++) {
    hub.step();
    yield* Effect.orDie(seat.connected.tick());
  }
  return {
    host: {
      log: sureOf(
        host.connected.app.actionLog.filter(
          (entry) => entry.tick >= seat.start
        ),
        goal
      ),
      drifted: undefined,
    },
    peer: {
      log: sureOf(seat.connected.app.actionLog, goal),
      drifted: seat.connected.drifted,
    },
  };
});

/**
 * Checks that a peer is sure of every tick up to its host's, and ran each as
 * the host did: its log is the host's up to there, with a hash check on each
 * tick that says its world was the host's.
 */
const expectSureAsHost = ({
  host,
  peer,
}: Effect.Success<ReturnType<typeof sureBeside>>): void => {
  expect(peer).toEqual(host);
};

/** The hash of `seat`'s recording, played back alone. */
const playedBack = Effect.fnUntraced(function* (seat: Seat) {
  const alone = yield* Replay.verify(
    yield* Replay.record(seat.connected.app),
    Gathering,
    { hashEvery: 1 }
  );
  return (yield* alone.read(World)).hash();
});

/** Each of `seats` scores now and then, at random. */
const scoring = (seats: readonly Seat[], seed: number) => {
  const dice = new Rng(seed);
  return () =>
    Effect.forEach(
      seats,
      (seat) =>
        dice.int(1, 8) === 1
          ? Effect.orDie(
              seat.connected.app.enqueue(Score, { points: dice.int(1, 5) })
            )
          : Effect.void,
      { discard: true }
    );
};

/** What each of `seats` issues, as its app enqueues it. */
const each = (
  seats: readonly Seat[],
  issue: (seat: Seat, at: number) => Effect.Effect<void, Action.InvalidPayload>
) =>
  Effect.forEach(seats, (seat, at) => Effect.orDie(issue(seat, at)), {
    discard: true,
  });

/** The lobby's actions in a log: none of them reaches a peer that came in after them. */
const lobbying = (log: readonly Action.LogEntry[]) =>
  log.filter(
    (entry) =>
      "name" in entry &&
      [Party.Set, Party.Pick, Party.Ready, Party.Begin, Party.Part].some(
        (action) => action.name === entry.name
      )
  );

/** A `SecureRandom` that draws `byte` every time. */
const drawing = (byte: number) =>
  SecureRandom.make((size) => new Uint8Array(size).fill(byte));

/** The most members a host's game held at once, from its log. */
const mostIn = (log: readonly Action.LogEntry[]): number => {
  const inside = new Set<string>();
  let most = 0;
  for (const entry of log) {
    if (Action.isHashCheck(entry) || entry.from === undefined) {
      continue;
    }
    if (entry.name === Session.Joined.name) {
      inside.add(entry.from);
    } else if (entry.name === Session.Left.name) {
      inside.delete(entry.from);
    }
    most = Math.max(most, inside.size);
  }
  return most;
};

/** How `host` refuses a peer past the most that play. */
const tooMany = (host: string) =>
  new Session.JoinRefused({
    host,
    refusal: Lobby.Refused.make({ reason: "too many" }),
  });

/** Plays until the host has asked its players for their parts. */
const asked = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  host: Seat,
  seats: readonly Seat[]
) {
  for (let step = 0; step < 40; step++) {
    if ((yield* held(host)).players.length > 0) {
      return;
    }
    yield* play(hub, seats, 1);
  }
  return yield* Effect.die(new Error("the host asked for no part"));
});

/** `name` joins in a scope of its own, which `crash` closes as its program would end. */
const crashing = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  host: string,
  seats: readonly Seat[],
  name: string,
  options: Coming = {}
) {
  const scope = yield* Scope.make();
  const room = yield* hub.join(name).pipe(Scope.provide(scope));
  const [joined] = yield* until(
    hub,
    seats.map((seat) => seat.connected),
    [joining(room, host, options).pipe(Scope.provide(scope))]
  );
  if (!Exit.isSuccess(joined!.exit)) {
    return yield* Effect.die(failure(joined!.exit));
  }
  const seat: Seat = {
    name,
    room,
    start: joined!.exit.value.app.time.tick,
    connected: joined!.exit.value,
  };
  const crash = Effect.suspend(() => {
    hub.disconnect(name);
    return Scope.close(scope, Exit.void);
  });
  return { seat, crash };
});

describe("a lobby, in a session", () => {
  it.effect("has each player give a part drawn from its own SecureRandom", () =>
    Effect.gen(function* () {
      const hub = Hub.make({ delay: 1 });
      const room = yield* hub.join("ada");
      const host: Seat = {
        name: "ada",
        room,
        start: 0,
        connected: yield* hosting(room).pipe(
          Effect.provideService(SecureRandom.SecureRandom, drawing(1))
        ),
      };
      const [grace] = yield* coming(hub, "ada", [host], ["grace"], {
        random: drawing(2),
      });
      const seats = [host, grace!];
      yield* each(seats, (seat) =>
        seat.connected.app.enqueue(Party.Pick, { hero: "mage" })
      );
      yield* each([host], (seat) =>
        seat.connected.app.enqueue(Party.Set, { map: "dunes" })
      );
      yield* play(hub, seats, 6);
      yield* each([host], (seat) => seat.connected.app.enqueue(Party.Begin));
      yield* reaching(hub, seats, "playing");
      expect((yield* held(grace!)).parts).toEqual({
        ada: 0x01010101,
        grace: 0x02020202,
      });
    })
  );

  it.effect(
    "gathers a host and two peers, who play a match, come back, change the settings and play another, each on the host's world",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 3 }, seed: 3 });
        const seats = yield* party(hub, "ada", ["grace", "edsger"]);
        const [ada, grace, edsger] = seats as [Seat, Seat, Seat];
        yield* each([grace], (seat) =>
          seat.connected.app.enqueue(Party.Set, { map: "dunes" })
        );
        yield* each(seats, (seat, at) =>
          seat.connected.app.enqueue(Party.Pick, {
            hero: at === 1 ? "mage" : "knight",
          })
        );
        // The settings reach the host before anyone is ready for them.
        yield* play(hub, seats, 8);
        yield* each(seats, (seat) => seat.connected.app.enqueue(Party.Ready));
        yield* reaching(hub, seats, "playing");
        const first = yield* Effect.forEach(seats, match);
        // The match began on one tick on every peer, with each of them.
        expect(new Set(first.map(({ began }) => began)).size).toBe(1);
        expect(first[0]).toMatchObject({
          map: "dunes",
          points: { ada: 0, grace: 0, edsger: 0 },
        });
        const firstSeed = (yield* held(ada)).seed;

        yield* play(hub, seats, 300, scoring(seats, 9));
        yield* each([edsger], (seat) => seat.connected.app.enqueue(End));
        yield* reaching(hub, seats, "gathering");
        expect(yield* held(grace)).toMatchObject({
          members: ["ada", "grace", "edsger"],
          settings: { map: "dunes" },
          picks: {
            ada: { hero: "knight" },
            grace: { hero: "mage" },
            edsger: { hero: "knight" },
          },
          ready: [],
          players: [],
        });

        yield* each([edsger], (seat) =>
          seat.connected.app.enqueue(Party.Set, { map: "isles" })
        );
        yield* play(hub, seats, 8);
        yield* each(seats, (seat) => seat.connected.app.enqueue(Party.Ready));
        yield* reaching(hub, seats, "playing");
        const second = yield* match(ada);
        expect(second.map).toBe("isles");
        expect(second.began).toBeGreaterThan(first[0]!.began);
        expect(second.drawn).not.toBe(first[0]!.drawn);
        expect((yield* held(ada)).seed).not.toBe(firstSeed);

        yield* play(hub, seats, 200, scoring(seats, 11));
        yield* level(hub, ada, seats);
        expectAsHost(yield* beside(ada, [grace, edsger]));
        // The host's recording of both matches plays back alone to its
        // world, and a peer's, from the save it came in with, to its own.
        const hash = (yield* where(ada)).hash;
        expect(yield* playedBack(ada)).toBe(hash);
        expect(yield* playedBack(grace)).toBe(hash);
        // Each player gave one part for each match, and no other.
        const parts = ada.connected.app.actionLog.filter(
          (entry) => "name" in entry && entry.name === Party.Part.name
        );
        expect(parts.map((entry) => "from" in entry && entry.from)).toEqual(
          expect.arrayContaining(["ada", "grace", "edsger"])
        );
        expect(parts).toHaveLength(6);
        expect(parts.filter((entry) => "refused" in entry)).toEqual([]);
      })
  );

  it.effect(
    "shows a peer that comes in the lobby as it is, from its save, and each change through its UI, as it does the host's",
    () =>
      Effect.gen(function* () {
        const pages: Pages = new Map();
        const hub = Hub.make({ delay: 1 });
        const seats = yield* party(hub, "ada", ["grace"], { pages });
        const [ada, grace] = seats as [Seat, Seat];
        yield* each([grace], (seat) =>
          seat.connected.app.enqueue(Party.Set, { map: "dunes" })
        );
        yield* each(seats, (seat, at) =>
          seat.connected.app.enqueue(Party.Pick, {
            hero: at === 0 ? "knight" : "mage",
          })
        );
        yield* play(hub, seats, 8);
        yield* each([ada], (seat) => seat.connected.app.enqueue(Party.Ready));
        yield* play(hub, seats, 8);

        const [edsger] = (yield* coming(hub, "ada", seats, ["edsger"], {
          pages,
        })) as [Seat];
        const all = [ada, grace, edsger];
        yield* level(hub, ada, all);
        const scope = yield* Scope.make();
        const pulls = yield* Effect.forEach(all, (seat) =>
          Stream.toPull(pages.get(seat.name)!.changes(Party.View)).pipe(
            Scope.provide(scope)
          )
        );
        const frames = Effect.forEach(all, (seat) =>
          Effect.orDie(seat.connected.app.frame())
        );
        /** What each page was shown last. */
        const shownLast = Effect.forEach(pulls, (pull) =>
          Effect.map(Effect.orDie(pull), (values) => values.at(-1))
        );
        yield* shownLast;
        yield* frames;
        const lobby = {
          phase: "gathering",
          members: ["ada", "grace", "edsger"],
          leader: "ada",
          settings: { map: "dunes" },
          picks: { ada: { hero: "knight" }, grace: { hero: "mage" } },
          ready: ["ada"],
          waitingFor: ["grace", "edsger"],
          players: [],
        };
        expect(yield* shownLast).toEqual([lobby, lobby, lobby]);
        // It read all that from its save: no action of the lobby reached it.
        expect(lobbying(edsger.connected.app.actionLog)).toEqual([]);

        // A UI sends what its player does, and each page is shown it.
        yield* Effect.orDie(
          pages.get("edsger")!.send(Party.Pick, { hero: "mage" })
        );
        yield* play(hub, all, 6);
        yield* level(hub, ada, all);
        yield* frames;
        const picked = {
          ...lobby,
          picks: { ...lobby.picks, edsger: { hero: "mage" } },
        };
        expect(yield* shownLast).toEqual([picked, picked, picked]);
        yield* Scope.close(scope, Exit.void);
      })
  );

  it.effect(
    "refuses a peer past the most that play with the lobby's reason, and lets one watch, whose actions the host drops",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* party(hub, "ada", ["grace", "edsger"]);
        const [ada] = seats as [Seat];
        const room = yield* hub.join("barbara");
        const [refused] = yield* until(
          hub,
          seats.map((seat) => seat.connected),
          [joining(room, "ada")]
        );
        expect(failure(refused!.exit)).toEqual(
          new Session.JoinRefused({
            host: "ada",
            refusal: Lobby.Refused.make({ reason: "too many" }),
          })
        );
        expectTypeOf<
          Extract<
            Effect.Error<ReturnType<typeof joining>>,
            { readonly _tag: "SessionJoinRefused" }
          >
        >().toEqualTypeOf<Session.JoinRefused<Lobby.Refused>>();

        const [watching] = yield* until(
          hub,
          seats.map((seat) => seat.connected),
          [joining(room, "ada", { watch: true })]
        );
        expect(Exit.isSuccess(watching!.exit)).toBe(true);
        if (Exit.isSuccess(watching!.exit)) {
          yield* Effect.orDie(watching!.exit.value.app.enqueue(Party.Ready));
          yield* Effect.orDie(watching!.exit.value.tick());
        }
        yield* play(hub, seats, 10);
        expect((yield* held(ada)).members).toEqual(["ada", "grace", "edsger"]);
        expect(
          ada.connected.app.actionLog.filter(
            (entry) => "from" in entry && entry.from === "barbara"
          )
        ).toEqual([]);
      })
  );

  it.effect(
    "lets a peer in while a match plays, which watches it in its world and plays the next",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 2 }, seed: 4 });
        const seats = yield* party(hub, "ada", ["grace"]);
        const [ada, grace] = seats as [Seat, Seat];
        yield* each([ada], (seat) =>
          seat.connected.app.enqueue(Party.Set, { map: "dunes" })
        );
        yield* each(seats, (seat) =>
          seat.connected.app.enqueue(Party.Pick, { hero: "knight" })
        );
        yield* play(hub, seats, 8);
        yield* each(seats, (seat) => seat.connected.app.enqueue(Party.Ready));
        yield* reaching(hub, seats, "playing");
        yield* play(hub, seats, 30, scoring(seats, 5));

        const [edsger] = (yield* coming(hub, "ada", seats, ["edsger"])) as [
          Seat,
        ];
        const all = [ada, grace, edsger];
        yield* play(hub, all, 30, scoring(all, 6));
        yield* level(hub, ada, all);
        expect(yield* held(edsger)).toMatchObject({
          members: ["ada", "grace", "edsger"],
          players: ["ada", "grace"],
        });
        expect(Object.keys((yield* match(edsger)).points)).toEqual([
          "ada",
          "grace",
        ]);
        expectAsHost(yield* beside(ada, [grace, edsger]));
        // It gave no part for the match it watched.
        expect(
          ada.connected.app.actionLog.filter(
            (entry) =>
              "name" in entry &&
              entry.name === Party.Part.name &&
              "refused" in entry
          )
        ).toEqual([]);

        // The next match it plays.
        yield* each([grace], (seat) => seat.connected.app.enqueue(End));
        yield* reaching(hub, all, "gathering");
        yield* each([edsger], (seat) =>
          seat.connected.app.enqueue(Party.Pick, { hero: "mage" })
        );
        yield* each(all, (seat) => seat.connected.app.enqueue(Party.Ready));
        yield* reaching(hub, all, "playing");
        expect((yield* held(ada)).players).toEqual(["ada", "grace", "edsger"]);
        yield* level(hub, ada, all);
        expectAsHost(yield* beside(ada, [grace, edsger]));
      })
  );

  it.effect(
    "waits for no peer that vanished while it gathers, and plays on as one leaves a match",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* party(hub, "ada", ["grace", "edsger"], {
          awayFor: 2_000,
        });
        const [ada, grace] = seats as [Seat, Seat];
        yield* each([ada], (seat) =>
          seat.connected.app.enqueue(Party.Set, { map: "dunes" })
        );
        yield* each(seats, (seat) =>
          seat.connected.app.enqueue(Party.Pick, { hero: "knight" })
        );
        yield* play(hub, seats, 8);
        // Edsger vanishes. Ada and grace are ready, and the lobby waits for
        // it until the host lets it go.
        hub.disconnect("edsger");
        const two = [ada, grace];
        yield* each(two, (seat) => seat.connected.app.enqueue(Party.Ready));
        yield* play(hub, two, 30);
        expect(yield* phase(ada)).toBe("gathering");
        yield* reaching(hub, two, "playing");
        expect(yield* held(ada)).toMatchObject({
          members: ["ada", "grace"],
          players: ["ada", "grace"],
        });
        expect((yield* match(ada)).went).toEqual(["edsger, vanished"]);

        // Grace leaves as the match plays: who plays it stays as it began,
        // and the game is told she went.
        yield* play(hub, two, 20, scoring(two, 3));
        const [left] = yield* until(
          hub,
          [ada.connected],
          [grace.connected.leave]
        );
        expect(left!.exit).toEqual(Exit.succeed(true));
        yield* play(hub, [ada], 5);
        expect(yield* held(ada)).toMatchObject({
          members: ["ada"],
          players: ["ada", "grace"],
        });
        expect((yield* match(ada)).went).toEqual(["edsger, vanished", "grace"]);
        yield* each([ada], (seat) => seat.connected.app.enqueue(End));
        yield* play(hub, [ada], 3);
        expect(yield* held(ada)).toMatchObject({
          members: ["ada"],
          players: [],
          ready: [],
        });
      })
  );

  it.effect(
    "gathers in a game played alone, which a friend joins once it is opened, and begins a match with it",
    () =>
      Effect.gen(function* () {
        const pages: Pages = new Map();
        const hub = Hub.make({ delay: 1 });
        const alone = yield* Session.alone(Gathering, {
          me: "ada",
          hz: HZ,
          hashEvery: 1,
        }).pipe(Seed.withSeed(5), shown("ada", pages));
        const room = yield* hub.join("ada");
        const ada: Seat = { name: "ada", room, start: 0, connected: alone };
        yield* Effect.orDie(alone.app.enqueue(Party.Set, { map: "dunes" }));
        yield* Effect.orDie(alone.app.enqueue(Party.Pick, { hero: "knight" }));
        yield* Effect.orDie(alone.app.enqueue(Party.Ready));
        yield* play(hub, [ada], 5);
        // Alone, one is too few for a match.
        expect(yield* held(ada)).toMatchObject({
          members: ["ada"],
          ready: ["ada"],
          players: [],
        });

        yield* alone.open(room, {
          channel: CHANNEL,
          entry: Party.entry,
          admit: Party.admit,
        });
        const [grace] = (yield* coming(hub, "ada", [ada], ["grace"], {
          pages,
        })) as [Seat];
        const both = [ada, grace];
        yield* level(hub, ada, both);
        yield* Effect.orDie(grace.connected.app.frame());
        expect(pages.get("grace")!.get(Party.View)).toBe(Party.View.initial);
        const pull = yield* Stream.toPull(
          pages.get("grace")!.changes(Party.View)
        );
        yield* Effect.orDie(pull);
        yield* Effect.orDie(grace.connected.app.frame());
        expect((yield* Effect.orDie(pull)).at(-1)).toMatchObject({
          members: ["ada", "grace"],
          settings: { map: "dunes" },
          ready: ["ada"],
          waitingFor: ["grace"],
        });

        yield* Effect.orDie(
          pages.get("grace")!.send(Party.Pick, { hero: "mage" })
        );
        yield* Effect.orDie(pages.get("grace")!.send(Party.Ready));
        yield* reaching(hub, both, "playing");
        expect((yield* match(grace)).points).toEqual({ ada: 0, grace: 0 });
        yield* level(hub, ada, both);
        expectAsHost(yield* beside(ada, [grace]));
      })
  );
});

describe("a lobby, in a session, as players go while the parts come", () => {
  it.effect(
    "plays a match without a player whose program crashed then, which comes back and plays the next",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const [ada, edsger] = (yield* party(hub, "ada", ["edsger"])) as [
          Seat,
          Seat,
        ];
        const { seat: grace, crash } = yield* crashing(
          hub,
          "ada",
          [ada, edsger],
          "grace"
        );
        const seats = [ada, grace, edsger];
        yield* each([ada], (seat) =>
          seat.connected.app.enqueue(Party.Set, { map: "dunes" })
        );
        yield* each(seats, (seat) =>
          seat.connected.app.enqueue(Party.Pick, { hero: "knight" })
        );
        yield* play(hub, seats, 8);
        yield* each(seats, (seat) => seat.connected.app.enqueue(Party.Ready));
        yield* asked(hub, ada, seats);
        // Edsger's socket drops, and grace's program crashes.
        hub.disconnect("edsger");
        yield* crash;
        yield* play(hub, [ada], 5);
        const [back] = (yield* coming(hub, "ada", [ada], ["grace"])) as [Seat];
        hub.reconnect("edsger");
        const all = [ada, back, edsger];
        yield* reaching(hub, all, "playing");
        expect(yield* held(ada)).toMatchObject({
          members: ["ada", "edsger", "grace"],
          players: ["ada", "edsger"],
        });
        expect(Object.keys((yield* held(ada)).picks)).toEqual([
          "ada",
          "edsger",
        ]);
        expect(Object.keys((yield* match(ada)).points)).toEqual([
          "ada",
          "edsger",
        ]);

        // The next it plays.
        yield* each([ada], (seat) => seat.connected.app.enqueue(End));
        yield* reaching(hub, all, "gathering");
        yield* each([back], (seat) =>
          seat.connected.app.enqueue(Party.Pick, { hero: "mage" })
        );
        yield* play(hub, all, 8);
        yield* each(all, (seat) => seat.connected.app.enqueue(Party.Ready));
        yield* reaching(hub, all, "playing");
        expect((yield* held(ada)).players).toEqual(["ada", "edsger", "grace"]);
        yield* level(hub, ada, all);
        expectAsHost(yield* beside(ada, [back, edsger]));
      })
  );

  it.effect(
    "gathers again once too few are left, with the one that stayed ready, and asks anew for parts once the other is back",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const [ada] = (yield* party(hub, "ada", [], { awayFor: 500 })) as [
          Seat,
        ];
        const { seat: grace, crash } = yield* crashing(
          hub,
          "ada",
          [ada],
          "grace",
          { awayFor: 500 }
        );
        const both = [ada, grace];
        yield* each([ada], (seat) =>
          seat.connected.app.enqueue(Party.Set, { map: "dunes" })
        );
        yield* each(both, (seat) =>
          seat.connected.app.enqueue(Party.Pick, { hero: "knight" })
        );
        yield* play(hub, both, 8);
        yield* each(both, (seat) => seat.connected.app.enqueue(Party.Ready));
        yield* asked(hub, ada, both);
        const since = (yield* held(ada)).since;
        // Grace vanishes before she gives her part.
        yield* crash;
        yield* play(hub, [ada], 60);
        expect(yield* phase(ada)).toBe("gathering");
        expect(yield* held(ada)).toMatchObject({
          members: ["ada"],
          players: [],
          ready: ["ada"],
          parts: {},
        });
        expect((yield* match(ada)).went).toEqual(["grace, vanished"]);

        const [back] = (yield* coming(hub, "ada", [ada], ["grace"])) as [Seat];
        const again = [ada, back];
        yield* each([back], (seat) =>
          seat.connected.app.enqueue(Party.Pick, { hero: "mage" })
        );
        yield* play(hub, again, 4);
        yield* each([back], (seat) => seat.connected.app.enqueue(Party.Ready));
        yield* reaching(hub, again, "playing");
        expect((yield* held(ada)).since).toBeGreaterThan(since);
        expect(Object.keys((yield* held(ada)).parts)).toEqual(["ada", "grace"]);
      })
  );
});

describe("who a lobby lets in, of peers that ask together", () => {
  it.effect(
    "lets in as many as it has places for, and refuses the others with the lobby's reason",
    () =>
      Effect.gen(function* () {
        for (const [inside, asking] of [
          [1, 2],
          [1, 5],
          [2, 2],
          [2, 4],
          [3, 2],
        ] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const seats = yield* party(
                hub,
                "ada",
                ["grace", "edsger"].slice(0, inside - 1)
              );
              const [ada] = seats as [Seat];
              const names = Array.from(
                { length: asking },
                (_, at) => `peer${at}`
              );
              const rooms = yield* Effect.forEach(names, (name) =>
                hub.join(name)
              );
              const done = yield* until(
                hub,
                seats.map((seat) => seat.connected),
                rooms.map((room) => joining(room, "ada"))
              );
              const came = done.flatMap(({ exit }, at): Seat[] =>
                Exit.isSuccess(exit)
                  ? [
                      {
                        name: names[at]!,
                        room: rooms[at]!,
                        start: exit.value.app.time.tick,
                        connected: exit.value,
                      },
                    ]
                  : []
              );
              const places = Party.players.max - inside;
              expect(came).toHaveLength(Math.min(places, asking));
              expect(
                done.flatMap(({ exit }) =>
                  Exit.isSuccess(exit) ? [] : [failure(exit)]
                )
              ).toEqual(
                Array.from({ length: asking - came.length }, () =>
                  tooMany("ada")
                )
              );
              yield* play(hub, [...seats, ...came], 10);
              expect((yield* held(ada)).members).toHaveLength(
                inside + came.length
              );
              expect(mostIn(ada.connected.app.actionLog)).toBe(
                inside + came.length
              );
            })
          );
        }
      })
  );

  it.effect(
    "lets in no more than it has places for, with a host's own admit that checks each peer for a second and calls Party.admit last, or before the check as well",
    () =>
      Effect.gen(function* () {
        for (const before of [false, true]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const host = yield* checking(yield* hub.join("ada"), before);
              const names = ["p0", "p1", "p2", "p3", "p4"];
              const rooms = yield* Effect.forEach(names, (name) =>
                hub.join(name)
              );
              // Each asks a few ticks after the one before, while the checks
              // of those before it take their second.
              const done = yield* until(
                hub,
                [host],
                rooms.map((room, at) =>
                  Effect.andThen(
                    Effect.sleep(`${at * 170} millis`),
                    joining(room, "ada")
                  )
                )
              );
              const came = done.filter(({ exit }) => Exit.isSuccess(exit));
              expect(came).toHaveLength(Party.players.max - 1);
              expect(
                done.flatMap(({ exit }) =>
                  Exit.isSuccess(exit) ? [] : [failure(exit)]
                )
              ).toEqual(
                Array.from({ length: names.length - came.length }, () =>
                  tooMany("ada")
                )
              );
              expect(mostIn(host.app.actionLog)).toBe(Party.players.max);
            })
          );
        }
      })
  );

  it.effect(
    "refuses a peer while the lobby is full before a host's own slow check, with Party.admit called before it as well, and after it otherwise",
    () =>
      Effect.gen(function* () {
        const steps: number[] = [];
        for (const before of [false, true]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const room = yield* hub.join("ada");
              const ada: Seat = {
                name: "ada",
                room,
                start: 0,
                connected: yield* checking(room, before),
              };
              const seats = [
                ada,
                ...(yield* coming(hub, "ada", [ada], ["grace", "edsger"])),
              ];
              const [refused] = yield* until(
                hub,
                seats.map((seat) => seat.connected),
                [joining(yield* hub.join("barbara"), "ada")]
              );
              expect(failure(refused!.exit)).toEqual(tooMany("ada"));
              steps.push(refused!.step);
            })
          );
        }
        // A second is 30 of these steps: refused as it asks, or once its
        // check is done.
        expect(steps[0]).toBeGreaterThanOrEqual(30);
        expect(steps[1]).toBeLessThan(5);
      })
  );

  it.effect(
    "frees the place of a peer it let in that vanished at once, for a peer it refused that asks again",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* party(hub, "ada", ["grace"], { awayFor: 2_000 });
        const [ada] = seats as [Seat];
        const { crash } = yield* crashing(hub, "ada", seats, "edsger", {
          awayFor: 2_000,
        });
        yield* crash;
        const asking = yield* hub.join("barbara");
        const ticking = seats.map((seat) => seat.connected);
        const [refused] = yield* until(hub, ticking, [joining(asking, "ada")]);
        expect(failure(refused!.exit)).toEqual(tooMany("ada"));
        yield* play(hub, seats, 150);
        expect((yield* held(ada)).members).toEqual(["ada", "grace"]);
        const [again] = yield* until(hub, ticking, [joining(asking, "ada")]);
        expect(Exit.isSuccess(again!.exit)).toBe(true);
      })
  );

  it.effect("frees the place of a peer it let in that left at once", () =>
    Effect.gen(function* () {
      const hub = Hub.make({ delay: 1 });
      const seats = yield* party(hub, "ada", ["grace"]);
      const [ada] = seats as [Seat];
      const ticking = seats.map((seat) => seat.connected);
      const { seat: edsger } = yield* crashing(hub, "ada", seats, "edsger");
      const [left] = yield* until(hub, ticking, [edsger.connected.leave]);
      expect(left!.exit).toEqual(Exit.succeed(true));
      yield* play(hub, seats, 5);
      expect((yield* held(ada)).members).toEqual(["ada", "grace"]);
      const [came] = yield* until(hub, ticking, [
        joining(yield* hub.join("barbara"), "ada"),
      ]);
      expect(Exit.isSuccess(came!.exit)).toBe(true);
    })
  );

  it.effect(
    "counts no peer that another host let in, with the same lobby, in one program",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const one = yield* party(hub, "ada", ["grace"], { channel: "one" });
        const two = yield* party(hub, "bo", ["barbara"], { channel: "two" });
        // Each host has one place left, and a peer asks each at once.
        const done = yield* until(
          hub,
          [...one, ...two].map((seat) => seat.connected),
          [
            joining(yield* hub.join("edsger"), "ada", { channel: "one" }),
            joining(yield* hub.join("carl"), "bo", { channel: "two" }),
          ]
        );
        expect(done.map(({ exit }) => Exit.isSuccess(exit))).toEqual([
          true,
          true,
        ]);
      })
  );
});

/**
 * A save of the party ada hosts, with each of `names` in it, the settings set
 * and a pick each, as it gathers, or once a match plays.
 */
const savedParty = Effect.fnUntraced(function* (
  names: readonly string[],
  playing: boolean
) {
  const hub = Hub.make({ delay: 1 });
  const seats = yield* party(hub, "ada", names);
  yield* each([seats[0]!], (seat) =>
    seat.connected.app.enqueue(Party.Set, { map: "dunes" })
  );
  yield* each(seats, (seat, at) =>
    seat.connected.app.enqueue(Party.Pick, {
      hero: at === 0 ? "knight" : "mage",
    })
  );
  yield* play(hub, seats, 8);
  if (playing) {
    yield* each(seats, (seat) => seat.connected.app.enqueue(Party.Ready));
    yield* reaching(hub, seats, "playing");
  }
  return yield* Save.make(seats[0]!.connected.app);
});

/** The party, gone on from `save` with `host` as its host, and each of `names` that joins it. */
const resumed = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  host: string,
  save: Save.Save,
  names: readonly string[],
  plays = true
) {
  const room = yield* hub.join(host);
  const seat: Seat = {
    name: host,
    room,
    start: 0,
    connected: yield* resuming(room, save, plays),
  };
  return [seat, ...(yield* coming(hub, host, [seat], names))];
});

describe("a lobby of a game that goes on from a save", () => {
  it.effect(
    "takes out every member of the game the save was taken in, vanished, keeps the settings, lets a new peer in at once, and an old one back under its name to play the next match",
    () =>
      Effect.gen(function* () {
        const save = yield* savedParty(["grace", "edsger"], false);
        const hub = Hub.make({ delay: 1 });
        // The lobby was full: Barbara asks at once, and comes in.
        const seats = yield* resumed(hub, "ada", save, ["barbara"]);
        const [ada, barbara] = seats as [Seat, Seat];
        yield* play(hub, seats, 5);
        expect(yield* held(ada)).toMatchObject({
          members: ["ada", "barbara"],
          ready: [],
          settings: { map: "dunes" },
          picks: {},
        });
        expect((yield* match(ada)).went).toEqual([
          "ada, vanished",
          "grace, vanished",
          "edsger, vanished",
        ]);
        yield* each(seats, (seat) =>
          seat.connected.app.enqueue(Party.Pick, { hero: "mage" })
        );
        yield* play(hub, seats, 5);
        yield* each(seats, (seat) => seat.connected.app.enqueue(Party.Ready));
        yield* reaching(hub, seats, "playing");
        expect((yield* held(ada)).players).toEqual(["ada", "barbara"]);
        yield* each([ada], (seat) => seat.connected.app.enqueue(End));
        yield* reaching(hub, seats, "gathering");
        // Grace comes back under her name, and plays the next.
        const [grace] = (yield* coming(hub, "ada", seats, ["grace"])) as [Seat];
        const all = [ada, barbara, grace];
        yield* each([grace], (seat) =>
          seat.connected.app.enqueue(Party.Pick, { hero: "knight" })
        );
        yield* play(hub, all, 5);
        yield* each(all, (seat) => seat.connected.app.enqueue(Party.Ready));
        yield* reaching(hub, all, "playing");
        expect((yield* held(ada)).players).toEqual(["ada", "barbara", "grace"]);
        yield* level(hub, ada, all);
        expectAsHost(yield* beside(ada, [barbara, grace]));
        for (const seat of all) {
          expect(yield* playedBack(seat)).toBe((yield* where(seat)).hash);
        }
      })
  );

  it.effect(
    "keeps who plays the match the save was taken in, and their picks, until it ends",
    () =>
      Effect.gen(function* () {
        const save = yield* savedParty(["grace"], true);
        const hub = Hub.make({ delay: 1 });
        const seats = yield* resumed(hub, "ada", save, ["barbara"]);
        const [ada, barbara] = seats as [Seat, Seat];
        yield* play(hub, seats, 5);
        expect(yield* phase(ada)).toBe("playing");
        expect(yield* held(ada)).toMatchObject({
          members: ["ada", "barbara"],
          players: ["ada", "grace"],
          ready: [],
          settings: { map: "dunes" },
        });
        expect((yield* held(ada)).picks).toEqual({
          ada: { hero: "knight" },
          grace: { hero: "mage" },
        });
        // The match is over: the pick of one that isn't a member goes.
        yield* each([ada], (seat) => seat.connected.app.enqueue(End));
        yield* reaching(hub, seats, "gathering");
        expect(yield* held(ada)).toMatchObject({
          members: ["ada", "barbara"],
          players: [],
          began: 0,
          settings: { map: "dunes" },
        });
        expect((yield* held(ada)).picks).toEqual({ ada: { hero: "knight" } });
        yield* level(hub, ada, seats);
        expectAsHost(yield* beside(ada, [barbara]));
        for (const seat of seats) {
          expect(yield* playedBack(seat)).toBe((yield* where(seat)).hash);
        }
      })
  );

  it.effect(
    "has a server that goes on from it with no member, and lets in peers to play",
    () =>
      Effect.gen(function* () {
        const save = yield* savedParty(["grace"], false);
        const hub = Hub.make({ delay: 1 });
        const seats = yield* resumed(
          hub,
          "server",
          save,
          ["grace", "edsger"],
          false
        );
        const [server, grace, edsger] = seats as [Seat, Seat, Seat];
        yield* play(hub, seats, 5);
        expect(yield* held(server)).toMatchObject({
          members: ["grace", "edsger"],
          picks: {},
        });
        expect((yield* match(server)).went).toEqual([
          "ada, vanished",
          "grace, vanished",
        ]);
        const players = [grace, edsger];
        yield* each(players, (seat) =>
          seat.connected.app.enqueue(Party.Pick, { hero: "mage" })
        );
        yield* play(hub, seats, 5);
        yield* each(players, (seat) => seat.connected.app.enqueue(Party.Ready));
        yield* reaching(hub, seats, "playing");
        expect((yield* held(server)).players).toEqual(["grace", "edsger"]);
        yield* level(hub, server, seats);
        expectAsHost(yield* beside(server, players));
        for (const seat of seats) {
          expect(yield* playedBack(seat)).toBe((yield* where(seat)).hash);
        }
      })
  );

  it.effect(
    "lets in a peer whose ask was there before its first tick, though the lobby the save holds is full",
    () =>
      Effect.gen(function* () {
        const save = yield* savedParty(["grace", "edsger"], false);
        const hub = Hub.make({ delay: 1 });
        const room = yield* hub.join("ada");
        const ada: Seat = {
          name: "ada",
          room,
          start: 0,
          connected: yield* resuming(room, save),
        };
        const began = ada.connected.app.time.tick;
        const done: Exit.Exit<unknown, unknown>[] = [];
        const asking = yield* hub.join("barbara");
        yield* Effect.forkChild(
          Effect.flatMap(Effect.exit(joining(asking, "ada")), (exit) =>
            Effect.sync(() => done.push(exit))
          )
        );
        // Her ask crosses the room before the host runs a tick, and the
        // lobby it would be decided on holds the save's three members.
        for (let step = 0; step < 5; step++) {
          yield* Effect.yieldNow;
          hub.step();
        }
        expect(ada.connected.app.time.tick).toBe(began);
        expect((yield* held(ada)).members).toEqual(["ada", "grace", "edsger"]);
        for (let step = 0; step < 300 && done.length === 0; step++) {
          hub.step();
          yield* Effect.orDie(ada.connected.tick());
          yield* TestClock.adjust(1000 / HZ);
          yield* Effect.yieldNow;
        }
        expect(done.map((exit) => Exit.isSuccess(exit))).toEqual([true]);
        expect((yield* held(ada)).members).toEqual(["ada", "barbara"]);
      })
  );
});

/** A player's seat in a match every peer orders, of the coin game, on a channel of its own. */
const seatIn = Effect.fnUntraced(function* (
  seat: Seat,
  channel: string,
  { players: playing, seed }: Lobby.Begun<unknown, unknown>
) {
  const source = Input.makeManualSource();
  const session = yield* Session.make(CoinGame, {
    me: seat.name,
    others: playing.filter((name) => name !== seat.name),
    hz: COIN_HZ,
    hashEvery: 1,
    ahead: 4,
  }).pipe(Seed.withSeed(seed), Effect.provide(Input.layer(source)));
  const connected = yield* Effect.acquireRelease(
    Session.connect(session, seat.room, { channel }),
    (made) => made.close
  );
  return {
    name: seat.name,
    app: session.app,
    session,
    world: yield* session.app.read(World),
    hashes: [] as number[],
    source,
    step: Driver.fixedStep(connected),
    connected,
  };
});

/** Plays until each of `seats` is sure of what the match began with, and returns it from each. */
const sure = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  seats: readonly Seat[]
) {
  for (let step = 0; step < 300; step++) {
    const begun = yield* Effect.forEach(seats, (seat) =>
      Party.match(seat.connected)
    );
    if (begun.every((one) => one !== undefined)) {
      return begun;
    }
    yield* play(hub, seats, 1);
  }
  return yield* Effect.die(new Error("a peer is never sure of the match"));
});

describe("a match every peer orders, after a lobby", () => {
  it.effect(
    "is made from what each peer is sure the match began with, on a channel of its own, and the next from another seed",
    () =>
      Effect.gen(function* () {
        for (const seed of [1, 2, 3, 4, 5, 6]) {
          const [first, second, lobby] = yield* Effect.scoped(matches(seed));
          for (const { atHost, atPeer, seed: held, at } of [first, second]) {
            expect(atPeer).toEqual(atHost);
            expect(atHost.seed).toBe(held);
            expect(at[0].drifted).toBeUndefined();
            expect(at[1]).toEqual(at[0]);
          }
          expect(second.seed).not.toBe(first.seed);
          expect(second.at[0].hash).not.toBe(first.at[0].hash);
          expectSureAsHost(lobby);
        }
      })
  );
});

/**
 * A host and a peer that runs ahead, as far as a peer does by default,
 * gather and play two matches, each in a `Session.make` of its own.
 */
const matches = Effect.fnUntraced(function* (seed: number) {
  const hub = Hub.make({ delay: { min: 0, max: 3 }, seed });
  const seats = yield* party(hub, "ada", ["grace"], { runsAhead: true });
  const [ada, grace] = seats as [Seat, Seat];
  const played = Effect.fnUntraced(function* (map: string, channel: string) {
    yield* each([grace], (seat) =>
      seat.connected.app.enqueue(Party.Set, { map })
    );
    yield* each(seats, (seat) =>
      seat.connected.app.enqueue(Party.Pick, { hero: "knight" })
    );
    yield* play(hub, seats, 8);
    yield* each(seats, (seat) => seat.connected.app.enqueue(Party.Ready));
    // Each program makes the match from what it is sure it began with.
    const [atHost, atPeer] = (yield* sure(hub, seats)) as [
      Lobby.Begun<unknown, unknown>,
      Lobby.Begun<unknown, unknown>,
    ];
    const { seed } = yield* held(ada);
    const at = yield* Effect.scoped(
      Effect.gen(function* () {
        const matched = [
          yield* seatIn(ada, channel, atHost),
          yield* seatIn(grace, channel, atPeer),
        ] as const;
        const act = players(29);
        for (let step = 0; step < 120; step++) {
          hub.step();
          for (const seat of seats) {
            yield* Effect.orDie(seat.connected.tick());
          }
          for (const seat of matched) {
            if (step < 80) {
              yield* act(seat);
            }
            yield* Effect.orDie(seat.step(DELTA));
          }
        }
        for (
          let step = 0;
          step < 100 &&
          (matched[0].app.time.tick !== matched[1].app.time.tick ||
            matched[0].session.confirmed < matched[0].app.time.tick);
          step++
        ) {
          hub.step();
          yield* Effect.orDie(
            (matched[0].app.time.tick <= matched[1].app.time.tick
              ? matched[0]
              : matched[1]
            ).connected.tick()
          );
        }
        return yield* Effect.forEach(matched, (seat) =>
          Effect.map(seat.app.read(World), (world) => ({
            tick: seat.app.time.tick,
            hash: world.hash(),
            drifted: seat.session.drifted,
          }))
        );
      })
    );
    // The match is over: back to the lobby.
    yield* each([ada], (seat) => seat.connected.app.enqueue(End));
    yield* reaching(hub, seats, "gathering");
    return { atHost, atPeer, seed, at };
  });
  const first = yield* played("dunes", "match-1");
  const second = yield* played("isles", "match-2");
  return [first, second, yield* sureBeside(hub, ada, grace)] as const;
});
