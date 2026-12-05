import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";
import { SchemaBinary } from "effect/encoding";

import { readSnapshot } from "../src/Ecs/index.ts";
import {
  Action,
  App,
  Event,
  Replay,
  Save,
  Seed,
  Singleton,
  System,
  Time,
  Timeline,
  World,
} from "../src/index.ts";
import { Layout } from "../src/ReplayLayout.ts";
import { unwrap } from "./checks.ts";
import {
  CoinGame,
  DELTA,
  Purse,
  Stranger,
  Tip,
  game,
  moves,
  purseOf,
} from "./coinGame.ts";

describe("who issued an action", () => {
  it.effect("is told to its handler when the action came with a name", () =>
    Effect.gen(function* () {
      const app = yield* game();
      const world = yield* app.read(World);
      // Brought in on someone's behalf, as a server does for its clients.
      expect(
        yield* Effect.exit(app.dispatchByName("ls/Tip", { amount: 3 }, "ada"))
      ).toEqual(Exit.succeed("ada"));
      yield* app.enqueueByName("ls/Tip", { amount: 4 }, "grace");
      yield* app.tick(DELTA);
      expect(purseOf(world)).toEqual({ ada: 3, grace: 4 });
    })
  );

  it.effect("is nobody for an action this program issued itself", () =>
    Effect.gen(function* () {
      const app = yield* game();
      const world = yield* app.read(World);
      // Typed, through the app: a game of one has no one to name.
      expect(yield* Effect.exit(app.dispatch(Tip, { amount: 1 }))).toEqual(
        Exit.fail(Stranger.make({ from: undefined }))
      );
      expect(
        yield* Effect.exit(app.dispatchByName("ls/Tip", { amount: 1 }))
      ).toEqual(Exit.fail(Stranger.make({ from: undefined })));
      yield* app.enqueue(Tip, { amount: 1 });
      yield* app.tick(DELTA);
      expect(moves(app.actionLog).at(-1)?.refused).toBeDefined();
      expect(purseOf(world)).toEqual({ ada: 0, grace: 0 });
      // And for one the simulation issues, a bot's: no peer stands behind it.
      const told: (string | undefined)[] = [];
      const Poke = Action.define("or/Poke", {
        payload: Schema.Struct({ n: Schema.Number }),
      });
      const poke = Action.handler(Poke, function* (_, origin) {
        yield* Effect.sync(() => told.push(origin.from));
      });
      const Bot = System.tick("or/Bot", function* () {
        if ((yield* Time).tick === 1) {
          (yield* Action.Actions).enqueue(Poke, { n: 1 });
        }
      });
      {
        const app = yield* App.make(
          App.define({ systems: [Bot], handlers: [poke] })
        ).pipe(Seed.withSeed(0));
        yield* app.tick(DELTA);
        yield* app.tick(DELTA);
        expect(told).toEqual([undefined]);
      }
    })
  );

  it.effect("is in the log, and a replay hands it back", () =>
    Effect.gen(function* () {
      const app = yield* game();
      const world = yield* app.read(World);
      yield* app.dispatchByName("ls/Tip", { amount: 2 }, "ada");
      yield* app.enqueueByName("ls/Tip", { amount: 5 }, "grace");
      yield* app.enqueueByName("ls/Tip", { amount: 9 }, "mallory");
      yield* app.tick(DELTA);
      const recorded = {
        recording: yield* Replay.record(app),
        hash: world.hash(),
      };
      const { log } = recorded.recording;
      expect(moves(log)).toEqual([
        { tick: 0, name: "ls/Tip", payload: { amount: 2 }, from: "ada" },
        {
          tick: 0,
          name: "ls/Tip",
          payload: { amount: 5 },
          from: "grace",
          queued: true,
        },
        {
          tick: 0,
          name: "ls/Tip",
          payload: { amount: 9 },
          from: "mallory",
          queued: true,
          refused: expect.any(String),
        },
      ]);
      // As bytes and back, as a log that is kept would be.
      const bytes = yield* Replay.encode(recorded.recording);
      const read = yield* Replay.decode(bytes);
      expect(read).toEqual(recorded.recording);
      {
        const world = yield* (yield* Replay.verify(read, CoinGame, {
          hashEvery: 1,
        })).read(World);
        expect(world.hash()).toBe(recorded.hash);
        expect(purseOf(world)).toEqual({ ada: 2, grace: 5 });
      }
      // A log that had lost who issued each is another game, and says so.
      const anonymous = log.map((entry) => {
        if (Action.isHashCheck(entry)) {
          return entry;
        }
        const { from: _, ...rest } = entry;
        return rest;
      });
      const Written = SchemaBinary.toCodec(Layout);
      const fields = unwrap(Schema.decodeExit(Written)(bytes));
      const alteredRecording = yield* Replay.decode(
        unwrap(Schema.encodeExit(Written)({ ...fields, log: anonymous }))
      );
      const diverged = yield* Effect.flip(
        Replay.verify(alteredRecording, CoinGame, {
          hashEvery: 1,
        })
      );
      expect(diverged).toBeInstanceOf(Replay.Diverged);
      // A name is text, and one that isn't is bytes of another layout.
      const numbered = SchemaBinary.toCodec(
        Schema.Struct({
          ...Layout.fields,
          log: Schema.Array(
            Schema.Struct({
              tick: Schema.Int,
              name: Schema.String,
              payload: Schema.Unknown,
              from: Schema.Number,
            })
          ),
        })
      );
      expect(
        yield* Effect.flip(
          Replay.decode(
            unwrap(
              Schema.encodeExit(numbered)({
                ...fields,
                log: [{ tick: 0, name: "ls/Tip", payload: {}, from: 7 }],
              })
            )
          )
        )
      ).toMatchObject({ _tag: "ReplayInvalid", problem: "not a recording" });
    })
  );

  it.effect(
    "is kept with an action that waits, in a save and in a moment",
    () =>
      Effect.gen(function* () {
        const app = yield* game();
        const world = yield* app.read(World);
        yield* app.tick(DELTA);
        yield* app.enqueueByName("ls/Tip", { amount: 6 }, "grace");
        const save = yield* Effect.exit(Save.make(app));
        if (Exit.isFailure(save)) {
          throw new Error("the game could not be saved");
        }
        expect(
          readSnapshot(save.value.world).stores.find(
            (store) => store.name === Action.INTAKE
          )?.data
        ).toEqual({
          queued: [{ name: "ls/Tip", payload: { amount: 6 }, from: "grace" }],
        });
        // And where a game goes back to: the tip is waiting again, hers still.
        const moment = yield* Effect.exit(Timeline.capture(app));
        yield* app.tick(DELTA);
        expect(purseOf(world)).toEqual({ ada: 0, grace: 6 });
        yield* Timeline.rewind(
          app,
          Exit.isSuccess(moment) ? moment.value : { tick: -1 }
        );
        expect(purseOf(world)).toEqual({ ada: 0, grace: 0 });
        yield* app.tick(DELTA);
        expect(purseOf(world)).toEqual({ ada: 0, grace: 6 });
        const saved = Save.encode(save.value);
        const read = Save.decode(saved);
        if (Exit.isFailure(read)) {
          throw new Error("the save could not be read");
        }
        {
          const app = yield* App.make(CoinGame, {
            save: read.value,
            hashEvery: 1,
          }).pipe(Seed.withSeed(0));
          yield* app.tick(DELTA);
          const { ada, grace } = yield* app.read(Singleton.Read(Purse));
          expect({ ada, grace }).toEqual({ ada: 0, grace: 6 });
        }
      })
  );

  it.effect("is told with a refusal", () =>
    Effect.gen(function* () {
      const heard: (string | undefined)[] = [];
      const Hear = System.tick("or/Hear", function* () {
        for (const refusal of (yield* Event.Reader(Action.Rejected)).read()) {
          heard.push(refusal.from);
        }
      });
      const Never = Action.define("or/Never", {
        payload: Schema.Struct({ n: Schema.Number }),
        error: Stranger,
      });
      const never = Action.handler(Never, function* () {
        return yield* Stranger.make({ from: undefined });
      });
      const app = yield* App.make(
        App.define({ systems: [Hear], handlers: [never] })
      ).pipe(Seed.withSeed(0));
      yield* app.enqueueByName("or/Never", { n: 1 }, "ada");
      yield* app.enqueue(Never, { n: 2 });
      yield* app.enqueueByName("or/Nobody", {}, "grace");
      yield* app.tick(DELTA);
      // Whose each was, so that a UI can show a player their own.
      expect(heard).toEqual(["ada", undefined, "grace"]);
    })
  );
});
