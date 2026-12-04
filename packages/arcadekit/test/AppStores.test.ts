import { createHash } from "node:crypto";

import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { partsOf } from "../src/App/Parts.ts";
import { GameTime } from "../src/App/stage.ts";
import { SnapshotError, readSnapshot } from "../src/Ecs/index.ts";
import {
  Action,
  App,
  Commands,
  Component,
  Event,
  Field,
  Plugin,
  Query,
  System,
  Time,
} from "../src/index.ts";
import { VISITS } from "../src/SaveWorld.ts";

const Piece = Component.define("as/Piece", { x: Field.f32 });
const Moved = Query.all(Piece).pipe(Query.changed(Piece));
const Pieces = Query.all(Piece).pipe(Query.writes(Piece));

// A payload whose saved form differs from the value: the date is text.
const Hit = Event.define(
  "as/Hit",
  Schema.Struct({ at: Schema.Date, n: Schema.Number })
);
const Unheard = Event.define("as/Unheard", Schema.Number);
const Odd = Event.define("as/Odd", Schema.Struct({ n: Schema.Number }));
const Loose = Event.define("as/Loose", Schema.Any);

const Move = Action.define("as/Move", {
  payload: Schema.Struct({ at: Schema.Date, dx: Schema.Number }),
});
const move = Action.handler(Move, function* () {});
/** What a test enqueues from outside. */
const moves = [
  { at: new Date(1000), dx: 2 },
  { at: new Date(4000), dx: 4 },
] as const;
const Thing = Action.define("as/Thing", { payload: Schema.Any });
const thing = Action.handler(Thing, function* () {});
// A move between ticks, which Watch visits on the next tick.
const Shove = Action.define("as/Shove");
const shove = Action.handler(Shove, function* () {
  (yield* Query.View(Pieces)).each((piece) => {
    piece.x += 1;
  });
});

const Before = System.tick("as/Before", function* () {
  (yield* Event.Emitter(Hit)).read();
});
const Watch = System.tick("as/Watch", function* () {
  (yield* Query.View(Moved)).each(() => {});
});
// The game's systems act on its first two ticks alone.
const Emit = System.tick("as/Emit", function* () {
  const { tick } = yield* Time;
  if (tick > 2) {
    return;
  }
  const hit = yield* Event.Emitter(Hit);
  hit.emit({ at: new Date(tick * 1000), n: tick });
  hit.emit({ at: new Date(tick * 1000 + 1), n: -tick });
  (yield* Event.Emitter(Unheard)).emit(tick * 7);
});
const Middle = System.tick("as/Middle", function* () {
  (yield* Event.Emitter(Hit)).read();
});
const EmitMore = System.tick("as/EmitMore", function* () {
  const { tick } = yield* Time;
  if (tick > 2) {
    return;
  }
  (yield* Event.Emitter(Hit)).emit({ at: new Date(tick * 2000), n: 0.5 });
});
const After = System.tick("as/After", function* () {
  (yield* Event.Emitter(Hit)).read();
});

const Board = Plugin.make("as/Board", {
  setup: Effect.gen(function* () {
    const pieces = yield* Commands.spawns(Piece);
    for (let i = 0; i < 3; i++) {
      pieces.spawn(Piece.of({ x: i }));
    }
  }),
});

const systems = [Before, Watch, Emit, Middle, EmitMore, After] as const;

/** A game whose stores hold queued actions, waiting events and changes. */
const Played = App.define({
  plugins: [Board],
  systems,
  handlers: [move, shove],
});

/** The same, whose second tick emits an event its schema refuses. */
const RefusedEvent = App.define({
  plugins: [Board],
  systems: [
    ...systems,
    System.tick("as/Refuse", function* () {
      if ((yield* Time).tick === 2) {
        (yield* Event.Emitter(Odd)).emit({ n: "two" } as unknown as {
          n: number;
        });
      }
    }),
  ],
  handlers: [move, shove],
});

