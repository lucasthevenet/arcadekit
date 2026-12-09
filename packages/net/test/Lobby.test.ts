/**
 * A lobby in a game's world, as `Lobby.plugin` makes it: who is in it, the
 * settings and picks, who is ready, how a match begins and ends, what it
 * refuses, who it lets in, and what it shows a UI. A test issues each
 * peer's action as a host applies it, by name and from that peer.
 */
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Action, App, Save, Singleton, State, Test, View } from "arcadekit";
import { Effect, Exit, Scope, Stream } from "effect";

import { Lobby, Session } from "../src/index.ts";
import { failure } from "./hosts.ts";
import { asks, begun, come, give, go, issue, refused } from "./lobbies.ts";
import { End, Hero, Match, Party, Rules, Settings } from "./party.ts";

/** The party's game: its lobby, its rules, and a UI's views. */
const Gathering = App.define({ plugins: [View.plugin, Party, Rules] });

/** The game of the party, begun. */
const gathering = () => begun(Gathering);

type Game = Effect.Success<ReturnType<typeof gathering>>;

const held = (game: Game) =>
  Effect.map(game.app.read(Singleton.Read(Party.Held)), (read) => ({
    ...read,
  }));

const phase = (game: Game) =>
  Effect.map(game.app.read(State.Reader(Lobby.Phase)), (read) => read.value);

const match = (game: Game) =>
  Effect.map(game.app.read(Singleton.Read(Match)), (read) => ({ ...read }));

/** A lobby of ada and grace, with the settings set and a pick each. */
const gathered = Effect.fnUntraced(function* (game: Game) {
  yield* come(game.app, "ada", "grace");
  yield* issue(game.app, "ada", Party.Set, { map: "dunes" });
  yield* issue(game.app, "ada", Party.Pick, { hero: "knight" });
  yield* issue(game.app, "grace", Party.Pick, { hero: "mage" });
});

/** Ada and grace ready, their parts given, and the match entered. */
const played = Effect.fnUntraced(function* (
  game: Game,
  parts: Readonly<Record<string, number>> = { ada: 1, grace: 2 }
) {
  yield* issue(game.app, "ada", Party.Ready);
  yield* issue(game.app, "grace", Party.Ready);
  yield* game.step();
  yield* give(game.app, Party.Part, parts);
  yield* game.step();
  yield* game.step();
});

