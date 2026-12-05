import { createHash } from "node:crypto";

import { assert, describe, expect, it, vi } from "@effect/vitest";
import { Effect, Schema, SchemaTransformation } from "effect";

import { partsOf } from "../src/App/Parts.ts";
import { GameTime } from "../src/App/stage.ts";
import {
  World as EcsWorld,
  SnapshotError,
  readSnapshot,
} from "../src/Ecs/index.ts";
import {
  Action,
  App,
  Commands,
  Component,
  Field,
  Message,
  Plugin,
  Query,
  Save,
  Seed,
  System,
  Time,
} from "../src/index.ts";
import { VISITS, storesOf } from "../src/SaveWorld.ts";

const Piece = Component.define("as/Piece", { x: Field.f32 });
const Moved = Query.all(Piece).pipe(Query.changed(Piece));
const Pieces = Query.all(Piece).pipe(Query.writes(Piece));

// A payload whose saved form differs from the value: the date is text.
const Hit = Message.define(
  "as/Hit",
  Schema.Struct({ at: Schema.Date, n: Schema.Number })
);
const Unheard = Message.define("as/Unheard", Schema.Number);
const Odd = Message.define("as/Odd", Schema.Struct({ n: Schema.Number }));
const Loose = Message.define("as/Loose", Schema.Any);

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
  (yield* Message.Reader(Hit)).read();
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
  const hit = yield* Message.Emitter(Hit);
  hit.emit({ at: new Date(tick * 1000), n: tick });
  hit.emit({ at: new Date(tick * 1000 + 1), n: -tick });
  (yield* Message.Emitter(Unheard)).emit(tick * 7);
});
const Middle = System.tick("as/Middle", function* () {
  (yield* Message.Reader(Hit)).read();
});
const EmitMore = System.tick("as/EmitMore", function* () {
  const { tick } = yield* Time;
  if (tick > 2) {
    return;
  }
  (yield* Message.Emitter(Hit)).emit({ at: new Date(tick * 2000), n: 0.5 });
});
const After = System.tick("as/After", function* () {
  (yield* Message.Reader(Hit)).read();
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
        (yield* Message.Emitter(Odd)).emit({ n: "two" } as unknown as {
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
        (yield* Message.Emitter(Loose)).emit(() => 2);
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

/** The same, whose second tick emits a payload that JSON can't write. */
const UnwrittenEvent = App.define({
  plugins: [Board],
  systems: [
    ...systems,
    System.tick("as/Enlarge", function* () {
      if ((yield* Time).tick === 2) {
        (yield* Message.Emitter(Loose)).emit({ n: 2, big: 10n });
      }
    }),
  ],
  handlers: [move, shove],
});

/** A hash, or the message of what it threw. */
const hashOf = (hash: () => number): number | string => {
  try {
    return hash();
  } catch (error) {
    assert(error instanceof Error);
    return error.message;
  }
};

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
    hash: hashOf(() => world.hash()),
    fullHash: hashOf(() => world._fullHash()),
    frameHash: hashOf(() => world._frameHash(true)),
    restHash: hashOf(() => world._frameHash(false, GameTime.component)),
  };
};

/**
 * Two actions queued, one in the JSON form it came in from outside, the
 * pieces' changes that Watch has yet to visit, and the events of the last
 * tick: Middle and After have read those of one event to two places, and
 * nobody has read the other's.
 */
const busy = Effect.fnUntraced(function* () {
  const app = yield* App.make(Played, { hashEvery: 0 }).pipe(Seed.withSeed(7));
  yield* app.tick(1);
  yield* app.tick(1);
  yield* app.dispatch(Shove);
  yield* app.enqueue(Move, moves[0]);
  yield* app.enqueueByName(
    Move.name,
    { at: "1970-01-01T00:00:03.000Z", dx: 3 },
    "ada"
  );
  return app;
});

/** A game at rest, with nothing queued. */
const resting = Effect.fnUntraced(function* () {
  const app = yield* App.make(Played, { hashEvery: 0 }).pipe(Seed.withSeed(7));
  for (let i = 0; i < 3; i++) {
    yield* app.tick(1);
  }
  // Asked once, from here on each tick says whether it changed the game.
  void app.settled;
  yield* app.tick(1);
  return app;
});

/** Ticks an app twice. */
const ticked = Effect.fnUntraced(function* (app: App.Any<never>) {
  yield* app.tick(1);
  yield* app.tick(1);
  return app;
});

/** What a save knows Watch's change query by. */
const watching =
  "as/Watch\nall(as/Piece) with() without() changed(as/Piece) added() reads(as/Piece)";

// The values are written out, so that a change to what a store saves or
// hashes, or to the refusal a save meets, shows here.
describe("what an app's world saves and hashes of its stores", () => {
  it.effect(
    "with actions queued, events read to several places, and changes yet to visit",
    () =>
      Effect.gen(function* () {
        const app = yield* busy();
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
                readers: { [watching]: 0 },
              },
            ],
          },
          {
            name: Message.STORE,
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
            "407bd765b574a7edbc5989d8e995997ffabed3e33623221462739c8d8e42d2bf",
          hash: 1_385_382_031,
          fullHash: 1_385_382_031,
          frameHash: 3_960_330_785,
          restHash: 47_668_868,
        });
      })
  );

  it.effect("at rest, with nothing queued", () =>
    Effect.gen(function* () {
      const app = yield* resting();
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
      const app = yield* resting();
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
      const app = yield* App.make(RefusedEvent, { hashEvery: 0 }).pipe(
        Seed.withSeed(7)
      );
      yield* app.tick(1);
      yield* app.tick(1);
      expect(pinsOf(app)).toEqual({
        saved:
          'cannot be saved: Can\'t save the "as/Odd" messages waiting to be read: Expected number\n  at ["n"]',
        hash: 3_051_444_704,
        fullHash: 3_051_444_704,
        frameHash: 3_051_444_704,
        restHash: 2_758_012_474,
      });
    })
  );

  it.effect("with an action queued that its schema refuses", () =>
    Effect.gen(function* () {
      const app = yield* App.make(RefusedAction, { hashEvery: 0 }).pipe(
        Seed.withSeed(7)
      );
      yield* app.tick(1);
      yield* app.tick(1);
      expect(pinsOf(app)).toEqual({
        saved:
          'cannot be saved: Can\'t save the actions queued for the next tick: the action "as/Move" has a payload its schema does not take: Expected a valid Date\n  at ["at"]',
        hash: 2_019_500_898,
        fullHash: 2_019_500_898,
        frameHash: 3_844_256_396,
        restHash: 2_455_370_108,
      });
    })
  );

  it.effect("with an event whose saved form is no plain data", () =>
    Effect.gen(function* () {
      const app = yield* App.make(LooseEvent, { hashEvery: 0 }).pipe(
        Seed.withSeed(7)
      );
      yield* app.tick(1);
      yield* app.tick(1);
      expect(pinsOf(app)).toEqual({
        saved:
          'cannot be saved: Can\'t save the "as/Loose" messages waiting to be read: its schema did not turn one into plain data.',
        hash: 4_181_650_156,
        fullHash: 4_181_650_156,
        frameHash: 4_181_650_156,
        restHash: 2_656_657_035,
      });
    })
  );

  it.effect("with an event whose payload JSON can't write", () =>
    Effect.gen(function* () {
      const app = yield* App.make(UnwrittenEvent, { hashEvery: 0 }).pipe(
        Seed.withSeed(7)
      );
      yield* app.tick(1);
      yield* app.tick(1);
      // The engine's own words follow the kit's.
      const unwritten = expect.stringMatching(
        /^A json field holds a value that JSON cannot write, so the world cannot be hashed or saved: /
      );
      expect(pinsOf(app)).toEqual({
        saved:
          'cannot be saved: Can\'t save the "as/Loose" messages waiting to be read: its schema did not turn one into plain data.',
        hash: unwritten,
        fullHash: unwritten,
        frameHash: unwritten,
        restHash: unwritten,
      });
    })
  );

  it.effect("with an action queued whose saved form is no plain data", () =>
    Effect.gen(function* () {
      const app = yield* App.make(LooseAction, { hashEvery: 0 }).pipe(
        Seed.withSeed(7)
      );
      yield* app.tick(1);
      yield* app.tick(1);
      expect(pinsOf(app)).toEqual({
        saved:
          'cannot be saved: Can\'t save the actions queued for the next tick: the payload of the action "as/Thing" is not plain data.',
        hash: 3_381_001_529,
        fullHash: 3_381_001_529,
        frameHash: 3_844_256_396,
        restHash: 2_455_370_108,
      });
    })
  );
});

