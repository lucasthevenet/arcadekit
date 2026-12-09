/**
 * A host's farewell, as each peer of its game hears it: the peer runs every
 * turn its host sent before it, and ends on the tick it names, with its
 * host's world there and its host's log up to it.
 */
import { describe, expect, it } from "@effect/vitest";
import { Action, App, Input, Replay, Seed, System, World } from "arcadekit";
import { Rng } from "arcadekit/Ecs";
import { Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";

import {
  Bot,
  Controls,
  Drift,
  Drop,
  Fire,
  HZ,
  Hear,
  Tally,
  Tip,
  drop,
  fire,
  mint,
  take,
  tip,
  whisper,
} from "../../arcadekit/test/coinGame.ts";
import { Hub, Message, Session } from "../src/index.ts";
import type { Room } from "../src/index.ts";
import { failure, losing } from "./hosts.ts";

/** What the host runs from a system of its game on its next tick, once. */
let onTick: Effect.Effect<unknown> | undefined;

/** What the host runs as it reads its devices before its next tick, once. */
let onInput: Effect.Effect<unknown> | undefined;

/** What the host runs as it handles the next `Bid`, once. */
let onBid: Effect.Effect<unknown> | undefined;

/** An action whose handler runs what `onBid` holds. */
const Bid = Action.define("f/Bid");
const bidding = Action.handler(Bid, function* () {
  const now = onBid;
  onBid = undefined;
  if (now !== undefined) {
    yield* now;
  }
});

/**
 * The game of coins, with systems that run what `onTick` and `onInput`
 * hold, and a handler that runs what `onBid` does.
 */
const Coins = App.define({
  systems: [
    Tally,
    Drift,
    Bot,
    Controls,
    Hear,
    System.tick("f/OnTick", function* () {
      const now = onTick;
      onTick = undefined;
      if (now !== undefined) {
        yield* now;
      }
    }),
    System.input("f/OnInput", function* () {
      const now = onInput;
      onInput = undefined;
      if (now !== undefined) {
        yield* now;
      }
    }),
  ] as const,
  handlers: [drop, take, tip, fire, mint, whisper, bidding] as const,
});

/** The host of the game, "arena", on the channel "hall" of `room`. */
const hostOf = (room: Room.Room, awayFor: number) =>
  Session.host(Coins, room, {
    channel: "hall",
    hz: HZ,
    hashEvery: 1,
    awayFor,
  }).pipe(
    Seed.withSeed(5),
    Effect.provide(Input.layer(Input.makeManualSource()))
  );
type Host = Effect.Success<ReturnType<typeof hostOf>>;

/** A peer that joins the game on `room`, running `ahead` as it says. */
const joinOf = (room: Room.Room, ahead: number | undefined, awayFor: number) =>
  Session.join(Coins, room, {
    channel: "hall",
    host: "arena",
    hz: HZ,
    hashEvery: 1,
    awayFor,
    ...(ahead === undefined ? {} : { ahead }),
  }).pipe(Effect.provide(Input.layer(Input.makeManualSource())));
type Peer = Effect.Success<ReturnType<typeof joinOf>>;

/**
 * A room whose channels hand what arrives on each receive with its frames
 * the other way round, last first, after what the room says of who comes and
 * goes, and some of them twice, as `dice` says.
 */
const shaken = (room: Room.Room, dice: Rng): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => ({
      send: channel.send,
      receive: () =>
        Effect.map(channel.receive(), (all) => [
          ...all.filter((one) => !("bytes" in one)),
          ...all
            .filter((one) => "bytes" in one)
            .toReversed()
            .flatMap((one) => (dice.int(0, 3) === 0 ? [one, one] : [one])),
        ]),
    })),
});

/** Its player does something now and then, as `dice` says. */
const act = (app: Host["app"], dice: Rng) =>
  Effect.gen(function* () {
    const roll = dice.int(1, 12);
    if (roll === 1) {
      yield* app.enqueue(Fire, {});
    } else if (roll === 2) {
      yield* app.enqueue(Drop, { by: "ada", value: dice.int(1, 9) });
    } else if (roll === 3) {
      yield* app.enqueue(Tip, { amount: 1 });
    }
  });

