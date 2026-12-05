import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

/**
 * How should a system touch component data?
 *
 * Every variant does the same work: pos += vel * dt over the same 100,000
 * entities. Reported as nanoseconds per entity (median of many passes, after
 * warm-up).
 *
 * Each variant runs in its own process, three times, and the best median is
 * reported. Separate processes matter: V8 optimises a call site for the
 * functions it has seen there, so running variants one after another in one
 * process makes later ones look slower than they are.
 *
 *   bun run --cwd packages/arcadekit bench
 */
import { Effect, Exit, Schema } from "effect";

import { partsOf } from "../src/App/Parts.ts";
import { World } from "../src/Ecs/index.ts";
import {
  Action,
  App,
  Commands,
  Component,
  EntityId,
  Field,
  Grid,
  Message,
  Overlap,
  Plugin,
  Query,
  Replay,
  Seed,
  Spatial,
  System,
  Time,
  Timeline,
  Transform2d,
  Transform3d,
  World as WorldService,
} from "../src/index.ts";
import type { Entity } from "../src/index.ts";
import { Session } from "../src/Net/index.ts";
import {
  Moving,
  Seen,
  variants as appVariants,
  drawer,
  measureEffect,
} from "./app.ts";
import {
  Position,
  Velocity,
  variants as coreVariants,
  measure,
  populate,
  sizes,
} from "./core.ts";
import type { Variant } from "./core.ts";

// As `bench/core.ts` has them, and constants of this module so that a loop
// reads them at no cost.
const N = 100_000;
const DT = 1 / 60;
if (N !== sizes.entities || DT !== sizes.step) {
  throw new Error("bench/accessors.ts and bench/core.ts differ on N or DT.");
}

const Moved = Query.all(Position).pipe(Query.changed(Position));

/** The N entities of `populate`, spawned by a game's setup. */
const Populated = Plugin.make("bench/Populated", {
  setup: Effect.gen(function* () {
    const commands = yield* Commands.spawns(Position, Velocity);
    for (let i = 0; i < N; i++) {
      commands.spawn(Position.of({ x: i, y: i }), Velocity.of({ x: 1, y: 2 }));
    }
  }),
});

class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {}

const Nudge = Action.define("bench/Nudge", {
  payload: Schema.Struct({ target: EntityId, refuse: Schema.Boolean }),
  error: Refused,
});
const nudge = Action.handler(Nudge, function* ({ refuse, target }) {
  const world = yield* WorldService.writes(Position);
  const position = world.get(target, Position);
  if (position === undefined) {
    return yield* Refused.make({});
  }
  world.set(target, Position, { x: position.x + 1 });
  if (refuse) {
    return yield* Refused.make({});
  }
});

const Sweep = Action.define("bench/Sweep", {
  payload: Schema.Struct({ refuse: Schema.Boolean }),
  error: Refused,
});
const sweep = Action.handler(Sweep, function* ({ refuse }) {
  (yield* Query.View(Moving)).each((pos, vel) => {
    pos.x += vel.x * DT;
    pos.y += vel.y * DT;
  });
  if (refuse) {
    return yield* Refused.make({});
  }
});

// A handler that looks at every entity and writes none. Through a query
// that says it writes them, its transaction copies the columns it is handed.
const Scan = Action.define("bench/Scan");
const Written = Query.all(Position, Velocity).pipe(
  Query.writes(Position, Velocity)
);
const scanPlain = Action.handler(Scan, function* () {
  let sum = 0;
  (yield* Query.View(Written)).each((pos, vel) => {
    sum += pos.x + vel.x;
  });
  return sum;
});
const Looked = Query.all(Position, Velocity);
const scanReads = Action.handler(Scan, function* () {
  let sum = 0;
  (yield* Query.View(Looked)).each((pos, vel) => {
    sum += pos.x + vel.x;
  });
  return sum;
});

