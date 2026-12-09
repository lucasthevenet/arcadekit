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
  Replay,
  Seed,
  Singleton,
  State,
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
import { failure, until } from "./hosts.ts";
import { End, Match, Party, Rules, Score } from "./party.ts";
import { players } from "./peers.ts";

const HZ = 60;
const CHANNEL = "party";

/** The party's game: its lobby, its rules, and a UI's views. */
const Gathering = App.define({ plugins: [View.plugin, Party, Rules] });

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
    channel: CHANNEL,
    hz: HZ,
    hashEvery: 1,
    entry: Party.entry,
    admit: Party.admit,
    ...(coming.awayFor === undefined ? {} : { awayFor: coming.awayFor }),
  }).pipe(Seed.withSeed(5), shown(room.me, coming.pages));

/** A peer that joins the party `host` hosts, in `room`, and runs its turns alone. */
const joining = (room: Room.Room, host: string, coming: Coming = {}) =>
  Session.join(Gathering, room, {
    channel: CHANNEL,
    host,
    hz: HZ,
    hashEvery: 1,
    entry: Party.entry,
    ahead: 0,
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
  readonly connected: Pick<Host, "app" | "drifted" | "leave"> & {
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

/** A player's seat in a match every peer orders, of the coin game, on a channel of its own. */
const seatIn = Effect.fnUntraced(function* (seat: Seat, channel: string) {
  const { players: playing, seed } = yield* held(seat);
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

describe("a match every peer orders, after a lobby", () => {
  it.effect(
    "is made from what the lobby holds, on a channel of its own, and the next from another seed",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 3 }, seed: 8 });
        const seats = yield* party(hub, "ada", ["grace"]);
        const [ada, grace] = seats as [Seat, Seat];
        const played = Effect.fnUntraced(function* (
          map: string,
          channel: string
        ) {
          yield* each([grace], (seat) =>
            seat.connected.app.enqueue(Party.Set, { map })
          );
          yield* each(seats, (seat) =>
            seat.connected.app.enqueue(Party.Pick, { hero: "knight" })
          );
          yield* play(hub, seats, 8);
          yield* each(seats, (seat) => seat.connected.app.enqueue(Party.Ready));
          yield* reaching(hub, seats, "playing");
          yield* level(hub, ada, seats);
          // Each program reads the lobby's world, and makes the match.
          const [one, two] = yield* Effect.scoped(
            Effect.gen(function* () {
              const matched = [
                yield* seatIn(ada, channel),
                yield* seatIn(grace, channel),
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
          expect(one!.drifted).toBeUndefined();
          expect(two).toEqual(one);
          // The match is over: back to the lobby.
          yield* each([ada], (seat) => seat.connected.app.enqueue(End));
          yield* reaching(hub, seats, "gathering");
          return { ...one!, seed: (yield* held(ada)).seed };
        });
        const first = yield* played("dunes", "match-1");
        const second = yield* played("isles", "match-2");
        expect(second.seed).not.toBe(first.seed);
        expect(second.hash).not.toBe(first.hash);
        yield* level(hub, ada, seats);
        expectAsHost(yield* beside(ada, [grace]));
      })
  );
});