const hashOf = (app: Host["app"]) =>
  Effect.map(app.read(World), (world) => world.hash());

/** A peer of the game, and how it was seated. */
interface Seat {
  readonly name: string;
  readonly peer: Peer;
  /** The tick of the save it came in with. */
  readonly start: number;
}

/**
 * Seats each of `names` in the host's game over `hub`, each as `room` makes
 * its room, and each running ahead as `ahead` says: the host ticks, and each
 * that came in, until all have.
 */
const seat = (
  hub: Hub.Hub,
  host: Host,
  names: readonly string[],
  ahead: (name: string) => number | undefined,
  awayFor: number,
  room: (name: string, joined: Room.Room) => Room.Room = (_, joined) => joined
) =>
  Effect.gen(function* () {
    const joins = yield* Effect.forEach(names, (name) =>
      Effect.forkChild(
        Effect.flatMap(hub.join(name), (joined) =>
          joinOf(room(name, joined), ahead(name), awayFor)
        )
      )
    );
    const seats: Seat[] = [];
    for (let step = 0; seats.length < names.length; step++) {
      if (step === 1000) {
        return yield* Effect.die(new Error("not all came in"));
      }
      hub.step();
      yield* Effect.orDie(host.tick());
      for (const { peer } of seats) {
        yield* Effect.orDie(peer.tick());
      }
      yield* TestClock.adjust(1000 / HZ);
      yield* Effect.yieldNow;
      for (const [at, join] of joins.entries()) {
        const done = join.pollUnsafe();
        if (
          done !== undefined &&
          !seats.some(({ name }) => name === names[at])
        ) {
          const peer = yield* Effect.orDie(done);
          seats.push({ name: names[at]!, peer, start: peer.app.time.tick });
        }
      }
    }
    return names.map((name) => seats.find((one) => one.name === name)!);
  });

/** How a peer's game ended: what its tick failed with, on what step, and where it stood. */
interface Ending {
  readonly name: string;
  readonly failed: unknown;
  readonly tick: number;
  readonly hash: number;
  readonly replayed: number;
  readonly log: readonly unknown[];
  readonly drifted: unknown;
}

/** Where `seat` stands once its game ended, and its recording played back alone. */
const ending = (seat: Seat, failed: unknown) =>
  Effect.gen(function* () {
    const { app } = seat.peer;
    const alone = yield* Replay.verify(yield* Replay.record(app), Coins, {
      hashEvery: 1,
    });
    return {
      name: seat.name,
      failed,
      tick: app.time.tick,
      hash: yield* hashOf(app),
      replayed: yield* hashOf(alone),
      log: app.actionLog,
      drifted: seat.peer.drifted,
    } satisfies Ending;
  });

/** Where the host stood on a tick: its world's hash, and its log. */
interface Stood {
  readonly tick: number;
  readonly hash: number;
  readonly log: readonly Action.LogEntry[];
}

/**
 * How it ends, for a peer that runs every turn before the tick `host` stood
 * on, and no more: with the host's world, and the host's log from the tick
 * it came in at to that one.
 */
const ended = (seat: Seat, host: Stood): Ending => ({
  name: seat.name,
  failed: new Session.Dropped({ peer: seat.name, host: "arena" }),
  tick: host.tick,
  hash: host.hash,
  replayed: host.hash,
  log: host.log.filter(
    (entry) =>
      entry.tick >= seat.start &&
      (Action.isHashCheck(entry)
        ? entry.tick <= host.tick
        : entry.tick < host.tick)
  ),
  drifted: undefined,
});

/** How the host bids its peers farewell. */
type Farewell =
  | "leaves"
  | "leaves on a tick"
  | "leaves as it reads its devices"
  | "leaves as it handles an action"
  | "leaves and lets its room go"
  | "shuts"
  | "shuts on a tick";

const BEHIND = [0, 1, 5, 40] as const;
const AHEAD = [0, 1, undefined] as const;

/**
 * The host bids its peers farewell as `how` says, and returns where it
 * stood then, before it lets its room go if it does.
 */
