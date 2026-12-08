/**
 * Peers that join a game a host began alone, leave it and vanish from it,
 * each through `Session.Joined` and `Session.Left`, which the host issues.
 */
import { describe, expect, it } from "@effect/vitest";
import { Replay, World } from "arcadekit";
import { Effect } from "effect";

import { Hub, Session } from "../src/index.ts";
import {
  Hall,
  Hallway,
  Pile,
  Tap,
  Taps,
  beside,
  entered,
  expectAsHost,
  hosting,
  kit,
  level,
  walk,
} from "./hallway.ts";

describe("a peer that joins a game a host began alone", () => {
  it.effect(
    "joins at tick 150, and at the start, each ending on the host's tick, hash and log, and each recording plays back alone",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        // Edsger comes at the start, and the host's player lays pebbles.
        const [edsger] = yield* entered(hub, [host], "arena", ["edsger"]);
        const early = edsger!.app.time.tick;
        for (let step = 0; host.app.time.tick < 150; step++) {
          if (step % 10 === 0) {
            yield* host.app.enqueue(Pile, { count: 3 });
            yield* edsger!.app.enqueue(Tap, { value: 2 });
          }
          yield* walk(hub, [host, edsger!], 1);
        }
        const [ada] = yield* entered(hub, [host, edsger!], "arena", ["ada"]);
        const late = ada!.app.time.tick;
        expect(late).toBeGreaterThanOrEqual(150);
        for (let step = 0; step < 100; step++) {
          if (step % 10 === 0) {
            yield* ada!.app.enqueue(Tap, { value: 1 });
            yield* host.app.enqueue(Pile, { count: 1 });
          }
          yield* walk(hub, [host, edsger!, ada!], 1);
        }
        yield* level(hub, host, [edsger!, ada!]);
        expectAsHost(yield* beside(host, edsger!, early));
        expectAsHost(yield* beside(host, ada!, late));
        // The host came in on its first tick, then each peer on the tick
        // after the host heard it ask.
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
          "arena",
          "edsger",
          "ada",
        ]);
        const hall = (yield* ada!.app.read(World)).singleton(Hall);
        expect(hall).toMatchObject({ in: 3, came: 3, went: 0 });
        expect((yield* ada!.app.read(World)).singleton(Taps).sum).toBe(
          2 * 15 + 10
        );
        // Each recording plays back alone, the joiners' from their saves.
        for (const walker of [host, edsger!, ada!]) {
          const alone = yield* Replay.verify(
            yield* Replay.record(walker.app),
            Hallway,
            { hashEvery: 1 }
          );
          expect((yield* alone.read(World)).hash()).toBe(
            (yield* walker.app.read(World)).hash()
          );
        }
      }).pipe(Effect.scoped),
    60_000
  );

  it.effect(
    "issues no Session.Joined from a host that doesn't play, and puts nothing its app issues on a turn",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "server", { plays: false });
        const [ada] = yield* entered(hub, [host], "server", ["ada"]);
        const start = ada!.app.time.tick;
        yield* host.app.enqueue(Tap, { value: 5 });
        yield* ada!.app.enqueue(Tap, { value: 1 });
        yield* walk(hub, [host, ada!], 10);
        yield* level(hub, host, [ada!]);
        expectAsHost(yield* beside(host, ada!, start));
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual(["ada"]);
        expect(kit(host.app.actionLog, Tap.name)).toEqual(["ada"]);
        expect((yield* host.app.read(World)).singleton(Hall).in).toBe(1);
      }).pipe(Effect.scoped)
  );
});
