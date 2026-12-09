/**
 * A lobby in a game's world, as `Lobby.plugin` makes it: who is in it, the
 * settings and picks, who is ready, how a match begins and ends, what it
 * refuses, who it lets in, and what it shows a UI. A test issues each
 * peer's action as a host applies it, by name and from that peer.
 */
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Action, App, Save, Singleton, State, Test, View } from "arcadekit";
import { Rng } from "arcadekit/Ecs";
import { Effect, Exit, Scope, Stream } from "effect";

import { Lobby, Session } from "../src/index.ts";
import { failure } from "./hosts.ts";
import {
  asks,
  begun,
  come,
  give,
  go,
  issue,
  refused,
  sent,
} from "./lobbies.ts";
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

  it.effect(
    "says what a match began with to a peer sure of the tick the game entered it on, and nothing before it or once it ends",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        const sure = (confirmed: number) =>
          Party.match({ app: game.app, confirmed });
        yield* gathered(game);
        yield* issue(game.app, "ada", Party.Ready);
        yield* issue(game.app, "grace", Party.Ready);
        yield* game.step();
        yield* give(game.app, Party.Part, { ada: 1, grace: 2 });
        expect(yield* sure(1_000)).toBeUndefined();
        // The seed is mixed on this tick, and the game plays on the next.
        yield* game.step();
        const began = game.app.time.tick;
        expect(yield* phase(game)).toBe("gathering");
        expect((yield* held(game)).began).toBe(began);
        expect(yield* sure(began)).toBeUndefined();
        yield* game.step();
        expect(yield* phase(game)).toBe("playing");
        expect(yield* sure(began)).toBeUndefined();
        expect(yield* sure(began + 1)).toEqual({
          players: ["ada", "grace"],
          seed: (yield* held(game)).seed,
          settings: { map: "dunes" },
          picks: { ada: { hero: "knight" }, grace: { hero: "mage" } },
          began,
        });
        yield* game.app.dispatch(End);
        yield* game.step();
        expect(yield* phase(game)).toBe("gathering");
        expect((yield* held(game)).began).toBe(0);
        expect(yield* sure(1_000)).toBeUndefined();
      })
  );

  it.effect(
    "begins a match again from another seed when the game goes back to gathering on the tick it would enter it, and says the one it entered",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        const sure = (confirmed: number) =>
          Party.match({ app: game.app, confirmed });
        yield* gathered(game);
        yield* issue(game.app, "ada", Party.Ready);
        yield* issue(game.app, "grace", Party.Ready);
        yield* game.step();
        yield* give(game.app, Party.Part, { ada: 1, grace: 2 });
        yield* game.step();
        const first = yield* held(game);
        // The game goes back to gathering as it would enter the match.
        yield* game.app.dispatch(End);
        yield* game.step();
        const again = yield* held(game);
        expect(yield* phase(game)).toBe("gathering");
        expect(again.began).toBe(first.began + 1);
        expect(again.seed).not.toBe(first.seed);
        expect(yield* sure(first.began + 1)).toBeUndefined();
        yield* game.step();
        expect(yield* phase(game)).toBe("playing");
        expect(yield* sure(again.began + 1)).toMatchObject({
          began: again.began,
          seed: again.seed,
        });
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
    "plays a match without a player that went as the parts came, which plays the next",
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
        yield* give(game.app, Party.Part, { ada: 1, edsger: 3 });
        // Edsger's program crashes, and it comes back under its name: a
        // member, with no part in the match and no pick.
        yield* go(game.app, "edsger", true);
        yield* come(game.app, "edsger");
        expect(
          yield* refused(game.app, "edsger", Party.Part, { part: 4 })
        ).toBe("not asked");
        yield* game.step();
        expect(yield* pull).toMatchObject([
          {
            phase: "starting",
            players: ["ada", "grace"],
            waitingFor: ["grace"],
          },
        ]);
        yield* Scope.close(scope, Exit.void);
        expect((yield* held(game)).parts).toEqual({ ada: 1 });
        yield* give(game.app, Party.Part, { grace: 2 });
        yield* game.step();
        yield* game.step();
        expect(yield* phase(game)).toBe("playing");
        expect(yield* held(game)).toMatchObject({
          members: ["ada", "grace", "edsger"],
          players: ["ada", "grace"],
        });
        expect((yield* held(game)).picks).toEqual({
          ada: { hero: "knight" },
          grace: { hero: "mage" },
        });
        // The next it plays.
        yield* game.app.dispatch(End);
        yield* game.step();
        yield* issue(game.app, "edsger", Party.Pick, { hero: "mage" });
        yield* issue(game.app, "edsger", Party.Begin);
        expect((yield* held(game)).players).toEqual(["ada", "grace", "edsger"]);
      })
  );

  it.effect(
    "gathers again once fewer than may play are left as the parts come, with those that were ready still ready",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        yield* gathered(game);
        yield* issue(game.app, "ada", Party.Ready);
        yield* issue(game.app, "grace", Party.Ready);
        yield* game.step();
        yield* give(game.app, Party.Part, { ada: 5 });
        yield* go(game.app, "grace", true);
        yield* game.step();
        yield* game.step();
        expect(yield* phase(game)).toBe("gathering");
        expect(yield* held(game)).toMatchObject({
          members: ["ada"],
          players: [],
          ready: ["ada"],
        });
        expect((yield* held(game)).parts).toEqual({});
        // Grace comes back and picks: a Begin asks each player anew.
        yield* come(game.app, "grace");
        yield* issue(game.app, "grace", Party.Pick, { hero: "mage" });
        yield* game.step();
        expect((yield* held(game)).players).toEqual([]);
        yield* issue(game.app, "grace", Party.Begin);
        const since = (yield* held(game)).since;
        expect(yield* held(game)).toMatchObject({ players: ["ada", "grace"] });
        expect((yield* held(game)).parts).toEqual({});
        yield* give(game.app, Party.Part, { ada: 6, grace: 7 });
        yield* game.step();
        yield* game.step();
        expect(yield* phase(game)).toBe("playing");
        expect(yield* held(game)).toMatchObject({
          since,
          parts: { ada: 6, grace: 7 },
        });
      })
  );

  it.effect(
    "keeps who plays a match, and their picks, as one goes and comes back while it plays, and tells the game",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        yield* gathered(game);
        yield* played(game);
        const picks = { ada: { hero: "knight" }, grace: { hero: "mage" } };
        yield* go(game.app, "grace");
        yield* game.step();
        expect(yield* held(game)).toMatchObject({
          members: ["ada"],
          players: ["ada", "grace"],
        });
        expect((yield* held(game)).picks).toEqual(picks);
        expect((yield* match(game)).went).toEqual(["grace"]);
        yield* come(game.app, "grace");
        yield* go(game.app, "grace", true);
        yield* game.step();
        expect((yield* held(game)).players).toEqual(["ada", "grace"]);
        expect((yield* held(game)).picks).toEqual(picks);
        // The match is over: the pick of one that went goes.
        yield* game.app.dispatch(End);
        yield* game.step();
        expect(yield* held(game)).toMatchObject({
          members: ["ada"],
          players: [],
          began: 0,
        });
        expect((yield* held(game)).picks).toEqual({ ada: { hero: "knight" } });
        // And a member that goes while it gathers takes its pick with it.
        yield* come(game.app, "grace");
        yield* issue(game.app, "grace", Party.Pick, { hero: "mage" });
        yield* go(game.app, "grace");
        expect((yield* held(game)).picks).toEqual({ ada: { hero: "knight" } });
      })
  );

  it.effect(
    "takes out every member, vanished, as a game begun from a save goes on while it gathers or the parts come, and keeps the settings",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        yield* gathered(game);
        yield* issue(game.app, "ada", Party.Ready);
        yield* issue(game.app, "grace", Party.Ready);
        yield* game.step();
        yield* give(game.app, Party.Part, { ada: 1 });
        // The host goes on from a save of this game: it issues
        // Session.Resumed, then its own Session.Joined.
        yield* issue(game.app, "ada", Session.Resumed);
        yield* come(game.app, "ada");
        yield* game.step();
        expect(yield* phase(game)).toBe("gathering");
        expect(yield* held(game)).toMatchObject({
          members: ["ada"],
          players: [],
          ready: [],
          settings: { map: "dunes" },
        });
        expect((yield* held(game)).parts).toEqual({});
        expect((yield* held(game)).picks).toEqual({});
        expect((yield* match(game)).went).toEqual([
          "ada, vanished",
          "grace, vanished",
        ]);
        expect((yield* match(game)).came).toEqual(["ada", "grace", "ada"]);
      })
  );

  it.effect(
    "keeps who plays a match, and their picks, until it ends, as a game begun from a save goes on while it plays",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        yield* gathered(game);
        yield* played(game);
        const picks = { ada: { hero: "knight" }, grace: { hero: "mage" } };
        yield* issue(game.app, "ada", Session.Resumed);
        yield* come(game.app, "ada");
        yield* game.step();
        expect(yield* phase(game)).toBe("playing");
        expect(yield* held(game)).toMatchObject({
          members: ["ada"],
          players: ["ada", "grace"],
          ready: [],
        });
        expect((yield* held(game)).picks).toEqual(picks);
        // The match is over: the pick of one that isn't back goes.
        yield* game.app.dispatch(End);
        yield* game.step();
        expect(yield* held(game)).toMatchObject({
          members: ["ada"],
          players: [],
          began: 0,
          settings: { map: "dunes" },
        });
        expect((yield* held(game)).picks).toEqual({ ada: { hero: "knight" } });
      })
  );

  it.effect(
    "has a pick for each player of a match, who don't change while it plays, whatever comes and goes",
    () =>
      Effect.gen(function* () {
        let matches = 0;
        const broken: string[] = [];
        for (let seed = 1; seed <= 40; seed++) {
          const dice = new Rng(seed);
          const game = yield* gathering();
          const { app } = game;
          let playing: readonly string[] | undefined;
          for (let step = 0; step < 300; step++) {
            const now = yield* held(game);
            const name = ["ada", "grace", "edsger", "barbara"][dice.int(0, 3)]!;
            const roll = dice.int(0, 99);
            if (roll < 12) {
              if ((yield* asks(Party.admit, app, name)) === "in") {
                yield* come(app, name);
              }
            } else if (roll < 22) {
              if (now.members.includes(name)) {
                yield* go(app, name, roll < 17);
              }
            } else if (roll < 30) {
              yield* sent(app, name, Party.Set, {
                map: dice.int(0, 1) === 0 ? "dunes" : "isles",
              });
            } else if (roll < 45) {
              yield* sent(app, name, Party.Pick, { hero: "knight" });
            } else if (roll < 65) {
              yield* sent(app, name, Party.Ready);
            } else if (roll < 70) {
              yield* sent(app, name, Party.Begin);
            } else if (roll < 73) {
              yield* app.dispatch(End);
            }
            // Each player in the lobby gives its part, some of them late.
            for (const player of now.players) {
              if (
                now.members.includes(player) &&
                !Object.hasOwn(now.parts, player) &&
                dice.int(0, 2) === 0
              ) {
                yield* sent(app, player, Party.Part, { part: dice.int(0, 99) });
              }
            }
            yield* game.step();
            const after = yield* held(game);
            if ((yield* phase(game)) !== "playing") {
              playing = undefined;
              continue;
            }
            if (playing === undefined) {
              matches++;
              playing = after.players;
            }
            if (after.players.join() !== playing.join()) {
              broken.push(
                `${seed}: ${playing.join()} became ${after.players.join()}`
              );
            }
            for (const player of after.players) {
              if (!Object.hasOwn(after.picks, player)) {
                broken.push(`${seed}: no pick of ${player}`);
              }
            }
            if (after.players.length < Party.players.min) {
              broken.push(`${seed}: ${after.players.length} play`);
            }
          }
        }
        expect(broken).toEqual([]);
        expect(matches).toBeGreaterThan(40);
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

  it.effect(
    "counts each peer it let in until it comes in, or until the host's tick after next, when its place is free",
    () =>
      Effect.gen(function* () {
        const game = yield* gathering();
        yield* come(game.app, "ada");
        // The host hands the two it lets in over on its next tick, or the
        // one after.
        expect(yield* asks(Party.admit, game.app, "edsger")).toBe("in");
        expect(yield* asks(Party.admit, game.app, "barbara")).toBe("in");
        expect(yield* asks(Party.admit, game.app, "grace")).toBe("too many");
        yield* game.step();
        // Edsger came in, and counts once. Barbara hasn't yet.
        yield* come(game.app, "edsger");
        expect(yield* asks(Party.admit, game.app, "grace")).toBe("too many");
        yield* game.step();
        // Barbara never took her place, and it is free.
        expect(yield* asks(Party.admit, game.app, "grace")).toBe("in");
        expect(yield* asks(Party.admit, game.app, "barbara")).toBe("too many");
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