const bid = (how: Farewell, host: Host, hub: Hub.Hub, dice: Rng) =>
  Effect.gen(function* () {
    switch (how) {
      case "leaves":
      case "leaves and lets its room go":
        expect(yield* host.leave).toBe(true);
        break;
      case "shuts":
        yield* host.shut;
        break;
      case "leaves on a tick":
      case "leaves as it reads its devices":
      case "leaves as it handles an action":
      case "shuts on a tick":
        // From a handler or a system, the tick it is called in runs, and
        // its turn goes before the farewell.
        if (how === "leaves as it reads its devices") {
          onInput = host.leave;
        } else if (how === "leaves as it handles an action") {
          onBid = host.leave;
          yield* host.app.enqueue(Bid);
        } else {
          onTick = how === "shuts on a tick" ? host.shut : host.leave;
        }
        hub.step();
        yield* act(host.app, dice);
        expect(yield* Effect.orDie(host.tick())).toBe(true);
        break;
      default: {
        const never: never = how;
        return never;
      }
    }
    return {
      tick: host.app.time.tick,
      hash: yield* hashOf(host.app),
      // A host that shut goes on alone.
      log: [...host.app.actionLog],
    } satisfies Stood;
  });

/**
 * A room whose channels say, once `blink` does, that the host went from the
 * channel and came back, before what arrived since.
 */
const blinking = (room: Room.Room, blink: () => boolean): Room.Room => {
  let blinked = false;
  return {
    me: room.me,
    get members() {
      return room.members;
    },
    changes: room.changes,
    channel: (name) =>
      Effect.map(room.channel(name), (channel) => ({
        send: channel.send,
        receive: () =>
          Effect.map(channel.receive(), (all) => {
            if (blinked || !blink()) {
              return all;
            }
            blinked = true;
            return [{ left: "arena" }, { joined: "arena" }, ...all];
          }),
      })),
  };
};

/**
 * A game of a host and twelve peers over a hub of `seed` that holds each
 * frame as `delay` says, and rooms that hand what arrives at once the other
 * way round, some of it twice: each runs ahead as one of `AHEAD` says, and
 * stops ticking for one of `BEHIND` ticks before the host bids them farewell
 * as `how` says. Each player acts up to the end. With `blinks`, each room
 * says halfway through that the host went from the channel and came back.
 * Returns how each peer ended, as it is and as it is to be, and the step of
 * the last to end.
 */
const farewell = (
  how: Farewell,
  delay: NonNullable<Hub.Options["delay"]>,
  seed: number,
  blinks = false
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const awayFor = 600_000;
      const dice = new Rng(seed);
      const hub = Hub.make({ delay, seed });
      const leaving = yield* Scope.make();
      yield* Effect.addFinalizer(() => Scope.close(leaving, Exit.void));
      const host = yield* Effect.flatMap(hub.join("arena"), (room) =>
        hostOf(room, awayFor)
      ).pipe(Scope.provide(leaving));
      const ways = AHEAD.flatMap((ahead) =>
        BEHIND.map((behind) => ({
          name: `${ahead ?? "default"}-${behind}`,
          ahead,
          behind,
        }))
      );
      const PLAY = 60;
      let played = 0;
      const seats = yield* seat(
        hub,
        host,
        ways.map(({ name }) => name),
        (name) => ways.find((way) => way.name === name)!.ahead,
        awayFor,
        (name, joined) =>
          shaken(
            blinks ? blinking(joined, () => played >= PLAY / 2) : joined,
            new Rng(seed * 100 + name.length)
          )
      );
      for (let step = 0; step < PLAY; step++, played++) {
        hub.step();
        yield* act(host.app, dice);
        yield* Effect.orDie(host.tick());
        for (const [at, { peer }] of seats.entries()) {
          if (step < PLAY - ways[at]!.behind) {
            yield* act(peer.app, dice);
            yield* Effect.orDie(peer.tick());
          }
        }
        yield* TestClock.adjust(1000 / HZ);
      }
      const last = yield* bid(how, host, hub, dice);
      if (how === "leaves and lets its room go") {
        yield* Scope.close(leaving, Exit.void);
      }
      const failed = new Map<string, unknown>();
      let step = 0;
      for (; failed.size < seats.length && step < 10 * HZ; step++) {
        hub.step();
        if (how !== "leaves and lets its room go") {
          yield* Effect.orDie(host.tick());
        }
        for (const { name, peer } of seats) {
          if (!failed.has(name)) {
            yield* act(peer.app, dice);
            const ticked = yield* Effect.exit(peer.tick());
            if (Exit.isFailure(ticked)) {
              failed.set(name, failure(ticked));
            }
          }
        }
        yield* TestClock.adjust(1000 / HZ);
      }
      return {
        is: yield* Effect.forEach(seats, (one) =>
          ending(one, failed.get(one.name))
        ),
        toBe: seats.map((one) => ended(one, last)),
        step,
      };
    })
  );