/** A store of an app's world, and what it captures of itself now. */
const capturedIn = (app: App.Any, name: string) => {
  const found = partsOf(app)
    .world._capture()
    .stores.find(([store]) => store.name === name);
  assert(found !== undefined, `the world has no store "${name}"`);
  return found;
};

describe("a store's encoding of a moment", () => {
  it.effect(
    "of the actions queued is what was queued then, whatever came since",
    () =>
      Effect.gen(function* () {
        const app = yield* resting();
        yield* app.enqueue(Move, moves[0]);
        const [intake, held] = capturedIn(app, Action.INTAKE);
        // Since: another action, and a move that wants a tick.
        yield* app.enqueue(Move, moves[1]);
        yield* app.dispatch(Shove);
        const first = { at: "1970-01-01T00:00:01.000Z", dx: 2 };
        const second = { at: "1970-01-01T00:00:04.000Z", dx: 4 };
        expect(intake.encode(intake.capture())?.saved).toEqual({
          queued: [
            { name: Move.name, payload: first },
            { name: Move.name, payload: second },
          ],
        });
        expect(intake.encode(held)).toEqual({
          saved: { queued: [{ name: Move.name, payload: first }], rests: true },
          hashed: [{ name: Move.name, payload: first, from: null }],
        });
      })
  );

  it.effect(
    "of the events waiting is what waited then, and where each reader was",
    () =>
      Effect.gen(function* () {
        const app = yield* busy();
        const [waiting, held] = capturedIn(app, Message.STORE);
        // The next tick reads them all, and drops them.
        yield* app.tick(1);
        expect(waiting.encode(waiting.capture())).toBeUndefined();
        const hits = [
          { at: "1970-01-01T00:00:02.000Z", n: 2 },
          { at: "1970-01-01T00:00:02.001Z", n: -2 },
          { at: "1970-01-01T00:00:04.000Z", n: 0.5 },
        ];
        expect(waiting.encode(held)).toEqual({
          saved: [
            {
              name: Hit.name,
              waiting: hits,
              read: { [Middle.name]: 2, [After.name]: 3 },
            },
            { name: Unheard.name, waiting: [14], read: {} },
          ],
          hashed: [
            [Hit.name, hits],
            [Unheard.name, [14]],
          ],
        });
      })
  );

  it("of the events waiting holds each change made since the last", () => {
    const world = new EcsWorld({ seed: 1 });
    const { events } = storesOf(world);
    const found = world
      ._capture()
      .stores.find(([store]) => store.name === Message.STORE);
    assert(found !== undefined, "the world has no waiting events");
    const [waiting] = found;
    const saved = () => waiting.encode(waiting.capture())?.saved;
    const heard = (read: Record<string, number>, ...waits: number[]) => [
      { name: Unheard.name, waiting: [1, ...waits], read },
    ];
    events.reader = "as/Say";
    events.emitter(Unheard).emit(1);
    expect(saved()).toEqual(heard({}));
    events.reader = "as/Hear";
    events.handle(Unheard).read();
    expect(saved()).toEqual(heard({ "as/Hear": 1 }));
    // A read and an event that a rollback takes back.
    world.begin();
    events.reader = "as/Late";
    events.handle(Unheard).read();
    expect(saved()).toEqual(heard({ "as/Hear": 1, "as/Late": 1 }));
    world.rollback();
    expect(saved()).toEqual(heard({ "as/Hear": 1 }));
    world.begin();
    events.reader = "as/Say";
    events.emitter(Unheard).emit(2);
    expect(saved()).toEqual(heard({ "as/Hear": 1 }, 2));
    world.rollback();
    expect(saved()).toEqual(heard({ "as/Hear": 1 }));
  });

  it.effect("puts each payload through its codec once", () =>
    Effect.gen(function* () {
      let encodings = 0;
      const Counted = Schema.Number.pipe(
        Schema.decodeTo(
          Schema.Number,
          SchemaTransformation.transform({
            decode: (n: number) => n,
            encode: (n: number) => {
              encodings++;
              return n;
            },
          })
        )
      );
      const Tallied = Message.define("as/Tallied", Counted);
      const Tally = Action.define("as/Tally", { payload: Counted });
      const Count = System.tick("as/Count", function* () {
        const tallied = yield* Message.Emitter(Tallied);
        tallied.emit(1);
        tallied.emit(2);
        tallied.emit(3);
      });
      const app = yield* App.make(
        App.define({
          systems: [Count],
          handlers: [Action.handler(Tally, function* () {})],
        }),
        { hashEvery: 0 }
      ).pipe(Seed.withSeed(7));
      yield* app.tick(1);
      yield* app.enqueue(Tally, 4);
      yield* app.enqueue(Tally, 5);
      const encoded = (name: string): number => {
        const [store, held] = capturedIn(app, name);
        encodings = 0;
        store.encode(held);
        return encodings;
      };
      expect(encoded(Action.INTAKE)).toBe(2);
      expect(encoded(Message.STORE)).toBe(3);
      // A snapshot, the hash and the contents each do the same.
      const { world } = partsOf(app);
      const derived: [string, () => unknown][] = [
        ["snapshot", () => world.snapshot()],
        ["hash", () => world.hash()],
        ["contents", () => world.contents()],
      ];
      for (const [what, derive] of derived) {
        encodings = 0;
        derive();
        expect(encodings, what).toBe(5);
      }
    })
  );
});