/** The game a dispatch is measured in: N entities, and the two actions. */
const dispatchable = () =>
  // No hash checks: this measures the action, not the hash.
  App.make(App.define({ plugins: [Populated], handlers: [nudge, sweep] }), {
    hashEvery: 0,
  }).pipe(Seed.withSeed(0));

/**
 * Median milliseconds of one dispatch, in an app whose world holds N
 * entities. `send` is given the app and an entity, and returns the dispatch
 * to measure, its payload made once.
 */
const dispatching = (
  send: (
    app: Effect.Success<ReturnType<typeof dispatchable>>,
    target: Entity
  ) => () => Effect.Effect<unknown, Action.InvalidPayload | Refused>,
  runs = 20_000,
  warmup = 5000
): number =>
  Effect.runSync(
    Effect.gen(function* () {
      const app = yield* dispatchable();
      const target = (yield* app.read(Query.View(Seen))).entities()[N >> 1]!;
      const dispatch = send(app, target);
      return yield* measureEffect(() => Effect.exit(dispatch()), runs, warmup);
    })
  );

/**
 * A game of 100,000 moving entities, captured or put back after a tick that
 * moved every one of them, as a rollback session captures and rewinds.
 */
const rewinding = (back: boolean): number =>
  Effect.runSync(
    Effect.gen(function* () {
      const Movement = System.tick("Movement", function* () {
        (yield* Query.View(Moving)).eachChunk((start, end, pos, vel) => {
          for (let n = start; n < end; n++) {
            pos.x[n] = pos.x[n]! + vel.x[n]! * DT;
          }
        });
      });
      const app = yield* App.make(
        App.define({ plugins: [Populated], systems: [Movement] })
      ).pipe(Seed.withSeed(0));
      yield* app.tick(DT);
      const moment = yield* Timeline.capture(app);
      let sink = 0;
      const ms = back
        ? yield* measureEffect(
            () =>
              Effect.map(Timeline.rewind(app, moment), () => {
                sink += app.time.tick;
              }),
            300,
            80,
            () => app.tick(DT)
          )
        : yield* measureEffect(
            () =>
              Effect.map(Effect.exit(Timeline.capture(app)), (captured) => {
                sink += Exit.isSuccess(captured) ? 1 : 0;
              }),
            300,
            80,
            () => app.tick(DT)
          );
      void sink;
      return ms;
    })
  );

/**
 * A session's rollback of a tick that wrote 10 of the 100,000 entities: back
 * to run it again, the tick, and a frame whose change query watches them all.
 */
const rollingBack = (): number =>
  Effect.runSync(
    Effect.gen(function* () {
      let ten: readonly Entity[] = [];
      const Write = System.tick("Write", function* () {
        const world = yield* WorldService.writes(Position);
        const { tick } = yield* Time;
        for (const entity of ten) {
          world.set(entity, Position, { x: tick });
        }
      });
      // What it drew, outside the app as a canvas is, so the loop is kept.
      const drawn = { rows: 0 };
      const Draw = System.frame("Draw", function* () {
        (yield* Query.View(Moved)).eachChunk((start, end) => {
          drawn.rows += end - start;
        });
      });
      const app = yield* App.make(
        App.define({ plugins: [Populated], systems: [Write, Draw] })
      ).pipe(Seed.withSeed(0));
      ten = (yield* app.read(Query.View(Seen))).entities().slice(0, 10);
      yield* app.tick(DT);
      yield* app.frame(0);
      const moment = yield* Timeline.capture(app);
      yield* app.tick(DT);
      yield* app.frame(0);
      const ms = yield* measureEffect(() =>
        Effect.gen(function* () {
          yield* Timeline.rewind(app, moment, { again: true });
          yield* app.tick(DT);
          yield* app.frame(0);
        })
      );
      void drawn.rows;
      return ms;
    })
  );

/** The bytes in use once the garbage is collected, on the heap and in typed arrays. */
const inUse = (): number => {
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  // A typed array's memory can be given back a collection or two after the
  // array itself is collected: one collection left 0.8 MB of them counted.
  let least = Infinity;
  for (let i = 0; i < 6; i++) {
    gc();
    const { arrayBuffers, heapUsed } = process.memoryUsage();
    least = Math.min(least, heapUsed + arrayBuffers);
  }
  return least;
};