describe("a peer of a host that bids it farewell", () => {
  // A hub that holds each frame 0 to 2 steps hands some after others said
  // later. A relay never does: a channel's close that comes before what was
  // said on it before ends that conversation, and the room drops the rest.
  for (const [how, holds] of [
    ["leaves", "0 to 2 steps"],
    ["leaves on a tick", "0 to 2 steps"],
    ["leaves as it reads its devices", "0 to 2 steps"],
    ["leaves as it handles an action", "0 to 2 steps"],
    ["leaves", "a step"],
    ["leaves on a tick", "a step"],
    ["leaves and lets its room go", "a step"],
    ["shuts", "a step"],
    ["shuts on a tick", "a step"],
  ] as const) {
    it.effect(
      `runs every turn its host sent before it, and ends on its host's last tick with its world and its log, whether 0, 1, 5 or 40 ticks behind, running ahead 0, 1 or as it does unless told, its player acting to the end, when its host ${how}, over hubs that hold each frame ${holds}, and each recording plays back alone`,
      () =>
        Effect.gen(function* () {
          for (let seed = 1; seed <= 3; seed++) {
            const { is, step, toBe } = yield* farewell(
              how,
              holds === "a step" ? 1 : { min: 0, max: 2 },
              seed
            );
            expect(is).toEqual(toBe);
            // On the turns it has, well within the second it waits for
            // one that may never come.
            expect(step).toBeLessThan(HZ);
          }
        }),
      60_000
    );
  }

  it.effect(
    "runs every turn its host sent before it, and ends on its host's last tick with its world and its log, when its channel said before the farewell that its host went and came back, over hubs that hold each frame 0 to 2 steps",
    () =>
      Effect.gen(function* () {
        // Enough games for a farewell to come before the turn said ahead of
        // it.
        for (let seed = 1; seed <= 10; seed++) {
          const { is, step, toBe } = yield* farewell(
            "leaves on a tick",
            { min: 0, max: 2 },
            seed,
            true
          );
          expect(is).toEqual(toBe);
          expect(step).toBeLessThan(HZ);
        }
      }),
    60_000
  );
});

