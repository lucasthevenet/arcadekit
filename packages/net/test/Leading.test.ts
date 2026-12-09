/**
 * A lobby whose leader alone sets the settings and begins a match, and that
 * lets no peer in while a match plays: `leader: true` and
 * `joinWhilePlaying: false`. It is this file's only lobby, since a program
 * makes one.
 */
import { describe, expect, it } from "@effect/vitest";
import { App, Singleton, View } from "arcadekit";
import { Effect, Schema } from "effect";

import { Lobby } from "../src/index.ts";
import { asks, begun, come, give, go, issue, refused } from "./lobbies.ts";

const Strict = Lobby.plugin({
  players: { min: 2, max: 3 },
  settings: Schema.Struct({ map: Schema.String }),
  leader: true,
  joinWhilePlaying: false,
});
const Game = App.define({ plugins: [View.plugin, Strict] });

describe("a lobby with a leader", () => {
  it.effect(
    "lets the member in it longest alone set the settings and begin",
    () =>
      Effect.gen(function* () {
        const { app } = yield* begun(Game);
        yield* come(app, "ada", "grace");
        expect(yield* refused(app, "grace", Strict.Set, { map: "isles" })).toBe(
          "not the leader"
        );
        expect(yield* refused(app, "grace", Strict.Begin)).toBe(
          "not the leader"
        );
        // Any member picks and says it is ready.
        yield* issue(app, "grace", Strict.Pick);
        yield* issue(app, "grace", Strict.Ready);
        yield* issue(app, "ada", Strict.Set, { map: "dunes" });
        // The one in it longest after a leader that went leads.
        yield* go(app, "ada");
        yield* come(app, "edsger");
        yield* issue(app, "grace", Strict.Set, { map: "isles" });
        expect(yield* refused(app, "edsger", Strict.Begin)).toBe(
          "not the leader"
        );
        yield* issue(app, "grace", Strict.Begin);
        expect((yield* app.read(Singleton.Read(Strict.Held))).players).toEqual([
          "grace",
          "edsger",
        ]);
      })
  );
});

describe("a lobby closed while a match plays", () => {
  it.effect(
    "refuses a peer while a match plays, and lets in one that watches and a player that comes back",
    () =>
      Effect.gen(function* () {
        const game = yield* begun(Game);
        const { app } = game;
        yield* come(app, "ada", "grace");
        yield* issue(app, "ada", Strict.Set, { map: "dunes" });
        yield* issue(app, "ada", Strict.Begin);
        // While the parts come, it lets peers in: the match hasn't begun.
        expect(yield* asks(Strict.admit, app, "edsger")).toBe("in");
        yield* give(app, Strict.Part, { ada: 1, grace: 2 });
        yield* game.step();
        yield* game.step();
        yield* go(app, "grace", true);
        expect(yield* asks(Strict.admit, app, "edsger")).toBe("begun");
        expect(yield* asks(Strict.admit, app, "edsger", true)).toBe("in");
        // A player of the match comes back.
        expect(yield* asks(Strict.admit, app, "grace")).toBe("in");
      })
  );
});