const layers = [0, 1, 2, 3, 4, 5, 6].map((i) =>
  Component.tag(`bench/Layer${i}`)
);

/**
 * The N entities of `populate` over 100 tables, as `bench/core.ts`'s
 * `spread` has them: the last table has every layer.
 */
const Layered = Plugin.make("bench/Layered", {
  setup: Effect.gen(function* () {
    const commands = yield* Commands.spawns(Position, Velocity, ...layers);
    for (let i = 0; i < N; i++) {
      const table = 28 + (i % 100);
      commands.spawn(
        Position.of({ x: i, y: i }),
        Velocity.of({ x: 1, y: 2 }),
        ...layers.filter((_, bit) => (table >> bit) & 1)
      );
    }
  }),
});
/** The entities of the table with every layer: 1 table of the 100. */
const OneLayer = Moving.pipe(Query.with(...layers));

/**
 * The bytes that ten moments of a game of 100,000 entities hold, each
 * captured after a tick that moved every entity, or with `few`, one table
 * of 100.
 */
const holding = (few: boolean): number =>
  Effect.runSync(
    Effect.gen(function* () {
      const Move = System.tick("Move", function* () {
        (yield* Query.View(few ? OneLayer : Moving)).eachChunk(
          (start, end, pos, vel) => {
            for (let n = start; n < end; n++) {
              pos.x[n] = pos.x[n]! + vel.x[n]! * DT;
            }
          }
        );
      });
      const app = yield* App.make(
        App.define({ plugins: [few ? Layered : Populated], systems: [Move] }),
        { hashEvery: 0 }
      ).pipe(Seed.withSeed(0));
      yield* app.tick(DT);
      const before = inUse();
      const moments: Timeline.Moment[] = [];
      for (let i = 0; i < 10; i++) {
        yield* app.tick(DT);
        moments.push(yield* Timeline.capture(app));
      }
      const bytes = inUse() - before;
      // Each entity starts at a whole number, and one that moved is past it.
      let moved = 0;
      (yield* app.read(Query.View(Seen))).eachChunk((start, end, pos) => {
        for (let n = start; n < end; n++) {
          moved += pos.x[n]! % 1 === 0 ? 0 : 1;
        }
      });
      if (moments.length !== 10 || moved !== (few ? N / 100 : N)) {
        throw new Error(
          `${moments.length} moments, of a game in which ${moved} entities moved.`
        );
      }
      return bytes;
    })
  );

/** Four fields, as an event of what hit what has. */
const Hit = Message.define(
  "bench/Hit",
  Schema.Struct({
    x: Schema.Number,
    y: Schema.Number,
    dx: Schema.Number,
    dy: Schema.Number,
  })
);

/**
 * Median milliseconds of a hash check of a game that holds nothing but 256
 * of those messages, waiting to be read.
 */
const hashingWaiting = (): number =>
  Effect.runSync(
    Effect.gen(function* () {
      const Emit = System.tick("Emit", function* () {
        const hits = yield* Message.Emitter(Hit);
        for (let i = 0; i < 256; i++) {
          hits.emit({ x: i, y: i, dx: 1, dy: 2 });
        }
      });
      const app = yield* App.make(App.define({ systems: [Emit] }), {
        hashEvery: 0,
      }).pipe(Seed.withSeed(0));
      yield* app.tick(DT);
      const waiting = partsOf(app).events.pending(Hit);
      if (waiting !== 256) {
        throw new Error(`${waiting} messages wait to be read, not 256.`);
      }
      return yield* measureEffect(() => Replay.hashCheck(app));
    })
  );

/** How many ticks apart an app's hash checks are when it doesn't say. */
const HASH_EVERY = 60;

/**
 * Median milliseconds of a hash check of a game of 100,000 entities, shared
 * over the ticks between two: what hash checks cost a tick on average.
 */