describe("a peer its host lets go", () => {
  it.effect(
    "runs, once it ticks again, every turn before the tick its host names as it tells it so, and ends there with its host's world and log, running ahead 0, 1 or as it does unless told, as the others play on, over hubs that hold each frame 0 to 2 steps",
    () =>
      Effect.gen(function* () {
        for (const [at, ahead] of AHEAD.entries()) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const dice = new Rng(at);
              const hub = Hub.make({ delay: { min: 0, max: 2 }, seed: at });
              // A peer says how far it has the turns once a second at least.
              const host = yield* Effect.flatMap(hub.join("arena"), (room) =>
                hostOf(room, 2000)
              );
              const names = ["ada", "grace", "edsger"];
              // The ticks of each word that ada is gone, as she hears it.
              const words: number[] = [];
              const seats = yield* seat(
                hub,
                host,
                names,
                // The others run nothing ahead, to stand where their host
                // does once they have its turns.
                (name) => (name === "ada" ? ahead : 0),
                600_000,
                (name, joined) =>
                  name === "ada"
                    ? losing(joined, ({ bytes }) => {
                        const gone = Message.decodeGone(bytes);
                        if (Exit.isSuccess(gone)) {
                          words.push(gone.value.tick);
                        }
                        return false;
                      })
                    : joined
              );
              const [ada, ...others] = seats as [Seat, ...Seat[]];
              const stood = new Map<number, Stood>();
              const stand = Effect.gen(function* () {
                stood.set(host.app.time.tick, {
                  tick: host.app.time.tick,
                  hash: yield* hashOf(host.app),
                  log: [...host.app.actionLog],
                });
              });
              // Ada stops for longer than her host's awayFor, and is let go.
              let letGo: number | undefined;
              let failed: unknown;
              for (let step = 0; failed === undefined; step++) {
                if (step === 10 * HZ) {
                  return yield* Effect.die(new Error("ada never ended"));
                }
                hub.step();
                yield* act(host.app, dice);
                yield* Effect.orDie(host.tick());
                yield* stand;
                if (letGo === undefined && !host.peers.includes("ada")) {
                  letGo = host.app.time.tick;
                }
                for (const { peer } of others) {
                  yield* act(peer.app, dice);
                  yield* Effect.orDie(peer.tick());
                }
                if (step < 20 || step >= 20 + 3 * HZ) {
                  yield* act(ada.peer.app, dice);
                  failed = failure(yield* Effect.exit(ada.peer.tick()));
                }
                yield* TestClock.adjust(1000 / HZ);
              }
              // Its host tells it once it hears from it again, on a tick
              // after the one it let it go on, and its game handles no
              // Session.Left that would end it before. It has every turn
              // before that tick by then, and is far behind it.
              const told = words[0]!;
              expect(told).toBeGreaterThan(letGo!);
              expect(yield* ending(ada, failed)).toEqual(
                ended(ada, stood.get(told)!)
              );
              // The others play on, and stand where their host does.
              for (let step = 0; step < 10; step++) {
                hub.step();
                yield* Effect.orDie(host.tick());
                for (const { peer } of others) {
                  yield* Effect.orDie(peer.tick());
                }
              }
              const now = host.app.time.tick;
              for (
                let step = 0;
                step < 100 &&
                others.some(({ peer }) => peer.app.time.tick !== now);
                step++
              ) {
                hub.step();
                for (const { peer } of others) {
                  yield* Effect.orDie(peer.tick());
                }
              }
              yield* stand;
              for (const other of others) {
                expect({
                  ...(yield* ending(other, undefined)),
                  failed: new Session.Dropped({
                    peer: other.name,
                    host: "arena",
                  }),
                }).toEqual(ended(other, stood.get(now)!));
              }
            })
          );
        }
      }),
    60_000
  );

  it.effect(
    "runs, once its host tells it, the turns before the tick it names, and ends there with its host's world and log, though it played on past it, its own words lost until its host let it go, running ahead 1 or as it does unless told, over hubs that hold each frame 0 to 2 steps",
    () =>
      Effect.gen(function* () {
        for (const ahead of [1, undefined]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const dice = new Rng(7);
              const hub = Hub.make({ delay: { min: 0, max: 2 }, seed: 7 });
              const host = yield* Effect.flatMap(hub.join("arena"), (room) =>
                hostOf(room, 2000)
              );
              // The ticks of each word that ada is gone, as she hears it.
              const words: number[] = [];
              let mute = false;
              const [ada] = yield* seat(
                hub,
                host,
                ["ada"],
                () => ahead,
                600_000,
                (_, joined) =>
                  muting(
                    losing(joined, ({ bytes }) => {
                      const gone = Message.decodeGone(bytes);
                      if (Exit.isSuccess(gone)) {
                        words.push(gone.value.tick);
                      }
                      return false;
                    }),
                    () => mute
                  )
              );
              const stood = new Map<number, Stood>();
              let failed: unknown;
              for (let step = 0; failed === undefined; step++) {
                if (step === 10 * HZ) {
                  return yield* Effect.die(new Error("ada never ended"));
                }
                hub.step();
                yield* act(host.app, dice);
                yield* Effect.orDie(host.tick());
                stood.set(host.app.time.tick, {
                  tick: host.app.time.tick,
                  hash: yield* hashOf(host.app),
                  log: [...host.app.actionLog],
                });
                // What she says is lost from step 20 until her host let her
                // go: she hears its turns, and plays on.
                mute = step >= 20 && host.peers.includes("ada");
                yield* act(ada!.peer.app, dice);
                failed = failure(yield* Effect.exit(ada!.peer.tick()));
                yield* TestClock.adjust(1000 / HZ);
              }
              expect(yield* ending(ada!, failed)).toEqual(
                ended(ada!, stood.get(words[0]!)!)
              );
            })
          );
        }
      }),
    60_000
  );
});