describe("the hash of an app's world", () => {
  it.effect(
    "asks nothing of the visits and the log, which it never covers",
    () =>
      Effect.gen(function* () {
        const app = yield* busy();
        const { log, world } = partsOf(app);
        const [visits] = capturedIn(app, VISITS);
        const asked = [log, visits].flatMap((store) => [
          vi.spyOn(store, "capture"),
          vi.spyOn(store, "encode"),
        ]);
        world.hash();
        world._fullHash();
        world._frameHash(false, GameTime.component);
        for (const spy of asked) {
          expect(spy).not.toHaveBeenCalled();
        }
      })
  );
});

describe("a world that holds the app's stores", () => {
  /** A world with the stores an app keeps in its world, and nothing else. */
  const bare = () => {
    const world = new EcsWorld({ seed: 1 });
    return { world, ...storesOf(world) };
  };
  const empty = bare().world.snapshot();
  const refusal = new SnapshotError(
    "world not empty",
    "World.load() fills an empty world, and this one has held entities, has written a singleton or has a store that holds what the hash covers. Load into a new World."
  );

  it("loads a snapshot while its intake rests with nothing queued", () => {
    const { intake, world } = bare();
    intake.wanted = false;
    expect(() => world.load(empty)).not.toThrow();
  });

  it("loads a snapshot once a change query has looked, with nothing to visit", () => {
    const { world } = bare();
    world.view(Moved, "as/Watch").entities();
    expect(() => world.load(empty)).not.toThrow();
  });

  it("refuses a snapshot while an action is queued", () => {
    const { intake, world } = bare();
    intake.queued.push({
      name: Move.name,
      payload: { at: "1970-01-01T00:00:01.000Z", dx: 2 },
      codec: undefined,
      entry: undefined,
      from: undefined,
    });
    expect(() => world.load(empty)).toThrow(refusal);
  });

  it("refuses a snapshot while an event waits", () => {
    const { events, world } = bare();
    events.reader = "as/Say";
    events.emitter(Unheard).emit(1);
    expect(() => world.load(empty)).toThrow(refusal);
  });

  it("holds the events it loaded, though the load asked first what it held", () => {
    const from = bare();
    from.events.reader = "as/Say";
    from.events.emitter(Unheard).emit(1);
    const { events, world } = bare();
    events.handle(Unheard);
    world.load(from.world.snapshot());
    expect(world.contents().stores[Message.STORE]).toEqual([
      { name: Unheard.name, waiting: [1], read: {} },
    ]);
  });
});