const checkingHash = (): number =>
  Effect.runSync(
    Effect.gen(function* () {
      const app = yield* App.make(App.define({ plugins: [Populated] })).pipe(
        Seed.withSeed(0)
      );
      const count = (yield* app.read(Query.View(Seen))).count();
      if (count !== N) {
        throw new Error(`The game holds ${count} entities, not ${N}.`);
      }
      const ms = yield* measureEffect(() => Replay.hashCheck(app));
      return ms / HASH_EVERY;
    })
  );

/** A thousand entities, spawned by a game's setup. */
const Thousand = Plugin.make("bench/Thousand", {
  setup: Effect.gen(function* () {
    const commands = yield* Commands.spawns(Position, Velocity);
    for (let i = 0; i < 1000; i++) {
      commands.spawn(Position.of({ x: i, y: i }), Velocity.of({ x: 1, y: 2 }));
    }
  }),
});

/** Keeps what moves within a square of 1,000. */
const Wrap = System.tick("Wrap", function* () {
  (yield* Query.View(Moving)).each((pos) => {
    if (pos.x > 1000) {
      pos.x -= 1000;
    }
    if (pos.y > 1000) {
      pos.y -= 1000;
    }
  });
});

/**
 * Median milliseconds of a tick of a game of 1,000 entities and two
 * systems, run by `Session.syncTest` when `checked`, or by `app.tick`.
 */
const syncing = (checked: boolean): number =>
  Effect.runSync(
    Effect.gen(function* () {
      const game = App.define({
        plugins: [Thousand],
        systems: [Movement, Wrap],
      });
      if (checked) {
        const test = yield* Session.syncTest(game).pipe(Seed.withSeed(0));
        const ms = yield* measureEffect(() => test.tick(DT));
        if (test.checked !== 380) {
          throw new Error(`It checked ${test.checked} ticks, not 380.`);
        }
        return ms;
      }
      const app = yield* App.make(game).pipe(Seed.withSeed(0));
      const ms = yield* measureEffect(() => app.tick(DT));
      if (app.time.tick !== 380) {
        throw new Error(`It ran ${app.time.tick} ticks, not 380.`);
      }
      return ms;
    })
  );

/** Median milliseconds of a frame of one system that reads raw columns. */
const drawingRaw = (verify: boolean): number =>
  Effect.runSync(
    Effect.gen(function* () {
      const app = yield* App.make(
        App.define({ plugins: [Populated], systems: [drawer(0, true)] }),
        { verifyFrames: verify }
      ).pipe(Seed.withSeed(0));
      return yield* measureEffect(() => app.frame(0.5));
    })
  );

/** Median milliseconds of a dispatch whose handler looks at every entity. */
const scanned = (handler: typeof scanPlain): number =>
  Effect.runSync(
    Effect.gen(function* () {
      const app = yield* App.make(
        App.define({ plugins: [Populated], handlers: [handler] }),
        { hashEvery: 0 }
      ).pipe(Seed.withSeed(0));
      return yield* measureEffect(
        () => Effect.exit(app.dispatch(Scan)),
        300,
        80
      );
    })
  );

const Movement = System.tick("Movement", function* () {
  const moving = yield* Query.View(Moving);
  const { delta } = yield* Time;
  moving.each((pos, vel) => {
    pos.x += vel.x * delta;
    pos.y += vel.y * delta;
  });
});

const MovementRaw = System.tick("MovementRaw", function* () {
  const moving = yield* Query.View(Moving);
  const { delta } = yield* Time;
  moving.eachChunk((start, end, pos, vel) => {
    const px = pos.x;
    const py = pos.y;
    const vx = vel.x;
    const vy = vel.y;
    for (let i = start; i < end; i++) {
      px[i]! += vx[i]! * delta;
      py[i]! += vy[i]! * delta;
    }
  });
});

const PlacedBy3d = Query.all(
  Transform3d.Position,
  Transform3d.Rotation,
  Transform3d.Scale
).pipe(Query.writes(Transform3d.Position));