/** A room whose channels lose all they send while `mute` says so. */
const muting = (room: Room.Room, mute: () => boolean): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => ({
      send: (bytes: Uint8Array, options?: { readonly to?: string }) =>
        mute() ? Effect.void : channel.send(bytes, options),
      receive: channel.receive,
    })),
});

/** A room whose channels lose each of its host's turns from `from` to before `to`. */
const lacking = (room: Room.Room, from: number, to: number): Room.Room =>
  losing(room, ({ bytes }) => {
    const turn = Message.decodeTurn(bytes);
    return (
      Exit.isSuccess(turn) && turn.value.tick >= from && turn.value.tick < to
    );
  });

describe("a peer whose host bids it farewell as turns before it never come", () => {
  for (const how of ["leaves", "leaves and lets its room go"] as const) {
    it.effect(
      `ends with Session.Dropped on the first tick it is missing the turn for, with its host's world and log there, ${how === "leaves" ? "a second after the farewell came, when its host stays on its channel, though another goes from it" : "as soon as the channel says its host went from it"}, running ahead 0, 1 or as it does unless told`,
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const hub = Hub.make({ delay: 1 });
            const leaving = yield* Scope.make();
            yield* Effect.addFinalizer(() => Scope.close(leaving, Exit.void));
            const host = yield* Effect.flatMap(hub.join("arena"), (room) =>
              hostOf(room, 600_000)
            ).pipe(Scope.provide(leaving));
            const dice = new Rng(3);
            // Linus is on the channel, and goes from it as they wait.
            const bystander = yield* Scope.make();
            yield* Effect.addFinalizer(() => Scope.close(bystander, Exit.void));
            yield* Effect.flatMap(hub.join("linus"), (room) =>
              room.channel("hall")
            ).pipe(Scope.provide(bystander));
            const names = ["ada", "grace", "edsger"];
            const begun = host.app.time.tick;
            const seats = yield* seat(
              hub,
              host,
              names,
              (name) => AHEAD[names.indexOf(name)],
              600_000,
              (_, joined) => lacking(joined, begun + 60, begun + 63)
            );
            const stood = new Map<number, Stood>();
            while (host.app.time.tick < begun + 90) {
              hub.step();
              yield* act(host.app, dice);
              yield* Effect.orDie(host.tick());
              stood.set(host.app.time.tick, {
                tick: host.app.time.tick,
                hash: yield* hashOf(host.app),
                log: [...host.app.actionLog],
              });
              for (const { peer } of seats) {
                yield* act(peer.app, dice);
                yield* Effect.orDie(peer.tick());
              }
              yield* TestClock.adjust(1000 / HZ);
            }
            expect(yield* host.leave).toBe(true);
            if (how === "leaves and lets its room go") {
              yield* Scope.close(leaving, Exit.void);
            }
            const failed = new Map<string, { failed: unknown; step: number }>();
            for (
              let step = 0;
              failed.size < seats.length && step < 10 * HZ;
              step++
            ) {
              hub.step();
              if (how === "leaves") {
                yield* Effect.orDie(host.tick());
              }
              if (step === 5) {
                yield* Scope.close(bystander, Exit.void);
              }
              for (const { name, peer } of seats) {
                if (!failed.has(name)) {
                  yield* act(peer.app, dice);
                  const ticked = yield* Effect.exit(peer.tick());
                  if (Exit.isFailure(ticked)) {
                    failed.set(name, { failed: failure(ticked), step });
                  } else if (step >= 2) {
                    // The farewell came: it guesses no tick past the first
                    // it lacks the turn for as it waits.
                    expect(peer.app.time.tick).toBeLessThanOrEqual(begun + 60);
                  }
                }
              }
              yield* TestClock.adjust(1000 / HZ);
            }
            for (const one of seats) {
              const end = failed.get(one.name);
              expect(yield* ending(one, end?.failed)).toEqual(
                ended(one, stood.get(begun + 60)!)
              );
              // The farewell comes on the first step, as the word that its
              // host went does: the second counts from the call before,
              // which the farewell came after.
              expect(end!.step).toBe(how === "leaves" ? HZ - 1 : 0);
            }
          })
        ),
      60_000
    );
  }

  it.effect(
    "runs the turns it has after its host left and let its room go for longer than its awayFor, and ends with Session.Dropped on its host's last tick",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const hub = Hub.make({ delay: 1 });
          const leaving = yield* Scope.make();
          yield* Effect.addFinalizer(() => Scope.close(leaving, Exit.void));
          const host = yield* Effect.flatMap(hub.join("arena"), (room) =>
            hostOf(room, 600_000)
          ).pipe(Scope.provide(leaving));
          const dice = new Rng(4);
          // A second, which is 30 of its ticks: it takes 50 to run the 200
          // turns it has, 4 at a time.
          const [ada] = yield* seat(hub, host, ["ada"], () => 0, 1000);
          for (let step = 0; step < 200; step++) {
            hub.step();
            yield* act(host.app, dice);
            yield* Effect.orDie(host.tick());
            yield* TestClock.adjust(1000 / HZ);
          }
          expect(yield* host.leave).toBe(true);
          const last = {
            tick: host.app.time.tick,
            hash: yield* hashOf(host.app),
            log: [...host.app.actionLog],
          };
          yield* Scope.close(leaving, Exit.void);
          let failed: unknown;
          let step = 0;
          for (; failed === undefined && step < 10 * HZ; step++) {
            hub.step();
            failed = failure(yield* Effect.exit(ada!.peer.tick()));
            yield* TestClock.adjust(1000 / HZ);
          }
          expect(yield* ending(ada!, failed)).toEqual(ended(ada!, last));
          expect(step).toBeGreaterThan(50);
        })
      )
  );
});

