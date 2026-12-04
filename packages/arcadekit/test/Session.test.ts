import { assert, describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Layer } from "effect";

import * as Build from "../src/App/build.ts";
import {
  Action,
  App,
  Me,
  Plugin,
  Replay,
  Save,
  System,
  World,
} from "../src/index.ts";
import { Session } from "../src/Net/index.ts";
import { thrown } from "./checks.ts";
import {
  CoinGame,
  DELTA,
  Drop,
  HZ,
  catchUp,
  game,
  moves,
  network,
  players,
  round,
  withPeers,
} from "./peers.ts";
import type { Peer } from "./peers.ts";

const alone = { me: "ada", others: [], hz: HZ } as const;

/** What the compiler says of a session's names, or that it says nothing. */
type Said<Me extends string, Others extends readonly string[]> = [
  Session.Repeated<Me, Others>,
] extends [never]
  ? "nothing"
  : Session.Repeated<Me, Others>;

const ME_TOO =
  '"ada" is me, and among the others too. Name only the other peers in others.';
const OTHER_TWICE =
  '"grace" is among the others twice. Every peer has a name of its own: name each other peer once.';

describe("a session", () => {
  it.effect("makes the app it steps, from the game and how it starts", () =>
    Effect.gen(function* () {
      const session = yield* Session.make(CoinGame, {
        ...alone,
        seed: 5,
        hashEvery: 1,
      });
      const { app } = session;
      expect(app.time.tick).toBe(0);
      // The same game, made the same way, is the same world.
      const single = yield* game(5, 1);
      expect((yield* app.read(World)).hash()).toBe(
        (yield* single.read(World)).hash()
      );
      // What is enqueued on its app is the session's to apply.
      yield* app.enqueue(Drop, { by: "ada", value: 3 });
      expect(yield* session.tick()).toBe(true);
      expect(app.time.tick).toBe(1);
      // A recording of it says how it began, as an app's does.
      expect((yield* Replay.record(app)).seed).toBe(5);
    })
  );

  it.effect(
    "begins from seed 0 when it is given no seed, as each of its peers does, and a sync test too",
    () =>
      Effect.gen(function* () {
        const ada = yield* Session.make(CoinGame, {
          me: "ada",
          others: ["grace"],
          hz: HZ,
        });
        const grace = yield* Session.make(CoinGame, {
          me: "grace",
          others: ["ada"],
          hz: HZ,
        });
        const test = yield* Session.syncTest(CoinGame);
        const zero = yield* (yield* App.make(CoinGame, { seed: 0 })).read(
          World
        );
        for (const app of [ada.app, grace.app, test.app]) {
          expect((yield* Replay.record(app)).seed).toBe(0);
          expect((yield* app.read(World)).hash()).toBe(zero.hash());
        }
      })
  );

  it.effect(
    "is told this peer apart from the others, and a name given twice does not compile",
    () =>
      Effect.gen(function* () {
        const session = yield* Session.make(CoinGame, {
          seed: 5,
          me: "grace",
          others: ["edsger", "ada"],
          hz: HZ,
        });
        expect(session.me).toBe("grace");
        // Every peer, in the order their actions are applied.
        expect(session.peers).toEqual(["ada", "edsger", "grace"]);

        const mine: Said<"ada", readonly ["grace", "ada"]> = ME_TOO;
        const theirs: Said<"ada", readonly ["grace", "edsger", "grace"]> =
          OTHER_TWICE;
        const fine: Said<"ada", readonly ["grace", "edsger"]> = "nothing";
        // Names the compiler only knows as text are refused when it runs.
        const unknown: Said<string, readonly string[]> = "nothing";
        expect([mine, theirs, fine, unknown]).toEqual([
          ME_TOO,
          OTHER_TWICE,
          "nothing",
          "nothing",
        ]);
        // Refused where they are written: neither effect is run.
        void Session.make(
          CoinGame,
          // @ts-expect-error "ada" is me, and among the others too
          { seed: 5, me: "ada", others: ["grace", "ada"], hz: HZ }
        );
        void Session.make(
          CoinGame,
          // @ts-expect-error "grace" is among the others twice
          { seed: 5, me: "ada", others: ["grace", "grace"], hz: HZ }
        );
      })
  );

  it.effect(
    "begins where a save every peer loads was made, and fails as a load does",
    () =>
      Effect.gen(function* () {
        const played = yield* game(5, 1);
        yield* played.enqueue(Drop, { by: "ada", value: 2 });
        for (let i = 0; i < 4; i++) {
          yield* played.tick(DELTA);
        }
        const saved = yield* Effect.exit(Save.make(played));
        assert(Exit.isSuccess(saved));
        const save = {
          save: saved.value,
          hash: (yield* played.read(World)).hash(),
        };
        const session = yield* Session.make(CoinGame, {
          ...alone,
          save: save.save,
        });
        expect(session.app.time.tick).toBe(4);
        expect((yield* session.app.read(World)).hash()).toBe(save.hash);
        expect(yield* session.tick()).toBe(true);
        expect(session.app.time.tick).toBe(5);
        // A save that doesn't load is the session's failure, typed.
        const damaged: Save.Save = {
          ...save.save,
          world: save.save.world.slice(0, 20),
        };
        const refused = yield* Effect.exit(
          Session.make(CoinGame, { ...alone, save: damaged })
        );
        const typed: Exit.Exit<unknown, Save.LoadRefused> = refused;
        expect(Exit.isFailure(typed)).toBe(true);
        // From a seed there is nothing to refuse.
        const fresh: Effect.Effect<unknown, never> = Session.make(CoinGame, {
          ...alone,
          seed: 1,
        });
        void fresh;
      })
  );

  it.effect(
    "runs 8 ticks ahead with no delay unless told, and with a delay of 2 when it runs none ahead",
    () =>
      Effect.gen(function* () {
        const ahead = yield* Session.make(CoinGame, alone);
        expect([ahead.ahead, ahead.delay]).toEqual([8, 0]);
        const lockstep = yield* Session.make(CoinGame, {
          ...alone,
          ahead: 0,
        });
        expect([lockstep.ahead, lockstep.delay]).toEqual([0, 2]);
        const told = yield* Session.make(CoinGame, {
          ...alone,
          ahead: 0,
          delay: 0,
        });
        expect([told.ahead, told.delay]).toEqual([0, 0]);
        const both = yield* Session.make(CoinGame, {
          ...alone,
          ahead: 3,
          delay: 1,
        });
        expect([both.ahead, both.delay]).toEqual([3, 1]);
      })
  );

  it.effect(
    "closes its app when it is closed, and at once the one made for options that describe no game",
    () =>
      Effect.gen(function* () {
        const held: string[] = [];
        const Held = Plugin.make("se/Held", {
          layer: Layer.effectDiscard(
            Effect.acquireRelease(
              Effect.sync(() => held.push("acquired")),
              () => Effect.sync(() => held.push("released"))
            )
          ),
        });
        const Holding = App.define({ plugins: [Held] });
        const session = yield* Session.make(Holding, alone);
        expect(held).toEqual(["acquired"]);
        // Its app is closed with it, and by nothing else.
        // @ts-expect-error a session's app has no close: the session's closes it
        void session.app.close;
        yield* session.close;
        expect(held).toEqual(["acquired", "released"]);

        held.length = 0;
        expect(
          yield* thrown(Session.make(Holding, { ...alone, delay: 1.5 }))
        ).toThrow(/A session's delay is a whole number of ticks/u);
        expect(held).toEqual(["acquired", "released"]);

        // A sync test's too.
        held.length = 0;
        const test = yield* Session.syncTest(Holding);
        yield* test.tick(DELTA);
        yield* test.close;
        expect(held).toEqual(["acquired", "released"]);
      })
  );
});

describe("taking an app over", () => {
  it.effect(
    "is no member of an app: only what builds it hands it over, once",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(CoinGame, { seed: 5 });
        // @ts-expect-error an app is taken over by what builds it, not by itself
        void app.divert;
        expect("divert" in app).toBe(false);
        expect("take" in app).toBe(false);

        const built = yield* Build.build(CoinGame, { seed: 5 });
        const reins = built.take(() => {});
        expect(yield* Effect.exit(reins.tick(DELTA))).toEqual(Exit.void);
        expect(built.app.time.tick).toBe(1);
        expect(() => built.take(() => {})).toThrow(
          /taken over already\. An app is in one session at a time/
        );
      })
  );

  it.effect("is what a sync test does to the app it makes", () =>
    Effect.gen(function* () {
      const test = yield* Session.syncTest(CoinGame, { seed: 5 });
      yield* test.app.enqueue(Drop, { by: "ada", value: 1 });
      for (let i = 0; i < 5; i++) {
        yield* test.tick(DELTA);
      }
      expect(test.checked).toBe(5);
      expect(test.app.time.tick).toBe(5);
      // Each tick is in the log and the recording once.
      expect(yield* Replay.record(test.app)).toMatchObject({
        seed: 5,
        start: 0,
        end: 5,
      });
      // The same game stepped once a tick ends in the same world.
      const single = yield* game(5, 60);
      yield* single.enqueue(Drop, { by: "ada", value: 1 });
      for (let i = 0; i < 5; i++) {
        yield* single.tick(DELTA);
      }
      expect((yield* test.app.read(World)).hash()).toBe(
        (yield* single.read(World)).hash()
      );
    })
  );
});