/**
 * A hundred thousand entities placed by `Transform3d`, each moved before a
 * pass is timed, so the hash and the capture count every column of every
 * one: what a position of 64-bit floats costs them, where a rotation and a
 * scale are 32-bit.
 */
const placing = (what: "hash" | "capture"): number => {
  const world = new World();
  for (let i = 0; i < N; i++) {
    world.spawn(
      Transform3d.Position.of({ x: i, y: 0, z: -i }),
      Transform3d.Rotation.of({ x: 0, y: 0, z: 0, w: 1 }),
      Transform3d.Scale.of({ x: 1, y: 1, z: 1 })
    );
  }
  const view = world.view(PlacedBy3d);
  const move = () => {
    view.eachChunk((start, end, position) => {
      const { x } = position;
      for (let i = start; i < end; i++) {
        x[i]! += DT;
      }
    });
  };
  let sink = 0;
  const ms = measure(
    what === "hash"
      ? () => {
          sink ^= world.hash();
        }
      : () => {
          world._capture();
        },
    300,
    80,
    move
  );
  void sink;
  return ms;
};

const Red = Component.tag("bench/Red");
const Blue = Component.tag("bench/Blue");
const Reds = Query.all(Transform2d.Position, Overlap.Circle).pipe(
  Query.with(Red)
);
const Blues = Query.all(Transform2d.Position, Overlap.Circle).pipe(
  Query.with(Blue)
);

/**
 * A thousand red circles against a thousand blue, scattered so that about a
 * pair in a hundred touches, as bullets among enemies do. Nothing is
 * despawned, so every pass tests the same pairs.
 */
const pairing = (): number => {
  const world = new World();
  let seed = 1;
  const next = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  for (const colour of [Red, Blue]) {
    for (let i = 0; i < 1000; i++) {
      world.spawn(
        colour,
        Transform2d.Position.of({ x: next() * 200, y: next() * 200 }),
        Overlap.Circle.of({ radius: 4 })
      );
    }
  }
  const reds = world.view(Reds);
  const blues = world.view(Blues);
  const commands = { despawn: () => {}, despawning: () => false };
  const keep = (): Overlap.Despawn => "neither";
  return measure(() => {
    Overlap.pairs(commands, reds, blues, keep);
  });
};

const Cell = Component.define("bench/Cell", { x: Field.i32, y: Field.i32 });
const Creatures = Query.all(Cell);

/**
 * A thousand creatures on a map of 80 by 50, and one of them moves: what
 * that costs the next `Grid.occupants`, which works out who is where afresh.
 */
const occupying = (): number => {
  const world = new World();
  let seed = 1;
  const next = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  for (let i = 0; i < 1000; i++) {
    world.spawn(
      Cell.of({ x: Math.floor(next() * 80), y: Math.floor(next() * 50) })
    );
  }
  const map = Grid.fill(80, 50);
  const view = world.view(Creatures);
  const mover = view.entities()[500]!;
  let step = 0;
  return measure(() => {
    step = (step + 1) % 80;
    world.set(mover, Cell, { x: step, y: 25 });
    Grid.occupants(map, view).first(step, 25);
  });
};

const Placed = Query.all(Transform2d.Position);
const HORDE = 2000;
const NEAR = 2;

/**
 * Two thousand entities on 100 by 100, and each asks who is within 2 of it,
 * as a horde that keeps apart does: about three each, itself included. A
 * pass reads where every entity is, then asks two thousand times, by
 * `Spatial` with cells of 4 or by testing every entity, and throws unless
 * both find the same rows.
 */
