/**
 * A game a host orders whose peers come and go at random: they ask, and an
 * `admit` that takes up to three seconds lets them in or refuses them; they
 * play or watch, leave, are cut off as they ask, play or leave, vanish, and
 * crash as they ask or play, over a wire that holds frames back and brings
 * some twice, with a save of a frame or of many.
 *
 * The host waits two seconds for a peer that gets nowhere, or four. With
 * four, a peer cut off for two seconds at most at a time, at any moment from
 * its ask on, is one the host must keep: one it lets go of fails the seed.
 *
 * By default it plays the seeds that found a bug, and a few more, for 1,500
 * ticks each. `COMING=all` plays the whole sweep: seeds 1 to 400 for 3,000
 * ticks each, then seeds 1 to 30 with a save of about 2 MB for 1,500, each
 * with the host waiting two seconds and then four. `COMING=101-200` plays one
 * batch of the first, `COMING=big:1-30` of the second, and `COMING=4s:101-200`
 * or `COMING=4s:big:1-30` the same with the host waiting four seconds.
 */
import { describe, expect, it } from "@effect/vitest";
import { Save, Seed, World } from "arcadekit";
import type { Action } from "arcadekit";
import { Rng } from "arcadekit/Ecs";
import { Cause, Effect, Exit, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { Hub, Session } from "../src/index.ts";
import { PIECE } from "../src/Session/frame.ts";
import {
  HZ,
  Hall,
  Hallway,
  Pile,
  Tap,
  beside,
  expectAsHost,
  expectSureAsHost,
  level,
  sureBeside,
} from "./hallway.ts";
import type { Walker } from "./hallway.ts";
import { failure, framed, unsteady } from "./hosts.ts";

/** How long, in ticks, a peer that asks waits for its host. */
const PATIENCE = 6 * HZ;

/** The most ticks a frame takes to arrive: four on the hub, eight in a room. */
const TRIP = 4 + 8;

/** What a peer says as it asks, and what the host refuses one with. */
const Ticket = Session.entry({
  hello: Schema.Struct({ ticket: Schema.Int }),
  refusal: Schema.Struct({ full: Schema.Int }),
});

/** One time a peer that plays came into the game: what its player issued, and how it ended. */
interface Visit {
  readonly taps: number[];
  ended?: "left" | "vanished" | "crashed";
  /** What its `leave` said, once it has. */
  said?: boolean;
}

/**
 * A join of a peer that plays, in the order it began: one that came in, or
 * one that didn't, which the host may have let in all the same, and then
 * let go of.
 */
type Attempt =
  | { readonly in: true; readonly visit: Visit }
  | { readonly in: false };

/** Where a peer is, of the eight that come and go. */
type Place =
  | { readonly at: "out" }
  | {
      readonly at: "joining";
      readonly scope: Scope.Closeable;
      readonly watch: boolean;
      readonly ticket: number;
      cut: number | undefined;
      /** How many ticks it was cut off for in all. */
      away: number;
      done?: Exit.Exit<Walker, unknown>;
    }
  | {
      readonly at: "in";
      readonly scope: Scope.Closeable;
      readonly walker: Walker;
      readonly start: number;
      readonly visit: Visit;
      readonly watch: boolean;
      cut: number | undefined;
    }
  | {
      readonly at: "leaving";
      readonly scope: Scope.Closeable;
      readonly visit: Visit;
      readonly watch: boolean;
      cut: number | undefined;
      /** Whether it was cut off as it left. */
      cutOff: boolean;
      done?: Exit.Exit<boolean>;
    };

/** The kit's actions and the taps from `name`, with the tick of each, in the order of a log. */
const story = (log: readonly Action.LogEntry[], name: string) =>
  log.flatMap((entry) =>
    "name" in entry && entry.from === name
      ? [
          {
            tick: entry.tick,
            what:
              entry.name === Tap.name
                ? (entry.payload as { value: number }).value
                : entry.name === Session.Left.name
                  ? `left${(entry.payload as { vanished: boolean }).vanished ? " vanished" : ""}`
                  : entry.name === Session.Joined.name
                    ? "joined"
                    : `? ${entry.name}`,
          },
        ]
      : []
  );

/** One time the host's log says a peer was in its game. */
interface Seen {
  readonly joined: number;
  readonly left: number | undefined;
  readonly what: (string | number)[];
}

/**
 * Plays `steps` ticks of a game, with `pebbles` on its floor, whose eight
 * peers come and go as `seed` says, with a host that waits `waits` ticks for
 * a peer that gets nowhere, then lets them settle, and checks that each peer
 * in the game ends on the host's world; that each join ended as it may; that
 * the host let go of no peer that was never away long; that each peer's taps
 * landed once and in order, all of them before its going when its `leave`
 * said true; that a `leave` not cut off said false only of a peer away long;
 * that a join that didn't come in was let in once at most, and let go of
 * within the host's patience; that every frame fits what a relay takes; and
 * that what the host keeps stays within its bounds.
 */
const comings = (seed: number, steps: number, pebbles: number, waits: number) =>
  Effect.scoped(
    Effect.gen(function* () {
      // A peer away no longer than this at a time is there for its host: it
      // says how far it has the turns a second after it is back, and the
      // turns and its word each take a trip.
      const honest = waits - HZ - 2 * TRIP - 6;
      // Per name, since its join began: when the stretch it is away began,
      // when it was last back, and the longest stretch. Two cuts with less
      // than a second and a trip there and back between them are one.
      const absent = new Map<
        string,
        { from: number; back: number | undefined; longest: number }
      >();
      const cut = (name: string, step: number) => {
        const was = absent.get(name)!;
        if (was.back === undefined || step - was.back >= HZ + 2 * TRIP) {
          was.from = step;
        }
      };
      const back = (name: string, step: number) => {
        const was = absent.get(name)!;
        was.longest = Math.max(was.longest, step - was.from);
        was.back = step;
      };
      /** The longest `name` was away at a time, by `step`, cut off still or not. */
      const longest = (name: string, step: number, still: boolean) => {
        const was = absent.get(name)!;
        return Math.max(was.longest, still ? step - was.from : 0);
      };
      /**
       * Fails the seed when the host let go of `name` though it was never
       * away long, at `step`, cut off still or not.
       */
      const kept = (
        name: string,
        how: string,
        step: number,
        still: boolean
      ) => {
        const most = longest(name, step, still);
        expect(
          honest <= 0 || most > honest,
          `seed ${seed}, ${name}: ${how}, though never away for more than ${most} ticks at a time`
        ).toBe(true);
      };
      const dice = new Rng(seed);
      const paces = new Rng(seed * 7919 + 1);
      const hub = Hub.make({ delay: { min: 0, max: dice.int(1, 4) }, seed });
      const over: string[] = [];
      let rooms = 0;
      const shaky = (name: string) =>
        Effect.map(hub.join(name), (room) =>
          framed(unsteady(room, new Rng(seed * 977 + rooms++), 8), over)
        );
      const slow = new Rng(seed * 31 + 7);
      const host = yield* Session.host(Hallway, yield* shaky("host"), {
        channel: "hall",
        hz: HZ,
        hashEvery: 1,
        awayFor: (waits / HZ) * 1000,
        entry: Ticket,
        admit: ({ hello }) =>
          Effect.gen(function* () {
            yield* Effect.sleep(slow.int(0, 3000));
            if (hello.ticket % 5 === 0) {
              return yield* Effect.fail({ full: hello.ticket });
            }
          }),
      }).pipe(Seed.withSeed(seed));
      if (pebbles > 0) {
        yield* host.app.enqueue(Pile, { count: pebbles });
      }
      const names = Array.from({ length: 8 }, (_, at) => `p${at}`);
      const places = new Map<string, Place>(
        names.map((name) => [name, { at: "out" }])
      );
      const attempts = new Map<string, Attempt[]>(
        names.map((name) => [name, []])
      );
      const watched: number[] = [];
      let tapped = 0;
      let mostKept = 0;
      let mostSaves = 0;
      /** Lets go of a peer's connection and room. */
      const out = Effect.fnUntraced(function* (name: string, place: Place) {
        if (place.at !== "out") {
          if (place.cut !== undefined) {
            hub.reconnect(name);
          }
          yield* Scope.close(place.scope, Exit.void);
        }
        places.set(name, { at: "out" });
      });
      /** Whether a peer is cut off, after bringing it back if its time is up. */
      const away = (
        name: string,
        place: { cut: number | undefined },
        step: number
      ) => {
        if (place.cut === undefined) {
          return false;
        }
        if (step >= place.cut) {
          hub.reconnect(name);
          back(name, step);
          place.cut = undefined;
        }
        return true;
      };
      for (let step = 0; step < steps + 10 * HZ; step++) {
        // The last ten seconds, nobody comes, plays or goes: a peer cut off
        // is back, and one that leaves has gone.
        const settling = step >= steps;
        for (const name of names) {
          const place = places.get(name)!;
          if (place.at === "out") {
            if (!settling && dice.int(1, 60) === 1) {
              const scope = yield* Scope.make();
              const watch = dice.int(1, 5) === 1;
              const ticket = dice.int(0, 9);
              // None past the turns it has, one, a little, as many as by
              // default, or twice that, from dice of their own: a watcher
              // runs none.
              const ahead = [0, 1, 2, 8, 16][paces.int(0, 4)]!;
              const asking: Place = {
                at: "joining",
                scope,
                watch,
                ticket,
                cut: undefined,
                away: 0,
              };
              places.set(name, asking);
              absent.set(name, { from: step, back: undefined, longest: 0 });
              yield* Effect.forkChild(
                Effect.flatMap(
                  Effect.exit(
                    Scope.provide(
                      Effect.flatMap(shaky(name), (room) =>
                        Session.join(Hallway, room, {
                          channel: "hall",
                          host: "host",
                          hz: HZ,
                          hashEvery: 1,
                          awayFor: 6000,
                          entry: Ticket,
                          hello: { ticket },
                          watch,
                          ahead,
                        })
                      ),
                      scope
                    )
                  ),
                  (exit) =>
                    Effect.sync(() => {
                      asking.done = exit;
                    })
                )
              );
            }
          } else if (place.at === "joining") {
            if (away(name, place, step)) {
              continue;
            }
            const joined = place.done;
            if (joined !== undefined) {
              if (Exit.isSuccess(joined)) {
                const walker = joined.value;
                const visit: Visit = { taps: [] };
                if (!place.watch) {
                  attempts.get(name)!.push({ in: true, visit });
                }
                places.set(name, {
                  at: "in",
                  scope: place.scope,
                  walker,
                  start: walker.app.time.tick,
                  visit,
                  watch: place.watch,
                  cut: undefined,
                });
                continue;
              }
              // Refused for a ticket the host refuses; let in and let go of
              // before its save came; or cut off for its patience, as it
              // hears from its host twice a second while it asks.
              const error = failure(joined);
              if (error instanceof Session.JoinRefused) {
                expect(error.refusal, `seed ${seed}, ${name}`).toEqual({
                  full: place.ticket,
                });
                expect(place.ticket % 5, `seed ${seed}, ${name}`).toBe(0);
              } else if (error instanceof Session.AwayTooLong) {
                expect(place.away, `seed ${seed}, ${name}`).toBeGreaterThan(
                  Math.min(2 * waits, PATIENCE - HZ - 2 * TRIP)
                );
              } else {
                expect(error, `seed ${seed}, ${name}`).toBeInstanceOf(
                  Session.Dropped
                );
                kept(name, "its join failed with Session.Dropped", step, false);
              }
              if (!place.watch) {
                attempts.get(name)!.push({ in: false });
              }
              yield* out(name, place);
              continue;
            }
            const roll = settling ? 1000 : dice.int(1, 1000);
            if (roll <= 8) {
              hub.disconnect(name);
              cut(name, step);
              place.cut = step + dice.int(1, 2 * waits);
              place.away += place.cut - step;
            } else if (roll === 9) {
              // It crashes as it asks, or as its save comes.
              if (!place.watch) {
                attempts.get(name)!.push({ in: false });
              }
              yield* out(name, place);
            }
          } else if (place.at === "in") {
            if (away(name, place, step)) {
              continue;
            }
            const roll = settling ? 1000 : dice.int(1, 1000);
            if (roll <= 60) {
              if (place.watch) {
                watched.push(tapped);
              } else {
                place.visit.taps.push(tapped);
              }
              yield* place.walker.app.enqueue(Tap, { value: tapped++ });
            } else if (roll <= 62) {
              const leaving: Place = {
                at: "leaving",
                scope: place.scope,
                visit: place.visit,
                watch: place.watch,
                cut: undefined,
                cutOff: false,
              };
              places.set(name, leaving);
              yield* Effect.forkChild(
                Effect.flatMap(Effect.exit(place.walker.leave), (exit) =>
                  Effect.sync(() => {
                    leaving.done = exit;
                  })
                )
              );
            } else if (roll <= 65) {
              hub.disconnect(name);
              cut(name, step);
              // Back within the host's patience, or not.
              place.cut = step + dice.int(1, 2 * waits);
            } else if (roll === 66) {
              place.visit.ended = "crashed";
              yield* out(name, place);
            }
          } else {
            if (place.done !== undefined) {
              expect(failure(place.done), `seed ${seed}, ${name}`).toBe(
                undefined
              );
              const said = Exit.isSuccess(place.done) && place.done.value;
              // One cut off as it left may not hear the turn that holds its
              // going; one that wasn't hears it, unless the host let it go.
              if (!said && !place.cutOff) {
                kept(name, "its leave said false", step, false);
              }
              place.visit.said = said;
              place.visit.ended = said ? "left" : "vanished";
              yield* out(name, place);
              continue;
            }
            if (away(name, place, step)) {
              continue;
            }
            if (!settling && dice.int(1, 200) === 1) {
              hub.disconnect(name);
              cut(name, step);
              place.cut = step + dice.int(1, 2 * waits);
              place.cutOff = true;
            }
          }
        }
        hub.step();
        yield* Effect.orDie(host.tick());
        for (const name of names) {
          const place = places.get(name)!;
          if (place.at !== "in") {
            continue;
          }
          const { ahead } = place.walker;
          const { rewinds, resimulated } = place.walker.stats;
          const exit = yield* Effect.exit(place.walker.tick());
          // It keeps a moment for no more ticks than it may run ahead, and
          // a call goes back once at most, and no further.
          const { stats } = place.walker;
          const said = `seed ${seed}, ${name}, step ${step}`;
          expect(stats.kept, said).toBeLessThanOrEqual(ahead);
          expect(stats.rewinds - rewinds, said).toBeLessThanOrEqual(1);
          expect(stats.resimulated - resimulated, said).toBeLessThanOrEqual(
            ahead * (stats.rewinds - rewinds)
          );
          if (Exit.isFailure(exit)) {
            const still = place.cut !== undefined;
            if (failure(exit) instanceof Session.AwayTooLong) {
              // Cut off for its own patience: it heard nothing of its host.
              expect(
                longest(name, step, still),
                `seed ${seed}, ${name}`
              ).toBeGreaterThan(PATIENCE - HZ - 2 * TRIP);
            } else {
              // One the host let go of while it was cut off.
              expect(failure(exit), `seed ${seed}, ${name}`).toBeInstanceOf(
                Session.Dropped
              );
              kept(name, "its tick failed with Session.Dropped", step, still);
            }
            place.visit.ended = "vanished";
            yield* out(name, place);
          }
        }
        mostKept = Math.max(mostKept, host.stats.unheard);
        mostSaves = Math.max(mostSaves, host.stats.saves);
        yield* TestClock.adjust(1000 / HZ);
        yield* Effect.yieldNow;
      }
      const inside = names.flatMap((name) => {
        const place = places.get(name)!;
        return place.at === "in" ? [{ name, ...place }] : [];
      });
      yield* level(
        hub,
        host,
        inside.map(({ walker }) => walker)
      );
      for (const { start, walker } of inside) {
        if (walker.ahead === 0) {
          expectAsHost(yield* beside(host, walker, start));
        } else {
          // One that runs ahead is sure of every tick up to the host's.
          expectSureAsHost(sureBeside(host, walker, start));
        }
      }
      expect(over, `seed ${seed}`).toEqual([]);
      // The host keeps the turns that a peer in its game that got somewhere
      // within its patience may not have: of a peer whose save takes P
      // pieces, for (ceil(P / 16) + 1) times its patience at most. And it
      // keeps a save for each peer coming in at most.
      const pieces = Math.ceil(
        Save.encode(yield* Save.make(host.app)).length / PIECE
      );
      const window = Math.ceil(pieces / 16) + 1;
      expect(mostKept, `seed ${seed}`).toBeLessThanOrEqual(window * waits);
      expect(mostSaves, `seed ${seed}`).toBeLessThanOrEqual(names.length);
      const hall = (yield* host.app.read(World)).singleton(Hall);
      expect(hall.in, `seed ${seed}`).toBe(
        1 + inside.filter(({ watch }) => !watch).length
      );
      // What a watcher issued is on no turn.
      for (const tap of watched) {
        expect(
          host.app.actionLog.some(
            (entry) =>
              "name" in entry &&
              entry.name === Tap.name &&
              (entry.payload as { value: number }).value === tap
          ),
          `seed ${seed}: watched ${tap}`
        ).toBe(false);
      }
      // Each time the host's log says a peer was in its game, in order: a
      // join that came in, with its taps once and in order, all of them
      // before its going when its leave said true; or a join that didn't,
      // let in once at most and let go of within the host's patience.
      for (const name of names) {
        const seen: Seen[] = [];
        for (const { tick, what } of story(host.app.actionLog, name)) {
          if (what === "joined") {
            seen.push({ joined: tick, left: undefined, what: [] });
            continue;
          }
          const last = seen.at(-1);
          expect(last, `seed ${seed}, ${name}: ${what}`).toBeDefined();
          last!.what.push(what);
          if (typeof what === "string") {
            seen[seen.length - 1] = { ...last!, left: tick };
          }
        }
        const tried = attempts.get(name)!;
        const said = `seed ${seed}, ${name}: ${JSON.stringify(seen)} for ${JSON.stringify(tried)}`;
        /** Whether what the host saw from `at` on is what was tried from `of` on. */
        const matches = (at: number, of: number): boolean => {
          if (of === tried.length) {
            return at === seen.length;
          }
          const attempt = tried[of]!;
          const one = seen[at];
          if (!attempt.in) {
            const ghost =
              one !== undefined &&
              one.what.length === 1 &&
              one.what[0] === "left vanished" &&
              one.left! - one.joined <= window * waits;
            return matches(at, of + 1) || (ghost && matches(at + 1, of + 1));
          }
          if (one === undefined) {
            return false;
          }
          const { visit } = attempt;
          const taps = one.what.filter((what) => typeof what === "number");
          const went = one.what.filter((what) => typeof what === "string");
          const fits =
            JSON.stringify(taps) ===
              JSON.stringify(visit.taps.slice(0, taps.length)) &&
            (visit.said === true
              ? JSON.stringify(one.what) ===
                JSON.stringify([...visit.taps, "left"])
              : visit.ended === undefined
                ? went.length === 0
                : // A leave that said false may have gone all the same.
                  JSON.stringify(went) === '["left vanished"]' ||
                  (visit.said === false &&
                    JSON.stringify(went) === '["left"]'));
          return fits && matches(at + 1, of + 1);
        };
        expect(matches(0, 0), said).toBe(true);
      }
    })
  );

/** The seeds that found a bug, and a few more, with the host waiting two seconds. */
const SEEDS = [1, 2, 3, 6, 10, 148];

/** The same, with the host waiting four seconds. */
const SEEDS_4S = [6, 15, 232];

/** The sweep `COMING` asks for, if any: see the top of the file. */
const ASKED = process.env["COMING"];

/** A batch of seeds, or a range of them, and how each plays. */
interface Batch {
  readonly from: number;
  readonly to: number;
  readonly seeds: readonly number[];
  readonly steps: number;
  readonly pebbles: number;
  /** How long the host waits, in ticks. */
  readonly waits: number;
}

/** The batches `asked` names, or the seeds that found a bug. */
const batches = (asked: string | undefined): Batch[] => {
  if (asked === undefined) {
    return [
      { from: 0, to: 0, seeds: SEEDS, steps: 1500, pebbles: 0, waits: 2 * HZ },
      {
        from: 0,
        to: 0,
        seeds: SEEDS_4S,
        steps: 1500,
        pebbles: 0,
        waits: 4 * HZ,
      },
    ];
  }
  const range = (text: string) => {
    const [from, to] = text.split("-").map(Number);
    return { from: from!, to: to ?? from! };
  };
  const one = (text: string, waits: number): Batch =>
    text.startsWith("big:")
      ? {
          ...range(text.slice(4)),
          seeds: [],
          steps: 1500,
          pebbles: 130_000,
          waits,
        }
      : { ...range(text), seeds: [], steps: 3000, pebbles: 0, waits };
  if (asked === "all") {
    return [2 * HZ, 4 * HZ].flatMap((waits) => [
      one("1-400", waits),
      one("big:1-30", waits),
    ]);
  }
  return asked.startsWith("4s:")
    ? [one(asked.slice(3), 4 * HZ)]
    : [one(asked, 2 * HZ)];
};

describe("a game a host orders whose peers come and go", () => {
  it.effect(
    "ends each peer in the game on the host's world, with what each issued on the turns once and in order, and each join let in once at most",
    () =>
      Effect.gen(function* () {
        const failed: string[] = [];
        for (const { from, pebbles, seeds, steps, to, waits } of batches(
          ASKED
        )) {
          const each =
            seeds.length > 0
              ? seeds
              : Array.from({ length: to - from + 1 }, (_, at) => from + at);
          for (const seed of each) {
            const exit = yield* Effect.exit(
              comings(seed, steps, pebbles, waits)
            );
            if (Exit.isFailure(exit)) {
              failed.push(
                `seed ${seed}, ${waits / HZ} s, ${pebbles} pebbles: ${String(Cause.squash(exit.cause)).split("\n")[0]}`
              );
            }
          }
        }
        expect(failed).toEqual([]);
      }),
    3_600_000
  );
});