describe("a peer that leaves", () => {
  it.effect(
    "is waited for no more: the others play on to the same game, with what it issued last applied on its last tick",
    () =>
      Effect.gen(function* () {
        for (const ahead of [0, 8]) {
          yield* withPeers(
            ["ada", "edsger", "grace"],
            { delay: 2, ahead },
            (peers) =>
              Effect.gen(function* () {
                const net = network(6, { min: 0, max: 4 });
                const act = players(7);
                const [ada, edsger, grace] = peers as [Peer, Peer, Peer];
                for (let i = 0; i < 60; i++) {
                  for (const peer of peers) {
                    yield* act(peer);
                  }
                  yield* round(peers, net);
                }

                // Grace drops a last coin, and leaves.
                yield* grace.app.enqueue(Drop, { by: "grace", value: 77 });
                const at = grace.app.time.tick;
                yield* grace.session.leave;
                const said = grace.session.outgoing();
                const last = said.at(-1)!;
                expect(last.last).toBe(true);
                expect(said.filter((message) => message.last)).toHaveLength(1);
                expect(last.actions).toEqual([
                  { name: "ls/Drop", payload: { by: "grace", value: 77 } },
                ]);
                // The tick her next message was for: delay ticks ahead, or
                // one more if she was waiting.
                expect(last.tick - at - 2).toBeOneOf([0, 1]);
                yield* net.send(["ada", "edsger"], said);
                expect(grace.session.left).toEqual(["grace"]);

                for (let i = 0; i < 200; i++) {
                  yield* act(ada);
                  yield* act(edsger);
                  yield* round(peers, net);
                  // She is never waited for once her messages are in.
                  if (ada.session.left.length > 0) {
                    expect(ada.session.waitingFor).not.toContain("grace");
                  }
                }
                // To rest, so that every move has arrived, and then to the
                // same tick.
                for (let i = 0; i < 30; i++) {
                  yield* round([ada, edsger], net);
                }
                const end = yield* catchUp([ada, edsger], net);
                expect(end).toBeGreaterThan(last.tick + 100);
                expect(ada.session.left).toEqual(["grace"]);
                expect(edsger.session.left).toEqual(["grace"]);

                // The same game, tick for tick: with a hash check on every
                // tick, the same logs are the same hashes.
                expect(edsger.app.actionLog).toEqual(ada.app.actionLog);
                expect(edsger.world.hash()).toBe(ada.world.hash());
                if (ahead === 0) {
                  expect(edsger.hashes).toEqual(ada.hashes);
                }
                for (const peer of [ada, edsger]) {
                  expect(peer.session.drifted).toBeUndefined();
                  // Nothing is kept for her to hear, and no hash check waits
                  // for hers.
                  expect(peer.session.stats.unheard).toBeLessThan(20);
                  expect(peer.session.stats.unanswered).toBeLessThan(20);
                  // Her clock no longer counts: the driver doesn't slow down.
                  expect(Math.abs(peer.session.lead)).toBeLessThan(3);
                }

                // Her last coin, on her last tick, from her, on every peer.
                const parting = {
                  tick: last.tick,
                  name: "ls/Drop",
                  payload: { by: "grace", value: 77 },
                  from: "grace",
                  queued: true,
                };
                for (const peer of peers) {
                  const hers = moves(peer.app.actionLog).filter(
                    (entry) => entry.from === "grace"
                  );
                  expect(hers.at(-1)).toEqual(parting);
                }
                expect(
                  moves(ada.app.actionLog).some(
                    (entry) => entry.tick > last.tick + 50
                  )
                ).toBe(true);

                // She ran her last tick and none after, to where the others
                // were after it.
                expect(grace.app.time.tick).toBe(last.tick + 1);
                expect(yield* grace.session.tick()).toBe(false);
                expect(grace.app.time.tick).toBe(last.tick + 1);
                expect(moves(grace.app.actionLog)).toEqual(
                  moves(ada.app.actionLog).filter(
                    (entry) => entry.tick <= last.tick
                  )
                );
                const checked = grace.app.actionLog
                  .filter(Action.isHashCheck)
                  .at(-1)!;
                expect(checked.tick).toBe(last.tick + 1);
                expect(ada.app.actionLog).toContainEqual(checked);

                // The game that went on without her replays as a game of
                // one, and so does hers, which ended on her last tick.
                for (const peer of [ada, grace]) {
                  const recording = yield* Replay.record(peer.app);
                  const alone = yield* (yield* Replay.verify(
                    recording,
                    CoinGame,
                    { hashEvery: 1 }
                  )).read(World);
                  expect(alone.hash()).toBe(peer.world.hash());
                }
              })
          );
        }
      })
  );
});