/** The same, whose second tick queues an action its schema refuses. */
const RefusedAction = App.define({
  plugins: [Board],
  systems: [
    ...systems,
    System.tick("as/Issue", function* () {
      if ((yield* Time).tick === 2) {
        const actions = yield* Action.Actions;
        actions.enqueue(Move, { at: new Date(5), dx: 1 });
        actions.enqueue(Move, { at: "not a date", dx: 2 } as unknown as {
          at: Date;
          dx: number;
        });
      }
    }),
  ],
  handlers: [move, shove],
});

/** The same, whose second tick emits a payload that is no plain data. */
const LooseEvent = App.define({
  plugins: [Board],
  systems: [
    ...systems,
    System.tick("as/Loosen", function* () {
      if ((yield* Time).tick === 2) {
        (yield* Event.Emitter(Loose)).emit(() => 2);
      }
    }),
  ],
  handlers: [move, shove],
});

/** The same, whose second tick queues a payload that is no plain data. */
const LooseAction = App.define({
  plugins: [Board],
  systems: [
    ...systems,
    System.tick("as/Lose", function* () {
      if ((yield* Time).tick === 2) {
        (yield* Action.Actions).enqueue(Thing, () => 3);
      }
    }),
  ],
  handlers: [move, thing, shove],
});

/**
 * What a snapshot and the hashes hold of an app's world: a digest of the
 * snapshot's bytes, or what the snapshot was refused with.
 */
const pinsOf = (app: App.Any) => {
  const { world } = partsOf(app);
  let saved: string;
  try {
    saved = createHash("sha256").update(world.snapshot()).digest("hex");
  } catch (error) {
    if (!(error instanceof SnapshotError)) {
      throw error;
    }
    saved = `${error.problem}: ${error.message}`;
  }
  return {
    saved,
    hash: world.hash(),
    fullHash: world._fullHash(),
    frameHash: world._frameHash(true),
    restHash: world._frameHash(false, GameTime.component),
  };
};