describe("a lobby, in a game's world", () => {
  it.effect(
    "holds who came in, in the order they came, and the settings and picks they set",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        yield* gathered(game);
        yield* come(game.app, "edsger", "ada");
        yield* issue(game.app, "ada", Party.Ready);
        yield* issue(game.app, "ada", Party.Ready);
        expect(yield* held(game)).toMatchObject({
          members: ["ada", "grace", "edsger"],
          settings: { map: "dunes" },
          picks: { ada: { hero: "knight" }, grace: { hero: "mage" } },
          ready: ["ada"],
          players: [],
        });
        yield* go(game.app, "ada", true);
        yield* go(game.app, "grace");
        expect(yield* held(game)).toMatchObject({
          members: ["edsger"],
          ready: [],
        });
        expect((yield* held(game)).picks).toEqual({});
        // The game heard each come and go, as the lobby told it.
        yield* game.step();
        const { came, went } = yield* match(game);
        expect([came, went]).toEqual([
          ["ada", "grace", "edsger", "ada"],
          ["ada, vanished", "grace"],
        ]);
      })
  );

  it.effect(
    "begins a match once every member is ready for the settings set last, and plays it once each has given its part",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        yield* gathered(game);
        yield* issue(game.app, "ada", Party.Ready);
        yield* issue(game.app, "grace", Party.Ready);
        // A change of the settings takes back every word of ready.
        yield* issue(game.app, "grace", Party.Set, { map: "isles" });
        expect((yield* held(game)).ready).toEqual([]);
        yield* issue(game.app, "ada", Party.Ready);
        // A pick takes back none.
        yield* issue(game.app, "ada", Party.Pick, { hero: "mage" });
        yield* game.step();
        expect((yield* held(game)).players).toEqual([]);
        yield* issue(game.app, "grace", Party.Ready);
        yield* game.step();
        expect(yield* held(game)).toMatchObject({
          players: ["ada", "grace"],
          parts: {},
          since: game.app.time.tick,
        });
        expect(yield* phase(game)).toBe("gathering");
        // Each player gives its part, once.
        yield* give(game.app, Party.Part, { ada: 7 });
        expect(yield* refused(game.app, "ada", Party.Part, { part: 8 })).toBe(
          "not asked"
        );
        yield* game.step();
        expect(yield* phase(game)).toBe("gathering");
        yield* give(game.app, Party.Part, { grace: 9 });
        yield* game.step();
        expect(yield* phase(game)).toBe("gathering");
        // It enters the match on the tick after the last part came.
        yield* game.step();
        const entered = game.app.time.tick;
        expect(yield* phase(game)).toBe("playing");
        expect(yield* match(game)).toMatchObject({
          points: { ada: 0, grace: 0 },
          map: "isles",
          began: entered,
        });
        expect((yield* held(game)).parts).toEqual({ ada: 7, grace: 9 });
      })
  );

  it.effect(
    "holds a match back when a peer comes in on the tick the last member is ready",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        yield* gathered(game);
        yield* issue(game.app, "ada", Party.Ready);
        yield* issue(game.app, "grace", Party.Ready);
        yield* come(game.app, "edsger");
        yield* game.step();
        expect(yield* held(game)).toMatchObject({
          members: ["ada", "grace", "edsger"],
          players: [],
        });
        // Once it has picked and is ready, the match begins with it.
        yield* issue(game.app, "edsger", Party.Pick, { hero: "mage" });
        yield* issue(game.app, "edsger", Party.Ready);
        yield* game.step();
        expect((yield* held(game)).players).toEqual(["ada", "grace", "edsger"]);
      })
  );

  it.effect(
    "goes back to gathering as the game ends a match, with nobody ready and the settings and picks kept",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        yield* gathered(game);
        yield* played(game);
        yield* game.app.dispatch(End);
        yield* game.step();
        expect(yield* phase(game)).toBe("gathering");
        expect(yield* held(game)).toMatchObject({
          members: ["ada", "grace"],
          settings: { map: "dunes" },
          picks: { ada: { hero: "knight" }, grace: { hero: "mage" } },
          ready: [],
          players: [],
        });
        // And the next match is one more change of state.
        yield* played(game);
        expect(yield* phase(game)).toBe("playing");
      })
  );

  it.effect("begins with whoever is in it, ready or not", () =>
    Effect.gen(function* () {
      const game = yield* gathering();
      yield* gathered(game);
      yield* issue(game.app, "grace", Party.Begin);
      expect((yield* held(game)).players).toEqual(["ada", "grace"]);
      // Edsger came as it began: a member, who plays the next.
      yield* come(game.app, "edsger");
      yield* give(game.app, Party.Part, { ada: 1, grace: 2 });
      expect(yield* refused(game.app, "edsger", Party.Part, { part: 3 })).toBe(
        "not asked"
      );
      yield* game.step();
      yield* game.step();
      expect(yield* phase(game)).toBe("playing");
      expect(yield* held(game)).toMatchObject({
        members: ["ada", "grace", "edsger"],
        players: ["ada", "grace"],
      });
    })
  );

  it.effect(
    "waits for no part of a player that went, and plays with the others",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        const scope = yield* Scope.make();
        const pull = yield* Stream.toPull(game.ui.changes(Party.View)).pipe(
          Scope.provide(scope)
        );
        yield* pull;
        yield* gathered(game);
        yield* come(game.app, "edsger");
        yield* issue(game.app, "edsger", Party.Pick, { hero: "mage" });
        yield* issue(game.app, "edsger", Party.Begin);
        yield* give(game.app, Party.Part, { ada: 1 });
        yield* go(game.app, "edsger", true);
        yield* game.step();
        // A UI is shown it waits for grace alone.
        expect(yield* pull).toMatchObject([
          {
            phase: "starting",
            players: ["ada", "grace", "edsger"],
            waitingFor: ["grace"],
          },
        ]);
        yield* Scope.close(scope, Exit.void);
        yield* give(game.app, Party.Part, { grace: 2 });
        yield* game.step();
        yield* game.step();
        expect(yield* phase(game)).toBe("playing");
        expect((yield* held(game)).players).toEqual(["ada", "grace"]);
        // A match whose players all went begins none.
        yield* game.app.dispatch(End);
        yield* game.step();
        yield* issue(game.app, "ada", Party.Begin);
        yield* give(game.app, Party.Part, { ada: 5 });
        yield* go(game.app, "ada");
        yield* go(game.app, "grace");
        yield* game.step();
        yield* game.step();
        expect(yield* phase(game)).toBe("gathering");
        expect((yield* held(game)).players).toEqual([]);
        // The next asks each player anew.
        yield* gathered(game);
        yield* issue(game.app, "grace", Party.Begin);
        expect(yield* held(game)).toMatchObject({ players: ["ada", "grace"] });
        expect((yield* held(game)).parts).toEqual({});
      })
  );

  it.effect(
    "keeps who plays a match as it plays, and tells the game of one that goes",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        yield* gathered(game);
        yield* played(game);
        yield* go(game.app, "grace");
        yield* game.step();
        expect(yield* held(game)).toMatchObject({
          members: ["ada"],
          players: ["ada", "grace"],
        });
        expect((yield* match(game)).went).toEqual(["grace"]);
        yield* game.app.dispatch(End);
        yield* game.step();
        expect(yield* held(game)).toMatchObject({
          members: ["ada"],
          players: [],
        });
        expect((yield* held(game)).picks).toEqual({ ada: { hero: "knight" } });
      })
  );

  it.effect("refuses each action it can't take, and says why", () =>
    Effect.gen(function* () {
      const game = yield* gathering();
      const { app } = game;
      yield* come(app, "ada");
      expect(yield* refused(app, "ada", Party.Begin)).toBe("too few");
      yield* come(app, "grace");
      expect(yield* refused(app, "ada", Party.Begin)).toBe("no settings");
      yield* issue(app, "ada", Party.Set, { map: "dunes" });
      yield* issue(app, "ada", Party.Pick, { hero: "knight" });
      expect(yield* refused(app, "ada", Party.Begin)).toBe("no pick");
      yield* issue(app, "grace", Party.Pick, { hero: "mage" });
      yield* come(app, "edsger", "barbara");
      yield* issue(app, "edsger", Party.Pick, { hero: "mage" });
      yield* issue(app, "barbara", Party.Pick, { hero: "mage" });
      expect(yield* refused(app, "ada", Party.Begin)).toBe("too many");
      yield* go(app, "barbara");
      // From a peer that isn't a member: a server, or one that watches.
      for (const action of [Party.Ready, Party.Begin]) {
        expect(yield* refused(app, "server", action)).toBe("not in the lobby");
      }
      expect(yield* refused(app, "server", Party.Set, { map: "isles" })).toBe(
        "not in the lobby"
      );
      expect(
        yield* refused(app, "server", Party.Pick, { hero: "knight" })
      ).toBe("not in the lobby");
      expect(yield* refused(app, "server", Party.Part, { part: 1 })).toBe(
        "not asked"
      );
      // Once a match has begun, nothing of the lobby changes.
      yield* issue(app, "edsger", Party.Begin);
      for (const name of ["ada", "grace", "edsger"]) {
        expect(yield* refused(app, name, Party.Set, { map: "isles" })).toBe(
          "begun"
        );
        expect(yield* refused(app, name, Party.Pick, { hero: "knight" })).toBe(
          "begun"
        );
        expect(yield* refused(app, name, Party.Ready)).toBe("begun");
        expect(yield* refused(app, name, Party.Begin)).toBe("begun");
      }
      yield* give(app, Party.Part, { ada: 1, grace: 2, edsger: 3 });
      yield* game.step();
      yield* game.step();
      expect(yield* phase(game)).toBe("playing");
      expect(yield* refused(app, "ada", Party.Set, { map: "isles" })).toBe(
        "begun"
      );
      expect(yield* refused(app, "ada", Party.Pick, { hero: "knight" })).toBe(
        "begun"
      );
      expect(yield* refused(app, "ada", Party.Ready)).toBe("begun");
      expect(yield* refused(app, "ada", Party.Part, { part: 1 })).toBe(
        "not asked"
      );
      expect((yield* held(game)).settings).toEqual({ map: "dunes" });
    })
  );

  it.effect("takes a part of 32 bits, and no other", () =>
    Effect.gen(function* () {
      const game = yield* gathering();
      yield* gathered(game);
      yield* issue(game.app, "ada", Party.Begin);
      for (const part of [-1, 4_294_967_296, 1.5]) {
        expect(
          failure(
            yield* Effect.exit(
              game.app.dispatchByName(Party.Part.name, { part }, "ada")
            )
          )
        ).toBeInstanceOf(Action.InvalidPayload);
      }
      yield* give(game.app, Party.Part, { ada: 4_294_967_295, grace: 0 });
      expect((yield* held(game)).parts).toEqual({
        ada: 4_294_967_295,
        grace: 0,
      });
    })
  );

  it.effect(
    "draws a match from the parts its players gave, and from the world",
    () =>
      Effect.gen(function* () {
        const drawn = Effect.fnUntraced(function* (
          parts: Readonly<Record<string, number>>
        ) {
          const game = yield* gathering();
          yield* gathered(game);
          yield* played(game, parts);
          const first = (yield* match(game)).drawn;
          yield* game.app.dispatch(End);
          yield* game.step();
          yield* played(game, parts);
          return [first, (yield* match(game)).drawn];
        });
        const [first, second] = yield* drawn({ ada: 1, grace: 2 });
        // The same parts draw the same, and another part another draw.
        expect(yield* drawn({ ada: 1, grace: 2 })).toEqual([first, second]);
        expect((yield* drawn({ ada: 1, grace: 3 }))[0]).not.toBe(first);
        expect((yield* drawn({ ada: 2, grace: 1 }))[0]).not.toBe(first);
        // Two matches with the same parts draw differently.
        expect(second).not.toBe(first);
      })
  );

  it.effect(
    "is in a save taken while it gathers, and a game loaded from it plays on",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        yield* gathered(game);
        yield* issue(game.app, "ada", Party.Ready);
        yield* game.step();
        const save = yield* Save.make(game.app);
        const loaded = yield* Test.make(Gathering, { save });
        expect(yield* held(loaded)).toEqual(yield* held(game));
        expect(yield* phase(loaded)).toBe("gathering");
        yield* issue(loaded.app, "grace", Party.Ready);
        yield* loaded.step();
        expect((yield* held(loaded)).players).toEqual(["ada", "grace"]);
      })
  );

  it.effect("shows a UI each change of the lobby", () =>
    Effect.gen(function* () {
      const game = yield* gathering();
      const scope = yield* Scope.make();
      const pull = yield* Stream.toPull(game.ui.changes(Party.View)).pipe(
        Scope.provide(scope)
      );
      expect(yield* pull).toEqual([Party.View.initial]);
      yield* gathered(game);
      yield* game.step();
      expect(yield* pull).toEqual([
        {
          phase: "gathering",
          members: ["ada", "grace"],
          leader: "ada",
          settings: { map: "dunes" },
          picks: { ada: { hero: "knight" }, grace: { hero: "mage" } },
          ready: [],
          waitingFor: ["ada", "grace"],
          players: [],
        },
      ]);
      yield* issue(game.app, "grace", Party.Ready);
      yield* game.step();
      expect(yield* pull).toMatchObject([
        { phase: "gathering", ready: ["grace"], waitingFor: ["ada"] },
      ]);
      yield* issue(game.app, "ada", Party.Ready);
      yield* game.step();
      expect(yield* pull).toMatchObject([
        {
          phase: "starting",
          players: ["ada", "grace"],
          waitingFor: ["ada", "grace"],
        },
      ]);
      yield* give(game.app, Party.Part, { grace: 1 });
      yield* game.step();
      expect(yield* pull).toMatchObject([
        { phase: "starting", waitingFor: ["ada"] },
      ]);
      yield* give(game.app, Party.Part, { ada: 2 });
      yield* game.step();
      yield* game.step();
      expect(yield* pull).toMatchObject([
        { phase: "playing", players: ["ada", "grace"], waitingFor: [] },
      ]);
      yield* Scope.close(scope, Exit.void);
    })
  );
});