describe("who plays at this machine", () => {
  /** What each stage read as `Me`, and the `from` the handler was given. */
  const seen: [string, string | undefined][] = [];
  const Claim = Action.define("se/Claim");
  const claim = Action.handler(Claim, function* (_, { from }) {
    seen.push(["from", from]);
  });
  const Press = System.input("se/Press", function* () {
    seen.push(["input", yield* Me]);
    (yield* Action.Actions).enqueue(Claim);
  });
  const Look = System.frame("se/Look", function* () {
    seen.push(["frame", yield* Me]);
  });
  const Seat = App.define({
    systems: [Press, Look] as const,
    handlers: [claim] as const,
  });

  it.effect("is each peer's own name, in its frame and input systems", () =>
    Effect.gen(function* () {
      seen.length = 0;
      const ada = yield* Session.make(Seat, {
        seed: 1,
        me: "ada",
        others: ["grace"],
        hz: HZ,
      });
      const grace = yield* Session.make(Seat, {
        seed: 1,
        me: "grace",
        others: ["ada"],
        hz: HZ,
      });
      for (const peer of [ada, grace]) {
        yield* peer.app.input();
        yield* peer.app.frame();
      }
      expect(seen).toEqual([
        ["input", "ada"],
        ["frame", "ada"],
        ["input", "grace"],
        ["frame", "grace"],
      ]);
    })
  );

  it.effect(
    "is who this machine's actions are from, in a session and in an app of its own",
    () =>
      Effect.gen(function* () {
        seen.length = 0;
        const session = yield* Session.make(Seat, alone);
        yield* session.tick();
        yield* session.app.frame();
        expect(seen).toEqual([
          ["input", "ada"],
          ["from", "ada"],
          ["frame", "ada"],
        ]);

        seen.length = 0;
        const app = yield* App.make(Seat);
        yield* app.input();
        yield* app.tick(DELTA);
        yield* app.frame();
        expect(seen).toEqual([
          ["input", undefined],
          ["from", undefined],
          ["frame", undefined],
        ]);
      })
  );
});