// The values are written out, so that a change to what a store saves or
// hashes, or to the refusal a save meets, shows here.
describe("what an app's world saves and hashes of its stores", () => {
  it.effect("with actions queued, and events read to several places", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Played, { seed: 7, hashEvery: 0 });
      yield* app.tick(1);
      yield* app.tick(1);
      yield* app.dispatch(Shove);
      yield* app.enqueue(Move, moves[0]);
      yield* app.enqueueByName(
        Move.name,
        { at: "1970-01-01T00:00:03.000Z", dx: 3 },
        "ada"
      );
      // Two actions queued, one in the JSON form it came in from outside,
      // the pieces' changes that Watch has yet to visit, and the events of
      // the last tick: Middle and After have read those of one event to two
      // places, and nobody has read the other's.
      const reader =
        "as/Watch\nall(as/Piece) with() without() changed(as/Piece) added() reads(as/Piece)";
      expect(readSnapshot(partsOf(app).world.snapshot()).stores).toEqual([
        {
          name: Action.INTAKE,
          data: {
            queued: [
              {
                name: Move.name,
                payload: { at: "1970-01-01T00:00:01.000Z", dx: 2 },
              },
              {
                name: Move.name,
                payload: { at: "1970-01-01T00:00:03.000Z", dx: 3 },
                from: "ada",
              },
            ],
          },
        },
        {
          name: VISITS,
          data: [
            {
              component: Piece.name,
              kind: "changed",
              entries: [0, 1, 2],
              readers: { [reader]: 0 },
            },
          ],
        },
        {
          name: Event.STORE,
          data: [
            {
              name: Hit.name,
              waiting: [
                { at: "1970-01-01T00:00:02.000Z", n: 2 },
                { at: "1970-01-01T00:00:02.001Z", n: -2 },
                { at: "1970-01-01T00:00:04.000Z", n: 0.5 },
              ],
              read: { [Middle.name]: 2, [After.name]: 3 },
            },
            { name: Unheard.name, waiting: [14], read: {} },
          ],
        },
      ]);
      expect(pinsOf(app)).toEqual({
        saved:
          "a33536205bfcb3fdb639e4a3d3d95c3f42b022fe0c0f16453b454b07105d088c",
        hash: 1_553_394_325,
        fullHash: 1_553_394_325,
        frameHash: 170_542_833,
        restHash: 716_885_851,
      });
    })
  );

  it.effect("at rest, with nothing queued", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Played, { seed: 7, hashEvery: 0 });
      for (let i = 0; i < 3; i++) {
        yield* app.tick(1);
      }
      // Asked once, from here on each tick says whether it changed the game.
      expect(app.settled).toBe(false);
      yield* app.tick(1);
      expect(app.settled).toBe(true);
      expect(pinsOf(app)).toEqual({
        saved:
          "3bde90a308cfd00653698e19e7ca551f5bc60c62871e06c6080238beb83da5dd",
        hash: 1_276_029_100,
        fullHash: 1_276_029_100,
        frameHash: 1_276_029_100,
        restHash: 2_231_185_896,
      });
    })
  );

  it.effect("at rest, with an action queued", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Played, { seed: 7, hashEvery: 0 });
      for (let i = 0; i < 3; i++) {
        yield* app.tick(1);
      }
      // Asked once, from here on each tick says whether it changed the game.
      expect(app.settled).toBe(false);
      yield* app.tick(1);
      expect(app.settled).toBe(true);
      yield* app.enqueue(Move, moves[1]);
      expect(pinsOf(app)).toEqual({
        saved:
          "1a9fe70208cb926eca783937d6300a90ef538e77e8f77f995db90f2739116aae",
        hash: 2_354_854_501,
        fullHash: 2_354_854_501,
        frameHash: 1_276_029_100,
        restHash: 2_231_185_896,
      });
    })
  );

  it.effect("with an event its schema refuses", () =>
    Effect.gen(function* () {
      const app = yield* App.make(RefusedEvent, { seed: 7, hashEvery: 0 });
      yield* app.tick(1);
      yield* app.tick(1);
      expect(pinsOf(app)).toEqual({
        saved:
          'cannot be saved: Can\'t save the "as/Odd" events waiting to be read: Expected number\n  at ["n"]',
        hash: 1_832_112_238,
        fullHash: 1_832_112_238,
        frameHash: 1_832_112_238,
        restHash: 1_260_894_913,
      });
    })
  );

  it.effect("with an action queued that its schema refuses", () =>
    Effect.gen(function* () {
      const app = yield* App.make(RefusedAction, { seed: 7, hashEvery: 0 });
      yield* app.tick(1);
      yield* app.tick(1);
      expect(pinsOf(app)).toEqual({
        saved:
          'cannot be saved: Can\'t save the actions queued for the next tick: the action "as/Move" has a payload its schema does not take: Expected a valid Date\n  at ["at"]',
        hash: 1_172_599_349,
        fullHash: 1_172_599_349,
        frameHash: 713_633_298,
        restHash: 3_389_203_847,
      });
    })
  );

  it.effect("with an event whose saved form is no plain data", () =>
    Effect.gen(function* () {
      const app = yield* App.make(LooseEvent, { seed: 7, hashEvery: 0 });
      yield* app.tick(1);
      yield* app.tick(1);
      expect(pinsOf(app)).toEqual({
        saved:
          'cannot be saved: Can\'t save the "as/Loose" events waiting to be read: its schema did not turn one into plain data.',
        hash: 295_943_607,
        fullHash: 295_943_607,
        frameHash: 295_943_607,
        restHash: 1_657_815_919,
      });
    })
  );

  it.effect("with an action queued whose saved form is no plain data", () =>
    Effect.gen(function* () {
      const app = yield* App.make(LooseAction, { seed: 7, hashEvery: 0 });
      yield* app.tick(1);
      yield* app.tick(1);
      expect(pinsOf(app)).toEqual({
        saved:
          'cannot be saved: Can\'t save the actions queued for the next tick: the payload of the action "as/Thing" is not plain data.',
        hash: 3_609_093_526,
        fullHash: 3_609_093_526,
        frameHash: 713_633_298,
        restHash: 3_389_203_847,
      });
    })
  );
});