/** A room whose channels keep each frame they send in `sent`, in order. */
const telling = (room: Room.Room, sent: Uint8Array[]): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => ({
      send: (bytes: Uint8Array, options?: { readonly to?: string }) =>
        Effect.andThen(
          channel.send(bytes, options),
          Effect.sync(() => {
            sent.push(bytes);
          })
        ),
      receive: channel.receive,
    })),
});

/**
 * A room whose channels lose the first copy of the host's turn for the tick
 * of the save a piece names, unless it comes with a farewell: the first turn
 * a peer that comes in needs, which its host sends it again once it hears
 * what it has, or with its farewell. One the farewell carries is lost for
 * good.
 */
const losingTheFirst = (room: Room.Room): Room.Room => {
  let save: number | undefined;
  let lost = false;
  return {
    me: room.me,
    get members() {
      return room.members;
    },
    changes: room.changes,
    channel: (name) =>
      Effect.map(room.channel(name), (channel) => ({
        send: channel.send,
        receive: () =>
          Effect.map(channel.receive(), (all) => {
            const bade = all.some(
              (one) =>
                "bytes" in one && Exit.isSuccess(Message.decodeGone(one.bytes))
            );
            return all.filter((one) => {
              if (!("bytes" in one)) {
                return true;
              }
              const piece = Message.decodePiece(one.bytes);
              if (Exit.isSuccess(piece)) {
                save = piece.value.tick;
                return true;
              }
              const turn = Message.decodeTurn(one.bytes);
              if (
                !lost &&
                !bade &&
                Exit.isSuccess(turn) &&
                turn.value.tick === save
              ) {
                lost = true;
                return false;
              }
              return true;
            });
          }),
      })),
  };
};

/**
 * Ada comes in, running ahead as `ahead` says, over a hub that holds each
 * frame `delay` steps, as her host bids its game farewell as `how` says,
 * `after` ticks after the tick of her save, and the first turn she needs is
 * lost on its way. Returns how she ended: by her join, or by her tick, and
 * then as she is and as she is to be; whether every turn her host sent went
 * on the wire before its farewell; and how many turns it sent after.
 */