/** What the handler of `Push` and the system that hears `Loose` were given. */
const given: number[] = [];
const Push = Action.define("as/Push", {
  payload: Schema.Struct({ by: Schema.Number }),
});
// An action from outside whose handler emits a payload that has no codec.
const Shout = Action.define("as/Shout", {
  payload: Schema.Struct({ by: Schema.Number }),
});
const Noting = App.define({
  handlers: [
    Action.handler(Push, function* ({ by }) {
      given.push(by);
    }),
    Action.handler(Shout, function* (payload) {
      (yield* Message.Emitter(Loose)).emit({ ...payload });
    }),
  ],
  systems: [
    System.tick("as/Hear", function* () {
      for (const { by } of (yield* Message.Reader(Loose)).read()) {
        given.push(by);
      }
    }),
  ],
});

/** The payload of the first action queued, as `inspect` shows it. */
const firstAction = (stores: Readonly<Record<string, unknown>>) =>
  (stores[Action.INTAKE] as { queued: { payload: { by: number } }[] })
    .queued[0]!.payload;

/**
 * Writes to a payload that `app.inspect()` shows, and returns the game's
 * hash before and after.
 */
const writtenThrough = Effect.fnUntraced(function* (
  app: App.Any<never>,
  payloadIn: (stores: Readonly<Record<string, unknown>>) => { by: number }
) {
  given.length = 0;
  const { world } = partsOf(app);
  const before = world.hash();
  payloadIn((yield* app.inspect()).stores).by = 100;
  return [before, world.hash()];
});