const crowding = (how: "rebuild" | "index" | "every"): number => {
  const world = new World();
  let seed = 1;
  const next = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  const xs = new Float64Array(HORDE);
  const ys = new Float64Array(HORDE);
  for (let i = 0; i < HORDE; i++) {
    xs[i] = next() * 100;
    ys[i] = next() * 100;
    world.spawn(Transform2d.Position.of({ x: xs[i]!, y: ys[i]! }));
  }
  const view = world.view(Placed);
  const found: number[] = [];
  const reach = NEAR * NEAR;
  let expected = 0;
  for (let i = 0; i < HORDE; i++) {
    for (let j = 0; j < HORDE; j++) {
      const dx = xs[j]! - xs[i]!;
      const dy = ys[j]! - ys[i]!;
      expected += dx * dx + dy * dy <= reach ? 1 : 0;
    }
  }
  let rows = 0;
  let ms: number;
  if (how === "every") {
    const px = new Float64Array(HORDE);
    const py = new Float64Array(HORDE);
    let read = 0;
    const place = (position: { readonly x: number; readonly y: number }) => {
      px[read] = position.x;
      py[read] = position.y;
      read++;
    };
    ms = measure(() => {
      read = 0;
      view.each(place);
      rows = 0;
      for (let i = 0; i < HORDE; i++) {
        let count = 0;
        for (let j = 0; j < HORDE; j++) {
          const dx = px[j]! - xs[i]!;
          const dy = py[j]! - ys[i]!;
          if (dx * dx + dy * dy <= reach) {
            found[count++] = j;
          }
        }
        rows += count;
      }
    });
  } else {
    const index = Spatial.make({ cell: NEAR * 2 });
    ms = measure(() => {
      Spatial.rebuild(index, view, "x", "y");
      if (how === "rebuild") {
        rows = expected;
        return;
      }
      rows = 0;
      for (let i = 0; i < HORDE; i++) {
        rows += Spatial.within(index, xs[i]!, ys[i]!, NEAR, found);
      }
    });
  }
  if (rows !== expected) {
    throw new Error(`${rows} rows were found where ${expected} are near.`);
  }
  return ms;
};

