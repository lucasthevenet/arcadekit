/**
 * A lobby of no settings and no pick, whose leader alone sets the settings
 * and begins a match, and that lets no peer in while a match begins or
 * plays: `leader: true` and `joinWhilePlaying: false`.
 */
import { describe, expect, it } from "@effect/vitest";
import { App, Save, Seed, Singleton, State, View } from "arcadekit";
import { Effect, Exit, Scope, Stream } from "effect";

import { Lobby, Session } from "../src/index.ts";
import { asks, begun, come, give, go, issue, refused } from "./lobbies.ts";

const Strict = Lobby.plugin({
  players: { min: 1, max: 3 },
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
        expect(yield* refused(app, "grace", Strict.Set)).toBe("not the leader");
        expect(yield* refused(app, "grace", Strict.Begin)).toBe(
          "not the leader"
        );
        // Any member picks and says it is ready.
        yield* issue(app, "grace", Strict.Pick);
        yield* issue(app, "grace", Strict.Ready);
        yield* issue(app, "ada", Strict.Set);
        // The one in it longest after a leader that went leads.
        yield* go(app, "ada");
        yield* come(app, "edsger");
        yield* issue(app, "grace", Strict.Set);
        expect(yield* refused(app, "edsger", Strict.Begin)).toBe(
          "not the leader"
        );
        // A lobby of no settings and no pick begins with none.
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
    "refuses a peer while a match begins and plays, and lets in one that watches and a player that comes back",
    () =>
      Effect.gen(function* () {
        const game = yield* begun(Game);
        const { app } = game;
        yield* come(app, "ada", "grace");
        yield* issue(app, "ada", Strict.Begin);
        // From the tick the players are asked for their parts.
        expect(yield* asks(Strict.admit, app, "edsger")).toBe("begun");
        expect(yield* asks(Strict.admit, app, "grace")).toBe("in");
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

describe("a lobby of one", () => {
  it.effect(
    "gives the part of a match its player is ready for on the first tick, and none again",
    () =>
      Effect.gen(function* () {
        const alone = yield* Session.alone(Game, { me: "ada", hz: 60 }).pipe(
          Seed.withSeed(1)
        );
        yield* Effect.orDie(alone.app.enqueue(Strict.Ready));
        for (let tick = 0; tick < 4; tick++) {
          yield* Effect.orDie(alone.tick());
        }
        expect((yield* alone.app.read(State.Reader(Lobby.Phase))).value).toBe(
          "playing"
        );
        expect(
          yield* alone.app.read(Singleton.Read(Strict.Held))
        ).toMatchObject({ players: ["ada"], since: 1 });

        // A program that comes back to the match from a save gives none.
        const save = yield* Save.make(alone.app);
        const back = yield* Session.alone(Game, { me: "ada", hz: 60, save });
        for (let tick = 0; tick < 4; tick++) {
          yield* Effect.orDie(back.tick());
        }
        expect((yield* back.app.read(State.Reader(Lobby.Phase))).value).toBe(
          "playing"
        );
        expect(
          back.app.actionLog.filter(
            (entry) => "name" in entry && entry.name === Strict.Part.name
          )
        ).toEqual([]);
      })
  );

  it.effect("shows a UI it waits for the part of its one player", () =>
    Effect.gen(function* () {
      const game = yield* begun(Game);
      const scope = yield* Scope.make();
      const pull = yield* Stream.toPull(game.ui.changes(Strict.View)).pipe(
        Scope.provide(scope)
      );
      yield* pull;
      yield* come(game.app, "ada");
      yield* issue(game.app, "ada", Strict.Ready);
      yield* game.step();
      expect(yield* pull).toMatchObject([
        { phase: "starting", players: ["ada"], waitingFor: ["ada"] },
      ]);
      yield* Scope.close(scope, Exit.void);
    })
  );
});
