/**
 * Two games of one program, each with a lobby of other settings and a name
 * of its own: a save of each, and a peer that joins each, load it with its
 * own lobby.
 */
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Action, App, Save, Seed, Singleton, Test, View } from "arcadekit";
import { Effect, Exit, Schema } from "effect";

import { Hub, Lobby, Session } from "../src/index.ts";
import { failure, until } from "./hosts.ts";
import { begun, come, issue } from "./lobbies.ts";

const Race = Lobby.plugin({
  name: "race/Lobby",
  players: { min: 1, max: 4 },
  settings: Schema.Struct({ laps: Schema.Number }),
});
const Arena = Lobby.plugin({
  name: "arena/Lobby",
  players: { min: 1, max: 2 },
  settings: Schema.Struct({ map: Schema.String }),
  pick: Schema.Struct({ hero: Schema.String }),
});
const Racing = App.define({ plugins: [View.plugin, Race] });
const Fighting = App.define({ plugins: [View.plugin, Arena] });

describe("lobbies of two games in one program", () => {
  it.effect("each name what they add to their game from their own", () =>
    Effect.sync(() => {
      expect([
        Race.name,
        Race.Held.name,
        Race.Set.name,
        Race.View.name,
      ]).toEqual(["race/Lobby", "race/Lobby", "race/Lobby.Set", "race/Lobby"]);
      expect(Race.systems.slice(0, 3).map((system) => system.name)).toEqual([
        "race/Lobby.Back",
        "race/Lobby.Gather",
        "race/Lobby.Give",
      ]);
      expectTypeOf(Race.Set).toEqualTypeOf<
        Action.Action<
          "race/Lobby.Set",
          { readonly laps: number },
          Lobby.Refused
        >
      >();
      expectTypeOf(Arena.Part.name).toEqualTypeOf<"arena/Lobby.Part">();
    })
  );

  it.effect("load each from a save with its own lobby", () =>
    Effect.gen(function* () {
      const race = yield* begun(Racing);
      yield* come(race.app, "ada");
      yield* issue(race.app, "ada", Race.Set, { laps: 3 });
      const arena = yield* begun(Fighting);
      yield* come(arena.app, "ada");
      yield* issue(arena.app, "ada", Arena.Set, { map: "dunes" });
      yield* issue(arena.app, "ada", Arena.Pick, { hero: "knight" });
      yield* race.step();
      yield* arena.step();
      const raced = yield* Test.make(Racing, {
        save: yield* Save.make(race.app),
      });
      const fought = yield* Test.make(Fighting, {
        save: yield* Save.make(arena.app),
      });
      expect(yield* raced.app.read(Singleton.Read(Race.Held))).toMatchObject({
        members: ["ada"],
        settings: { laps: 3 },
      });
      expect(yield* fought.app.read(Singleton.Read(Arena.Held))).toMatchObject({
        members: ["ada"],
        settings: { map: "dunes" },
        picks: { ada: { hero: "knight" } },
      });
    })
  );

  it.effect("let a peer join each with its own lobby", () =>
    Effect.gen(function* () {
      const hub = Hub.make({ delay: 1 });
      const racer = yield* Session.host(Racing, yield* hub.join("ada"), {
        channel: "race",
        hz: 60,
        entry: Race.entry,
        admit: Race.admit,
      }).pipe(Seed.withSeed(1));
      const fighter = yield* Session.host(Fighting, yield* hub.join("bo"), {
        channel: "arena",
        hz: 60,
        entry: Arena.entry,
        admit: Arena.admit,
      }).pipe(Seed.withSeed(2));
      yield* Effect.orDie(racer.app.enqueue(Race.Set, { laps: 3 }));
      yield* Effect.orDie(fighter.app.enqueue(Arena.Set, { map: "dunes" }));
      const [raced, fought] = yield* until(
        hub,
        [racer, fighter],
        [
          Session.join(Racing, yield* hub.join("grace"), {
            channel: "race",
            host: "ada",
            hz: 60,
            entry: Race.entry,
            ahead: 0,
          }),
          Session.join(Fighting, yield* hub.join("edsger"), {
            channel: "arena",
            host: "bo",
            hz: 60,
            entry: Arena.entry,
            ahead: 0,
          }),
        ]
      );
      if (!Exit.isSuccess(raced!.exit) || !Exit.isSuccess(fought!.exit)) {
        return yield* Effect.die(failure(raced!.exit) ?? failure(fought!.exit));
      }
      expect(
        yield* raced!.exit.value.app.read(Singleton.Read(Race.Held))
      ).toMatchObject({ settings: { laps: 3 } });
      expect(
        yield* fought!.exit.value.app.read(Singleton.Read(Arena.Held))
      ).toMatchObject({ settings: { map: "dunes" } });
    })
  );
});