describe("what app.inspect() shows of the stores", () => {
  it.effect("is what a save holds of each, by the store's name", () =>
    Effect.gen(function* () {
      const app = yield* busy();
      const saved = readSnapshot(partsOf(app).world.snapshot()).stores;
      const { stores } = yield* app.inspect();
      expect(Object.keys(stores)).toEqual([
        Action.INTAKE,
        VISITS,
        Message.STORE,
      ]);
      expect(stores).toEqual(
        Object.fromEntries(saved.map(({ data, name }) => [name, data]))
      );
      // At rest, with nothing queued, the actions say so.
      const rest = yield* resting();
      expect((yield* rest.inspect()).stores).toEqual({
        [Action.INTAKE]: { queued: [], rests: true },
        [VISITS]: [
          {
            component: Piece.name,
            kind: "changed",
            entries: [],
            readers: { [watching]: 0 },
          },
        ],
      });
    })
  );

  it.effect(
    "shows as null a payload that has no saved form, which no save holds",
    () =>
      Effect.gen(function* () {
        const shown = Effect.fnUntraced(function* (
          app: App.Any<never>,
          store: string
        ) {
          yield* ticked(app);
          expect(() => partsOf(app).world.snapshot()).toThrow(SnapshotError);
          return (yield* app.inspect()).stores[store];
        });
        const options = { hashEvery: 0 };
        // An event and an action whose schemas refuse their payloads.
        expect(
          yield* shown(
            yield* App.make(RefusedEvent, options).pipe(Seed.withSeed(7)),
            Message.STORE
          )
        ).toContainEqual({
          name: Odd.name,
          waiting: [null],
          read: {},
        });
        expect(
          yield* shown(
            yield* App.make(RefusedAction, options).pipe(Seed.withSeed(7)),
            Action.INTAKE
          )
        ).toEqual({
          queued: [
            {
              name: Move.name,
              payload: { at: "1970-01-01T00:00:00.005Z", dx: 1 },
            },
            { name: Move.name, payload: null },
          ],
        });
        // An event and an action whose payloads' JSON forms are no plain data.
        expect(
          yield* shown(
            yield* App.make(LooseEvent, options).pipe(Seed.withSeed(7)),
            Message.STORE
          )
        ).toContainEqual({
          name: Loose.name,
          waiting: [null],
          read: {},
        });
        expect(
          yield* shown(
            yield* App.make(LooseAction, options).pipe(Seed.withSeed(7)),
            Action.INTAKE
          )
        ).toEqual({
          queued: [{ name: Thing.name, payload: null }],
        });
      })
  );

  it.effect("is a copy of an action enqueued by name", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Noting, { hashEvery: 0 }).pipe(
        Seed.withSeed(7)
      );
      yield* app.enqueueByName(Push.name, { by: 6 });
      const [before, after] = yield* writtenThrough(app, firstAction);
      expect(after).toBe(before);
      yield* app.tick(1);
      expect(given).toEqual([6]);
    })
  );

  it.effect("is a copy of an action a save was loaded with", () =>
    Effect.gen(function* () {
      const saved = yield* App.make(Noting, { hashEvery: 0 }).pipe(
        Seed.withSeed(7)
      );
      yield* saved.enqueue(Push, { by: 6 });
      const save = yield* Save.make(saved);
      const app = yield* App.make(Noting, { save, hashEvery: 0 });
      const [before, after] = yield* writtenThrough(app, firstAction);
      expect(after).toBe(before);
      yield* app.tick(1);
      expect(given).toEqual([6]);
    })
  );

  it.effect("is a copy of an event whose schema is Schema.Any", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Noting, { hashEvery: 0 }).pipe(
        Seed.withSeed(7)
      );
      yield* app.dispatch(Shout, { by: 6 });
      const [before, after] = yield* writtenThrough(
        app,
        (stores) =>
          (stores[Message.STORE] as { waiting: { by: number }[] }[])[0]!
            .waiting[0]!
      );
      expect(after).toBe(before);
      yield* app.tick(1);
      expect(given).toEqual([6]);
    })
  );
});
