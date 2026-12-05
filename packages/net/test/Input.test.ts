import { describe, expect, it } from "@effect/vitest";
import { App, Input, Seed, Singleton, System, World } from "arcadekit";
import { Effect } from "effect";

import { Duo, Walk, placesOf } from "../../arcadekit/test/duo.ts";
import {
  Hero,
  Platformer,
  flashes,
  withSource,
} from "../../arcadekit/test/platformer.ts";
import { Session } from "../src/index.ts";
import { network } from "./peers.ts";

describe("the picture of the devices in the world", () => {
  it.effect(
    "is shown once by what draws the game in a session that rolls back past what it drew",
    () =>
      Effect.gen(function* () {
        const seen: string[] = [];
        const Bang = Input.button("in/Bang", ["Space", "KeyB"]);
        const Flash = System.frame("Flash", function* () {
          // This machine's keys, and each player's control.
          const keys = yield* Input.Keyboard;
          for (const code of ["Space", "KeyB"] as const) {
            if (keys.pressed(code)) {
              seen.push(code);
            }
          }
          for (const player of yield* Input.Players) {
            if ((yield* Input.Read(Bang, player)).pressed) {
              seen.push(`${player}'s bang`);
            }
          }
        });
        const source = Input.makeManualSource();
        const ada = yield* Session.make(
          App.define({
            plugins: [Input.controls("in/Bangs", [Bang])],
            systems: [Flash],
          }),
          { me: "ada", others: ["grace"], hz: 60, ahead: 8 }
        ).pipe(Seed.withSeed(0), withSource(source));
        const step = Effect.fnUntraced(function* () {
          expect(yield* ada.tick()).toBe(true);
          yield* ada.frame(0);
        });
        yield* step();
        source.press("Space");
        yield* step();
        yield* step();
        expect(seen).toEqual(["Space", "ada's bang"]);
        // Grace moved the pointer on the first tick: ada goes back past the
        // frames that showed the space bar, and runs its press again.
        ada.receive({
          from: "grace",
          tick: 0,
          actions: [
            { name: Input.Report.name, payload: { axes: { PointerX: 5 } } },
          ],
        });
        yield* step();
        expect(ada.stats.rewinds).toBe(1);
        expect(seen).toEqual(["Space", "ada's bang"]);
        // And she pressed B on the second, which ada had drawn without it:
        // her control, and not ada's keys.
        ada.receive({
          from: "grace",
          tick: 1,
          actions: [
            {
              name: Input.Report.name,
              payload: { down: ["KeyB", "in/Bang"] },
            },
          ],
        });
        yield* step();
        yield* step();
        expect(ada.stats.rewinds).toBe(2);
        expect(seen).toEqual(["Space", "ada's bang", "grace's bang"]);
      })
  );
});

describe("each player's controls", () => {
  it.effect(
    "move each peer's hero by that peer's keys, alike on every peer of a session that rolls back",
    () =>
      Effect.gen(function* () {
        const net = network(5, { min: 1, max: 4 });
        // What each peer's frame reads of the control, naming no player.
        const drawn: number[] = [];
        const Draw = System.frame("pl/Draw", function* () {
          drawn.push(yield* Input.Read(Walk));
        });
        const Drawn = App.define({ plugins: [Duo], systems: [Draw] });
        const join = Effect.fnUntraced(function* (me: string, other: string) {
          const source = Input.makeManualSource();
          const session = yield* Session.make(Drawn, {
            me,
            others: [other],
            hz: 30,
            ahead: 8,
          }).pipe(Seed.withSeed(1), withSource(source));
          return { me, other, source, session };
        });
        const ada = yield* join("ada", "grace");
        const grace = yield* join("grace", "ada");
        const peers = [ada, grace];
        const rounds = Effect.fnUntraced(function* (count: number) {
          for (let i = 0; i < count; i++) {
            net.round();
            for (const peer of peers) {
              for (const message of net.arrivals(peer.me)) {
                peer.session.receive(message);
              }
              yield* peer.session.tick();
              yield* net.send([peer.other], peer.session.outgoing());
            }
          }
        });
        ada.source.press("KeyD");
        grace.source.press("KeyA");
        yield* rounds(10);
        // Each machine draws its own player's.
        yield* ada.session.frame(0);
        yield* grace.session.frame(0);
        expect(drawn).toEqual([1, -1]);
        ada.source.release("KeyD");
        grace.source.release("KeyA");
        yield* rounds(30);
        // Both at the same tick, and sure of every tick a key went down or
        // up in.
        while (ada.session.app.time.tick < grace.session.app.time.tick) {
          yield* rounds(1);
        }
        expect(ada.session.app.time.tick).toBe(grace.session.app.time.tick);
        expect(ada.session.confirmed).toBeGreaterThan(11);
        expect(grace.session.confirmed).toBeGreaterThan(11);
        // Each hero walked right or left as long as its own player held a
        // key, on both peers, though each heard the other's late.
        expect(yield* placesOf(ada.session.app)).toEqual({
          ada: 10,
          grace: -10,
        });
        expect(yield* placesOf(grace.session.app)).toEqual({
          ada: 10,
          grace: -10,
        });
        expect(ada.session.stats.rewinds).toBeGreaterThan(0);
        const hash = (peer: typeof ada) =>
          Effect.map(peer.session.app.read(World), (world) => world.hash());
        expect(yield* hash(ada)).toBe(yield* hash(grace));
      })
  );
});

describe("a platformer", () => {
  it.effect(
    "plays the same when each tick is run again, as a rollback session runs it, and still flashes once a jump",
    () =>
      Effect.gen(function* () {
        flashes.length = 0;
        const source = Input.makeManualSource();
        const test = yield* Session.syncTest(Platformer).pipe(
          Seed.withSeed(3),
          withSource(source)
        );
        const steps = Effect.fnUntraced(function* (count: number) {
          for (let i = 0; i < count; i++) {
            yield* test.tick(1 / 60);
            yield* test.frame();
          }
        });
        source.press("ArrowRight");
        yield* steps(20);
        source.release("ArrowRight");
        source.tap("Space");
        yield* steps(60);
        source.tap("KeyR");
        yield* steps(1);
        source.tap("KeyX");
        yield* steps(1);
        source.tap("KeyX");
        source.move(Input.padAxis(0, 0), -1);
        yield* steps(60);
        // Each tick ran twice to the same hash, system by system.
        expect(test.checked).toBe(142);
        const { jumps } = yield* test.app.read(Singleton.Read(Hero));
        expect([jumps, flashes.length]).toEqual([2, 2]);
      })
  );
});