describe("who a lobby lets in", () => {
  it.effect(
    "refuses a peer once the lobby holds the most that play, and lets in one that watches",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        yield* come(game.app, "ada", "grace");
        expect(yield* asks(Party.admit, game.app, "edsger")).toBe("in");
        yield* come(game.app, "edsger");
        expect(yield* asks(Party.admit, game.app, "barbara")).toBe("too many");
        expect(yield* asks(Party.admit, game.app, "barbara", true)).toBe("in");
        // A member that comes back under its name is let in.
        expect(yield* asks(Party.admit, game.app, "grace")).toBe("in");
      })
  );

  it.effect("lets a peer in while a match plays, by default", () =>
    Effect.gen(function* () {
      const game = yield* gathering();
      yield* gathered(game);
      yield* played(game);
      expect(yield* asks(Party.admit, game.app, "edsger")).toBe("in");
    })
  );
});

describe("a lobby's types", () => {
  it("are those of the schemas of its settings and its pick", () => {
    type Chosen = typeof Settings.Type;
    type Picked = typeof Hero.Type;
    expectTypeOf(Party.Set).toEqualTypeOf<
      Action.Action<"arcadekit/Lobby.Set", Chosen, Lobby.Refused>
    >();
    expectTypeOf(Party.Pick).toEqualTypeOf<
      Action.Action<"arcadekit/Lobby.Pick", Picked, Lobby.Refused>
    >();
    expectTypeOf(Party.Ready).toEqualTypeOf<
      Action.Action<"arcadekit/Lobby.Ready", void, Lobby.Refused>
    >();
    expectTypeOf(Party.Begin).toEqualTypeOf<
      Action.Action<"arcadekit/Lobby.Begin", void, Lobby.Refused>
    >();
    expectTypeOf(Party.Part).toEqualTypeOf<
      Action.Action<
        "arcadekit/Lobby.Part",
        { readonly part: number },
        Lobby.Refused
      >
    >();
    expectTypeOf(Party.View).toEqualTypeOf<
      View.View<Lobby.Room<Chosen, Picked>>
    >();
    expectTypeOf<Singleton.Read<typeof Party.Held.component.schema>>()
      .toHaveProperty("settings")
      .toEqualTypeOf<Chosen | undefined>();
    expectTypeOf<Singleton.Read<typeof Party.Held.component.schema>>()
      .toHaveProperty("picks")
      .toEqualTypeOf<Readonly<Record<string, Picked>>>();
    expectTypeOf(Party.entry).toEqualTypeOf<
      Session.Entry<undefined, Lobby.Refused>
    >();
    expectTypeOf(Party.admit<never, never>).returns.toEqualTypeOf<
      Effect.Effect<void, Lobby.Refused>
    >();
    // Without settings and a pick, each is undefined.
    expectTypeOf<Lobby.Lobby["Set"]>().toEqualTypeOf<
      Action.Action<"arcadekit/Lobby.Set", undefined, Lobby.Refused>
    >();
    expectTypeOf<Lobby.Lobby["View"]>().toEqualTypeOf<
      View.View<Lobby.Room<undefined, undefined>>
    >();
  });

  it("throws for players that aren't a whole number from 1, or a min and a max of them", () => {
    for (const players of [
      0,
      1.5,
      { min: 3, max: 2 },
      { min: 0, max: 2 },
      { min: 1.5, max: 3 },
      { min: 1, max: 2.5 },
    ]) {
      expect(() => Lobby.plugin({ players })).toThrow(
        "A lobby's players are a whole number from 1"
      );
    }
  });
});