const comesAsHostGoes = (
  how: Farewell,
  delay: number,
  after: number,
  ahead: number | undefined
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const dice = new Rng(after + 1);
      const hub = Hub.make({ delay });
      const leaving = yield* Scope.make();
      yield* Effect.addFinalizer(() => Scope.close(leaving, Exit.void));
      const sent: Uint8Array[] = [];
      const host = yield* Effect.flatMap(hub.join("arena"), (room) =>
        hostOf(telling(room, sent), 600_000)
      ).pipe(Scope.provide(leaving));
      let done: Exit.Exit<Peer, unknown> | undefined;
      yield* Effect.forkChild(
        Effect.flatMap(
          Effect.exit(
            Effect.flatMap(hub.join("ada"), (room) =>
              joinOf(losingTheFirst(room), ahead, 600_000)
            )
          ),
          (exit) =>
            Effect.sync(() => {
              done = exit;
            })
        )
      );
      yield* Effect.yieldNow;
      // The tick of her save, then so many more.
      for (let counted = -1, step = 0; counted < after; step++) {
        if (step === 200) {
          return yield* Effect.die(new Error("ada was never counted"));
        }
        hub.step();
        yield* act(host.app, dice);
        yield* Effect.orDie(host.tick());
        if (counted >= 0 || host.stats.saves > 0) {
          counted++;
        }
        yield* TestClock.adjust(1000 / HZ);
        yield* Effect.yieldNow;
      }
      const last = yield* bid(how, host, hub, dice);
      if (how === "leaves and lets its room go") {
        yield* Scope.close(leaving, Exit.void);
      }
      // The farewell went, every turn before it with it.
      const farewell = sent.length;
      const bidAt = sent.findIndex((bytes) =>
        Exit.isSuccess(Message.decodeGone(bytes))
      );
      const turnsFirst =
        bidAt >= 0 &&
        sent.findLastIndex((bytes) =>
          Exit.isSuccess(Message.decodeTurn(bytes))
        ) < bidAt;
      const resent = () =>
        sent
          .slice(farewell)
          .filter((bytes) => Exit.isSuccess(Message.decodeTurn(bytes))).length;
      let ada: Seat | undefined;
      for (let step = 0; step < 10 * HZ; step++) {
        hub.step();
        if (how !== "leaves and lets its room go") {
          yield* Effect.orDie(host.tick());
        }
        if (ada === undefined && done !== undefined) {
          if (Exit.isFailure(done)) {
            return {
              by: "join",
              failed: failure(done),
              turnsFirst,
              resent: resent(),
            } as const;
          }
          ada = {
            name: "ada",
            peer: done.value,
            start: done.value.app.time.tick,
          };
        }
        if (ada !== undefined) {
          yield* act(ada.peer.app, dice);
          const ticked = yield* Effect.exit(ada.peer.tick());
          if (Exit.isFailure(ticked)) {
            return {
              by: "tick",
              is: yield* ending(ada, failure(ticked)),
              toBe: ended(ada, last),
              turnsFirst,
              resent: resent(),
            } as const;
          }
        }
        yield* TestClock.adjust(1000 / HZ);
        yield* Effect.yieldNow;
      }
      return yield* Effect.die(new Error("ada never ended"));
    })
  );

describe("a peer that comes in as its host bids it farewell", () => {
  for (const how of [
    "leaves",
    "leaves on a tick",
    "leaves as it reads its devices",
    "leaves as it handles an action",
    "leaves and lets its room go",
    "shuts",
    "shuts on a tick",
  ] as const) {
    it.effect(
      `runs the turns that came as it loaded its save, and ends on its host's last tick with its world and its log, when its host ${how} 1 to 3 ticks after its save's tick, or with Session.Dropped by its join, too, when on that tick, running ahead 0, 1 or as it does unless told, over hubs that hold each frame 1 or 2 steps, and its host sends every turn before its farewell and none after`,
      () =>
        Effect.gen(function* () {
          for (const delay of [1, 2]) {
            for (let after = 0; after <= 3; after++) {
              for (const ahead of AHEAD) {
                const came = yield* comesAsHostGoes(how, delay, after, ahead);
                expect(came.turnsFirst).toBe(true);
                expect(came.resent).toBe(0);
                if (came.by === "tick") {
                  expect(came.is).toEqual(came.toBe);
                } else {
                  // The farewell came with the last piece of her save.
                  expect(after).toBe(0);
                  expect(came.failed).toEqual(
                    new Session.Dropped({ peer: "ada", host: "arena" })
                  );
                }
              }
            }
          }
        }),
      60_000
    );
  }
});
