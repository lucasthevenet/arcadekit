/**
 * A game a host orders whose peers come and go at random: they join, play,
 * leave, are cut off, vanish, crash and come back, over a wire that holds
 * frames back and brings some twice.
 */
import { describe, expect, it } from "@effect/vitest";
import { World } from "arcadekit";
import type { Action } from "arcadekit";
import { Rng } from "arcadekit/Ecs";
import { Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";

import { Hub, Session } from "../src/index.ts";
import {
  HZ,
  Hall,
  Tap,
  beside,
  expectAsHost,
  hosting,
  joining,
  level,
} from "./hallway.ts";
import type { Walker } from "./hallway.ts";
import { failure, unsteady } from "./hosts.ts";

/** How long, in ticks, the host waits for a peer that says nothing. */
const AWAY = 2 * HZ;

/** One time a peer came into the game: what its player issued, and how it ended. */
interface Visit {
  readonly taps: number[];
  ended?: "left" | "vanished" | "crashed";
}

/** Where a peer is, of the eight that come and go. */
type Place =
  | { readonly at: "out" }
  | {
      readonly at: "joining";
      readonly scope: Scope.Closeable;
      done?: Exit.Exit<Walker, unknown>;
    }
  | {
      readonly at: "in";
      readonly scope: Scope.Closeable;
      readonly walker: Walker;
      readonly start: number;
      readonly visit: Visit;
      /** The step it is cut off until, while it is. */
      cut: number | undefined;
    }
  | {
      readonly at: "leaving";
      readonly scope: Scope.Closeable;
      readonly visit: Visit;
      done?: Exit.Exit<boolean>;
    };

/** The kit's actions and the taps from `name`, in the order of a log. */
const story = (log: readonly Action.LogEntry[], name: string) =>
  log.flatMap((entry) =>
    "name" in entry && entry.from === name
      ? [
          entry.name === Tap.name
            ? (entry.payload as { value: number }).value
            : entry.name === Session.Left.name
              ? `left${(entry.payload as { vanished: boolean }).vanished ? " vanished" : ""}`
              : "joined",
        ]
      : []
  );

/**
 * Plays `steps` ticks of a game whose eight peers come and go as `seed`
 * says, then lets them settle, and checks that each peer in the game ends
 * on the host's world, that what the host keeps stays bounded, and that
 * each peer's taps landed once, in order, all of them for one that left.
 */
const comings = (seed: number, steps: number) =>
  Effect.scoped(
    Effect.gen(function* () {
      const dice = new Rng(seed);
      const hub = Hub.make({ delay: { min: 0, max: dice.int(1, 4) }, seed });
      let rooms = 0;
      const shaky = {
        join: (name: string) =>
          Effect.map(hub.join(name), (room) =>
            unsteady(room, new Rng(seed * 101 + rooms++))
          ),
      };
      const host = yield* hosting(shaky, "host", {
        awayFor: (AWAY / HZ) * 1000,
      });
      const names = Array.from({ length: 8 }, (_, at) => `p${at}`);
      const places = new Map<string, Place>(
        names.map((name) => [name, { at: "out" }])
      );
      const visits = new Map<string, Visit[]>(names.map((name) => [name, []]));
      let tapped = 0;
      let mostKept = 0;
      let mostSaves = 0;
      /** Lets go of a peer's connection and room. */
      const out = Effect.fnUntraced(function* (name: string, place: Place) {
        if (place.at !== "out") {
          yield* Scope.close(place.scope, Exit.void);
        }
        places.set(name, { at: "out" });
      });
      for (let step = 0; step < steps + 10 * HZ; step++) {
        // The last ten seconds, nobody comes, plays or goes: a peer cut off
        // is back, and one that leaves has gone, within four.
        const settling = step >= steps;
        for (const name of names) {
          const place = places.get(name)!;
          if (place.at === "out") {
            if (!settling && dice.int(1, 100) === 1) {
              const scope = yield* Scope.make();
              const joining_: Place = { at: "joining", scope };
              places.set(name, joining_);
              yield* Effect.forkChild(
                Effect.flatMap(
                  Effect.exit(
                    Scope.provide(
                      joining(shaky, name, "host", { awayFor: 4000 }),
                      scope
                    )
                  ),
                  (exit) =>
                    Effect.sync(() => {
                      joining_.done = exit;
                    })
                )
              );
            }
          } else if (place.at === "joining") {
            const joined = place.done;
            if (joined !== undefined) {
              expect(failure(joined), `seed ${seed}, ${name}`).toBe(undefined);
            }
            if (joined !== undefined && Exit.isSuccess(joined)) {
              const walker = joined.value;
              const visit: Visit = { taps: [] };
              visits.get(name)!.push(visit);
              places.set(name, {
                at: "in",
                scope: place.scope,
                walker,
                start: walker.app.time.tick,
                visit,
                cut: undefined,
              });
            }
          } else if (place.at === "in") {
            if (place.cut !== undefined) {
              if (step >= place.cut) {
                hub.reconnect(name);
                place.cut = undefined;
              }
              continue;
            }
            const roll = settling ? 1000 : dice.int(1, 1000);
            if (roll <= 60) {
              place.visit.taps.push(tapped);
              yield* place.walker.app.enqueue(Tap, { value: tapped++ });
            } else if (roll <= 62) {
              const leaving: Place = {
                at: "leaving",
                scope: place.scope,
                visit: place.visit,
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
              // Back within the host's patience, or not.
              place.cut = step + dice.int(1, 2 * AWAY);
            } else if (roll === 66) {
              place.visit.ended = "crashed";
              yield* out(name, place);
            }
          } else if (place.done !== undefined) {
            expect(failure(place.done), `seed ${seed}, ${name}`).toBe(
              undefined
            );
            // False for one the host forgot while it was cut off, before it
            // took its last.
            place.visit.ended =
              Exit.isSuccess(place.done) && place.done.value
                ? "left"
                : "vanished";
            yield* out(name, place);
          }
        }
        hub.step();
        yield* Effect.orDie(host.tick());
        for (const name of names) {
          const place = places.get(name)!;
          if (place.at !== "in") {
            continue;
          }
          const exit = yield* Effect.exit(place.walker.tick());
          if (Exit.isFailure(exit)) {
            // One the host forgot while it was cut off, or whose host it
            // couldn't hear for longer than it waits.
            const error = failure(exit);
            expect(
              error instanceof Session.Dropped ||
                error instanceof Session.AwayTooLong,
              `seed ${seed}, ${name}: ${String(error)}`
            ).toBe(true);
            place.visit.ended = "vanished";
            if (place.cut !== undefined) {
              hub.reconnect(name);
            }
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
        expectAsHost(yield* beside(host, walker, start));
      }
      // The host keeps the turns a peer hasn't said it has, for its patience
      // after the peer's last word at most. A peer back from being cut off
      // may say that word before the turns it missed reach it, so how far it
      // has them, as it said, may be as old again, and the wire holds frames
      // back for eight receives at most. And it keeps a save for each peer
      // coming in at most.
      expect(mostKept, `seed ${seed}`).toBeLessThanOrEqual(2 * AWAY + 8);
      expect(mostSaves, `seed ${seed}`).toBeLessThanOrEqual(names.length);
      const hall = (yield* host.app.read(World)).singleton(Hall);
      expect(hall.in, `seed ${seed}`).toBe(1 + inside.length);
      // Each visit, in the host's log: it came, its taps landed once and in
      // order, all of them when it left, and it went as it did.
      for (const name of names) {
        const told = story(host.app.actionLog, name);
        const seen: (string | number)[][] = [];
        for (const entry of told) {
          if (entry === "joined") {
            seen.push([]);
          } else {
            seen.at(-1)!.push(entry);
          }
        }
        const had = visits.get(name)!;
        expect(seen.length, `seed ${seed}, ${name}`).toBe(had.length);
        for (const [at, visit] of had.entries()) {
          const taps = seen[at]!.filter((one) => typeof one === "number");
          const went = seen[at]!.filter((one) => typeof one === "string");
          expect(taps, `seed ${seed}, ${name}`).toEqual(
            visit.taps.slice(0, taps.length)
          );
          if (visit.ended === "left") {
            expect(taps, `seed ${seed}, ${name}`).toEqual(visit.taps);
            expect(went, `seed ${seed}, ${name}`).toEqual(["left"]);
          } else if (visit.ended === undefined) {
            expect(went, `seed ${seed}, ${name}`).toEqual([]);
          } else {
            expect(went, `seed ${seed}, ${name}`).toEqual(["left vanished"]);
          }
        }
      }
    })
  );

describe("a game a host orders whose peers come and go", () => {
  it.effect(
    "ends each peer in the game on the host's world, with what each issued on the turns once and in order, over 200 seeds",
    () =>
      Effect.gen(function* () {
        for (let seed = 1; seed <= 200; seed++) {
          yield* comings(seed, 3000);
        }
      }),
    600_000
  );
});