const variants: Record<string, Variant> = {
  // The storage core's own, which `bench/core.ts` holds and CI compares.
  ...coreVariants,

  objects: {
    label: "baseline: array of plain objects",
    run: () => {
      const objects = Array.from({ length: N }, (_, i) => ({
        pos: { x: i, y: i },
        vel: { x: 1, y: 2 },
      }));
      return measure(() => {
        for (let i = 0; i < objects.length; i++) {
          const o = objects[i]!;
          o.pos.x += o.vel.x * DT;
          o.pos.y += o.vel.y * DT;
        }
      });
    },
  },

  effectPerEntity: {
    // The thing the design forbids, measured so the rule has a number.
    label: "one Effect per entity (yield* inside the loop)",
    run: () => {
      const world = new World();
      populate(world);
      const view = world.view(Moving);
      const perEntity = Effect.gen(function* () {
        let px!: Float32Array;
        let py!: Float32Array;
        let vx!: ArrayLike<number>;
        let vy!: ArrayLike<number>;
        view.eachChunk((_start, _end, pos, vel) => {
          px = pos.x;
          py = pos.y;
          vx = vel.x;
          vy = vel.y;
        });
        for (let i = 0; i < N; i++) {
          yield* Effect.sync(() => {
            px[i]! += vx[i]! * DT;
            py[i]! += vy[i]! * DT;
          });
        }
      });
      return measure(() => Effect.runSync(perEntity), 60, 20);
    },
  },

  tick: {
    label: "app.tick: one Effect per system, accessors inside",
    run: () =>
      Effect.runSync(
        Effect.gen(function* () {
          const app = yield* App.make(
            App.define({ plugins: [Populated], systems: [Movement] })
          ).pipe(Seed.withSeed(0));
          return yield* measureEffect(() => app.tick(DT));
        })
      ),
  },

  tickRaw: {
    label: "app.tick: one Effect per system, raw columns inside",
    run: () =>
      Effect.runSync(
        Effect.gen(function* () {
          const app = yield* App.make(
            App.define({ plugins: [Populated], systems: [MovementRaw] })
          ).pipe(Seed.withSeed(0));
          return yield* measureEffect(() => app.tick(DT));
        })
      ),
  },

  // What an app's stages cost when they have little to do, which
  // `bench/app.ts` holds and CI compares.
  ...appVariants,

  // What predicting a tick costs: the game is captured before a tick the
  // session is not sure of, and put back when the tick was wrong.
  capture: {
    label: "Timeline.capture(): a game of those 100,000 entities",
    run: () => rewinding(false),
  },
  rewind: {
    label: "Timeline.rewind(): back to that moment",
    run: () => rewinding(true),
  },
  rollback: {
    label: "rollback: rewind, the tick again, a frame watching them",
    run: rollingBack,
  },
  // A moment shares what did not change since the moment before it.
  tenMoments: {
    unit: "bytes",
    label: "ten moments, each after a tick that moved all",
    run: () => holding(false),
  },
  tenMomentsFew: {
    unit: "bytes",
    label: "the same, each after a tick that moved 1 table in 100",
    run: () => holding(true),
  },
  // An app's hash encodes each waiting event through its schema, and a hash
  // check hashes every column, whatever changed.
  hashWaiting: {
    unit: "matches",
    label: "Replay.hashCheck: 256 waiting events of four fields",
    run: hashingWaiting,
  },
  hashCheck: {
    unit: "matches",
    label: "Replay.hashCheck: 100,000 entities, shared by 60 ticks",
    run: checkingHash,
  },

  // What a transform costs the hash and a capture. A 64-bit position is two
  // words a number to the hash, where a 32-bit field is one, and twice the
  // bytes to a capture.
  hashPlaced: {
    label: "world.hash(): 100,000 entities placed by Transform3d, all moved",
    run: () => placing("hash"),
  },
  capturePlaced: {
    label: "capture: the same, all moved since the last",
    run: () => placing("capture"),
  },

  // The frame stage, drawing over 100,000 entities: checking that it left
  // the world alone costs a hash before and one per system.
  frameRaw: {
    label: "app.frame: one system reading raw columns",
    run: () => drawingRaw(false),
  },
  frameVerified: {
    label: "app.frame: the same, with verifyFrames",
    run: () => drawingRaw(true),
  },

  // A tick checked for what a rewind would not put back: a capture, a
  // rewind, the tick run twice, and a world hash after each system.
  syncTest: {
    unit: "matches",
    label: "Session.syncTest: a tick, 1,000 entities, two systems",
    run: () => syncing(true),
  },
  syncTestWithout: {
    unit: "matches",
    label: "app.tick: the same game, unchecked",
    run: () => syncing(false),
  },

  // What an action costs, in a world of 100,000 entities. A refused action
  // has to leave nothing behind, so what its handler may write is saved
  // first: one row for `world.set`, the visited columns for a query's loop.
  dispatchSet: {
    unit: "dispatch",
    label: "dispatch: handler reads and sets one entity, accepted",
    run: () =>
      dispatching((app, target) => {
        const payload = { target, refuse: false };
        return () => app.dispatch(Nudge, payload);
      }),
  },
  dispatchSetRefused: {
    unit: "dispatch",
    label: "dispatch: the same, refused after its write",
    run: () =>
      dispatching((app, target) => {
        const payload = { target, refuse: true };
        return () => app.dispatch(Nudge, payload);
      }),
  },
  dispatchLoop: {
    unit: "dispatch",
    label: "dispatch: handler loops over all 100,000, accepted",
    run: () =>
      dispatching(
        (app) => {
          const payload = { refuse: false };
          return () => app.dispatch(Sweep, payload);
        },
        300,
        80
      ),
  },
  dispatchLoopRefused: {
    unit: "dispatch",
    label: "dispatch: the same, refused after its loop",
    run: () =>
      dispatching(
        (app) => {
          const payload = { refuse: true };
          return () => app.dispatch(Sweep, payload);
        },
        300,
        80
      ),
  },
  dispatchScan: {
    unit: "dispatch",
    label:
      "dispatch: handler only looks at all 100,000, through a query that writes them",
    run: () => scanned(scanPlain),
  },
  dispatchScanReads: {
    unit: "dispatch",
    label: "dispatch: the same, through a query that only reads",
    run: () => scanned(scanReads),
  },
  pairs: {
    unit: "matches",
    label: "Overlap.pairs: 1,000 circles against 1,000",
    run: pairing,
  },
  occupants: {
    unit: "matches",
    label: "Grid.occupants: one of 1,000 moves on 80 by 50",
    run: occupying,
  },
  spatialRebuild: {
    unit: "matches",
    label: "Spatial.rebuild: 2,000 entities",
    run: () => crowding("rebuild"),
  },
  spatialNear: {
    unit: "matches",
    label: "Spatial: rebuilt, then 2,000 asked within 2",
    run: () => crowding("index"),
  },
  spatialEvery: {
    unit: "matches",
    label: "every entity tested: 2,000 asked within 2",
    run: () => crowding("every"),
  },
};

