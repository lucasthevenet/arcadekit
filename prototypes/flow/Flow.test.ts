/**
 * The convention, played on the kit's driver.
 *
 * A pure scene has no Layer. A linked one is swapped for a fake. A policy
 * awaits the scene it starts, and a covered scene stops drawing. An action
 * in no protocol cannot be sent.
 */
import { readFileSync } from "node:fs";

import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Driver } from "arcadekit";
import type * as DriverTypes from "arcadekit/Driver";
import { Effect, Layer, Schema, SubscriptionRef } from "effect";

import { Coop } from "./grimbonk/Coop.scene.ts";
import { BeginMatch } from "./grimbonk/Party.protocol.ts";
import { Invite, Play } from "./grimbonk/Play.protocol.ts";
import { HostGone, RoomFull, Rooms } from "./grimbonk/Rooms.ts";
import { Cheat } from "./grimbonk/Run.world.ts";
import { OpenParty, PlaySolo } from "./grimbonk/Title.protocol.ts";
import { Watch } from "./grimbonk/Watch.protocol.ts";
import { Battlefield } from "./host/Battlefield.ts";
import { drawn } from "./host/Run.look.ts";
import { Protocol } from "./src/index.ts";

const text = (name: string) =>
  readFileSync(new URL(name, import.meta.url), "utf8");

const quiet: DriverTypes.Paced<RoomFull | HostGone> & DriverTypes.Closes = {
  hz: 60,
  tick: () => Effect.void,
  frame: () => Effect.void,
  close: Effect.void,
};

const roomsOf = (joined: string[]) =>
  Layer.succeed(Rooms, {
    join: (code) => {
      joined.push(code);
      return code === "full"
        ? Effect.fail(RoomFull.make())
        : code === "gone"
          ? Effect.fail(HostGone.make())
          : Effect.succeed(quiet);
    },
  });

const session = (joined: string[]) => {
  const display = Driver.makeManualDisplay();
  let clock = 0;
  drawn.run = 0;
  drawn.party = 0;
  drawn.match = 0;
  const step = (frames: number) =>
    Effect.gen(function* () {
      for (let i = 0; i < frames; i++) {
        yield* Effect.sync(() => {
          display.frame(clock);
          clock += 20;
        });
        yield* Effect.yieldNow;
      }
    });
  const game = Battlefield.play.pipe(
    Effect.provideService(Driver.Display, display),
    Effect.provide(roomsOf(joined))
  );
  return { display, game, step };
};

class Other extends Schema.TaggedError<Other>()("Other", {}) {}

const _undeclared = Coop.toLayer(
  // @ts-expect-error Other is not a rejection Coop declares
  Effect.succeed(() => Effect.fail(Other.make()))
);

type CanSend<P, A> = [A] extends [Protocol.Sends<P>] ? true : false;

describe("a scene is a schema", () => {
  it("keeps the look and the room out of a pure scene", () => {
    const solo = text("./grimbonk/Solo.scene.ts");
    const world = text("./grimbonk/Run.world.ts");
    const coop = text("./grimbonk/Coop.scene.ts");
    expect(solo.includes("three")).toBe(false);
    expect(solo.includes("Look")).toBe(false);
    expect(world.includes("Rooms")).toBe(false);
    expect(coop.includes("toLayer")).toBe(true);
    expect(coop.includes("Rooms")).toBe(true);
  });

  it("publishes a slice, so an internal action and a spectator stay out", () => {
    expectTypeOf<CanSend<typeof Play, typeof Invite>>().toEqualTypeOf<true>();
    expectTypeOf<CanSend<typeof Watch, typeof Invite>>().toEqualTypeOf<false>();
    expectTypeOf<CanSend<typeof Play, typeof Cheat>>().toEqualTypeOf<false>();
  });

  it.effect("plays a pure scene, and the host's look draws it", () =>
    Effect.gen(function* () {
      const { game, step } = session([]);
      const handle = yield* game;
      expect((yield* SubscriptionRef.get(handle.shown)).scene).toBe("Title");
      yield* handle.send(PlaySolo);
      yield* step(8);
      expect((yield* SubscriptionRef.get(handle.shown)).scene).toBe("Solo");
      expect(drawn.run).toBeGreaterThan(0);
      expect(drawn.party).toBe(0);
      const published = (_action: Protocol.Sends<typeof Play>): void => {
        void _action;
      };
      // @ts-expect-error Cheat is in no protocol, so a player cannot send it
      published(Cheat);
    })
  );

  it.effect(
    "stays put when a linked scene rejects, and a null code stays local",
    () =>
      Effect.gen(function* () {
        const joined: string[] = [];
        const { game, step } = session(joined);
        const handle = yield* game;
        yield* handle.send(PlaySolo);
        yield* step(8);
        yield* handle.send(Invite, { code: null });
        yield* step(8);
        expect((yield* SubscriptionRef.get(handle.shown)).scene).toBe("Coop");
        expect(joined).toEqual([]);
      })
  );

  it.effect(
    "records the rejection a scene declared and keeps the current scene",
    () =>
      Effect.gen(function* () {
        const joined: string[] = [];
        const { game, step } = session(joined);
        const handle = yield* game;
        yield* handle.send(PlaySolo);
        yield* step(8);
        yield* handle.send(Invite, { code: "full" });
        yield* step(8);
        expect((yield* SubscriptionRef.get(handle.shown)).scene).toBe("Solo");
        expect(joined).toEqual(["full"]);
        const rejections = yield* SubscriptionRef.get(handle.rejections);
        expect(rejections.at(-1)?.scene).toBe("Coop");
        expect(rejections.at(-1)?.reason).toBeInstanceOf(RoomFull);
      })
  );

  it.effect(
    "covers a scene, stops drawing it, and brings it back when the cover ends",
    () =>
      Effect.gen(function* () {
        const { game, step } = session([]);
        const handle = yield* game;
        yield* handle.send(OpenParty);
        yield* step(8);
        expect((yield* SubscriptionRef.get(handle.shown)).scene).toBe("Party");
        const frozen = drawn.party;
        expect(frozen).toBeGreaterThan(0);
        yield* handle.send(BeginMatch, { room: "ab" });
        let coveredParty = -1;
        let matchFrames = 0;
        for (let i = 0; i < 30 && matchFrames < 4; i++) {
          yield* step(1);
          const status = yield* SubscriptionRef.get(handle.shown);
          if (status.scene !== "Match") {
            continue;
          }
          if (coveredParty < 0) {
            coveredParty = drawn.party;
          }
          expect(drawn.party).toBe(coveredParty);
          matchFrames += 1;
        }
        expect(matchFrames).toBe(4);
        yield* step(16);
        const back = yield* SubscriptionRef.get(handle.shown);
        expect(back.scene).toBe("Party");
        expect(back.covered).toEqual([]);
        expect(drawn.match).toBeGreaterThan(0);
        expect(drawn.party).toBeGreaterThan(frozen);
        const results = yield* SubscriptionRef.get(handle.results);
        expect(results.at(-1)?.scene).toBe("Match");
      })
  );

  it.effect("refuses an action the shown scene does not publish", () =>
    Effect.gen(function* () {
      const { game, step } = session([]);
      const handle = yield* game;
      yield* step(2);
      const sent = yield* Effect.exit(handle.send(Invite, { code: null }));
      expect(sent._tag).toBe("Failure");
    })
  );
});