const only = process.argv[2];
if (only === undefined) {
  const self = fileURLToPath(import.meta.url);
  const results: Record<string, number> = {};
  for (const [name, variant] of Object.entries(variants)) {
    // Best of three processes: on a shared machine the fastest run is the
    // one least disturbed by its neighbours.
    let ms = Infinity;
    for (let attempt = 0; attempt < 3; attempt++) {
      const out = execFileSync(
        process.execPath,
        ["--import", "tsx", self, name],
        { encoding: "utf8" }
      );
      ms = Math.min(ms, JSON.parse(out.trim().split("\n").pop()!) as number);
    }
    results[name] = ms;
    const text = name.startsWith("idle")
      ? `${(ms * 1000).toFixed(2).padStart(8)} µs per tick`
      : variant.unit === "matches"
        ? `${(ms * 1000).toFixed(2).padStart(8)} µs per pass`
        : variant.unit === "dispatch"
          ? `${(ms * 1000).toFixed(2).padStart(8)} µs per dispatch`
          : variant.unit === "visit"
            ? `${(ms * 1e6).toFixed(1).padStart(8)} ns per visit`
            : variant.unit === "bytes"
              ? `${(ms / 1e6).toFixed(2).padStart(8)} MB held`
              : `${((ms * 1e6) / N).toFixed(2).padStart(8)} ns/entity ${ms.toFixed(3).padStart(8)} ms/pass`;
    console.log(`${variant.label.padEnd(54)} ${text}`);
  }
  const ratio = (a: string, b: string) =>
    (results[a]! / results[b]!).toFixed(1) + "x";
  console.log("");
  console.log(
    `accessors (realistic) vs raw columns:   ${ratio("eachMany", "raw")}`
  );
  console.log(
    `accessors (best case) vs raw columns:   ${ratio("each", "raw")}`
  );
  console.log(
    `accessors (ten components) vs raw:      ${ratio("eachComponents", "raw")}`
  );
  console.log(
    `array of objects vs raw columns:        ${ratio("objects", "raw")}`
  );
  console.log(
    `Effect per entity vs raw columns:       ${ratio("effectPerEntity", "raw")}`
  );
  console.log(
    `Effect per entity vs accessors:         ${ratio("effectPerEntity", "eachMany")}`
  );
  console.log(
    `cost of going through app.tick (raw):   ${ratio("tickRaw", "raw")}`
  );
  console.log(
    `sparse "without" filter, raw columns:   ${ratio("withoutChunk", "raw")}`
  );
  console.log(
    `sparse "without" filter, accessors:     ${ratio("withoutEach", "each")}`
  );
  console.log(
    `half the entities excluded, raw columns: ${ratio("halfFrozenChunk", "raw")}`
  );
  console.log(
    `hashing the world vs one pass over it:  ${ratio("hash", "raw")}`
  );
  console.log(
    `writing a watched component, accessors: ${ratio("watchedEach", "each")}`
  );
  console.log(
    `handing out a watched one, raw columns: ${ratio("watchedChunk", "raw")}`
  );
} else {
  // Child process: run one variant and print its median.
  console.log(JSON.stringify(variants[only]!.run()));
}
