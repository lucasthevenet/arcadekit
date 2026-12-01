import { assert, describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";

import {
  Action,
  App,
  Commands,
  Component,
  Field,
  Plugin,
  Query,
  Random,
  Replay,
  Save,
  Singleton,
  Spatial,
  State,
  System,
  Time,
  Timeline,
  World,
} from "../src/index.ts";
import type { Entity, Spawned } from "../src/index.ts";

const Spot = Component.define("fl/Spot", { x: Field.f64, y: Field.f64 });
const Enemy = Component.tag("fl/Enemy");
const Boss = Component.tag("fl/Boss");
const Rock = Component.tag("fl/Rock");
const Shrine = Component.tag("fl/Shrine");

const Enemies = Query.all(Spot).pipe(Query.with(Enemy));
const Bosses = Query.all(Spot).pipe(Query.with(Boss), Query.writes(Spot));
const Rocks = Query.all(Spot).pipe(Query.with(Rock));
const Shrines = Query.all(Spot).pipe(Query.with(Shrine));

const Crowd = Singleton.define(
  "fl/Crowd",
  { near: Field.transient<Spatial.Index>() },
  { near: undefined }
);

/** What failed a tick or an action, as the error it died with. */
const diedOf = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;

/** Whether no shrine is within `radius` of a rock, and how many shrines there are. */
const shrinesClear = (app: Pick<App.Any, "read">, radius: number) =>
  Effect.gen(function* () {
    const world = yield* app.read(World);
    const spots = (query: typeof Rocks) =>
      Effect.map(app.read(Query.View(query)), (view) =>
        view.entities().map((entity) => world.get(entity, Spot)!)
      );
    const rocks = yield* spots(Rocks);
    const shrines = yield* spots(Shrines);
    const clear = shrines.every((shrine) =>
      rocks.every(
        (rock) => Math.hypot(shrine.x - rock.x, shrine.y - rock.y) > radius
      )
    );
    return { rocks: rocks.length, shrines: shrines.length, clear };
  });

describe("Commands.flush in a system", () => {
  /** What the boss's system found near each boss, tick by tick. */
  let near: number[] = [];
  /** Whether each summons was placed before the flush, and after it. */
  let placed: { before: boolean; after: boolean }[] = [];

  /**
   * A boss calls two summons beside it on odd ticks, and the enemies' index
   * is rebuilt in the same system, with or without a flush between.
   */
  const summoning = (flushes: boolean) =>
    System.tick("fl/Enemies.move", function* () {
      const commands = yield* Commands.spawns(Enemy, Spot);
      const world = yield* World;
      const crowd = yield* Singleton.Write(Crowd);
      const bosses = yield* Query.View(Bosses);
      const summons: Spawned[] = [];
      if ((yield* Time).tick % 2 === 1) {
        bosses.each((at) => {
          summons.push(
            commands.spawn(Enemy, Spot.of({ x: at.x + 0.5, y: at.y })),
            commands.spawn(Enemy, Spot.of({ x: at.x, y: at.y + 0.5 }))
          );
        });
      }
      const before = summons.map((id) => world.placed(id) !== undefined);
      if (flushes) {
        yield* Commands.flush;
      }
      placed.push(
        ...summons.map((id, i) => ({
          before: before[i]!,
          after: world.placed(id) !== undefined,
        }))
      );
      crowd.near ??= Spatial.make({ cell: 2 });
      const index = crowd.near;
      Spatial.rebuild(index, yield* Query.View(Enemies), "x", "y");
      const found: number[] = [];
      bosses.each((at) => {
        near.push(Spatial.within(index, at.x, at.y, 1, found));
      });
    });

  const Lair = Plugin.make("fl/Lair", {
    setup: Effect.map(Commands.spawns(Boss, Spot), (commands) => {
      commands.spawn(Boss, Spot.of({ x: 0, y: 0 }));
      commands.spawn(Boss, Spot.of({ x: 10, y: 0 }));
    }),
  });

  it.effect(
    "puts a boss's summons in the enemies' index in the system that called them",
    () =>
      Effect.gen(function* () {
        for (const flushes of [true, false]) {
          near = [];
          placed = [];
          const app = yield* App.make(
            App.define({ plugins: [Lair], systems: [summoning(flushes)] })
          );
          yield* app.tick(1);
          yield* app.tick(1);
          if (flushes) {
            // Each boss finds its two summons on the tick it called them.
            expect(near).toEqual([2, 2, 2, 2]);
            expect(placed).toEqual(
              Array.from({ length: 4 }, () => ({ before: false, after: true }))
            );
          } else {
            // Without a flush they are placed when the system finishes, and
            // miss the index for a tick.
            expect(near).toEqual([0, 0, 2, 2]);
            expect(placed.every(({ after }) => !after)).toBe(true);
          }
        }
      })
  );

  it.effect(
    "dies inside a loop over a view, and in an action's handler, whose spawn is discarded",
    () =>
      Effect.gen(function* () {
        const Inside = System.tick("fl/Inside", function* () {
          const commands = yield* Commands.spawns(Enemy, Spot);
          // oxlint-disable-next-line arcadekit/no-run-in-tests -- A loop's function can't yield, so the flush reaches it only when run by hand.
          const flush = Effect.runSyncWith(yield* Effect.context<Commands>());
          (yield* Query.View(Bosses)).each(() => {
            commands.spawn(Enemy, Spot.of({ x: 0, y: 0 }));
            flush(Commands.flush);
          });
        });
        const Call = Action.define("fl/Call");
        const call = Action.handler(Call, function* () {
          (yield* Commands.spawns(Enemy, Spot)).spawn(
            Enemy,
            Spot.of({ x: 0, y: 0 })
          );
          yield* Commands.flush;
        });
        const app = yield* App.make(
          App.define({ plugins: [Lair], systems: [Inside], handlers: [call] })
        );
        const inLoop = diedOf(yield* Effect.exit(app.tick(1)));
        expect(String(inLoop)).toContain(
          "Commands.flush ran inside a loop over a view"
        );

        const enemies = (yield* app.read(Query.View(Enemies))).count();
        const handled = yield* Effect.exit(app.dispatch(Call));
        expect(String(diedOf(handled))).toContain(
          "Commands.flush ran in an action's handler"
        );
        expect((yield* app.read(Query.View(Enemies))).count()).toBe(enemies);
      })
  );

  it.effect(
    "retracts what each and single handed out before it, once it changes the entities",
    () =>
      Effect.gen(function* () {
        const read: string[] = [];
        const Hold = System.tick("fl/Hold", function* () {
          const commands = yield* Commands.spawns(Enemy, Spot);
          const [boss] = (yield* Query.View(Bosses)).single();
          yield* Commands.flush;
          read.push(`empty flush: ${boss.x}`);
          commands.spawn(Enemy, Spot.of({ x: 0, y: 0 }));
          yield* Commands.flush;
          try {
            read.push(`after a spawn: ${boss.x}`);
          } catch {
            read.push("after a spawn: retracted");
          }
        });
        const One = Plugin.make("fl/One", {
          setup: Effect.map(Commands.spawns(Boss, Spot), (commands) => {
            commands.spawn(Boss, Spot.of({ x: 3, y: 0 }));
          }),
        });
        const app = yield* App.make(
          App.define({ plugins: [One], systems: [Hold] })
        );
        yield* app.tick(1);
        expect(read).toEqual(["empty flush: 3", "after a spawn: retracted"]);
      })
  );
});

describe("Commands.flush and change queries", () => {
  const Born = Query.all(Spot).pipe(Query.added(Spot), Query.with(Enemy));
  const Moved = Query.all(Spot).pipe(Query.changed(Spot), Query.with(Enemy));

  it.effect(
    "show each change once, to the system that flushes and to later ones",
    () =>
      Effect.gen(function* () {
        const seen = { before: [] as Entity[][], after: [] as Entity[][] };
        const spawned: Spawned[][] = [];
        const later = { born: [] as Entity[][], moved: [] as Entity[][] };
        const Breed = System.tick("fl/Breed", function* () {
          const commands = yield* Commands.spawns(Enemy, Spot);
          const born = yield* Query.View(Born);
          seen.before.push(born.entities());
          const ids = [
            commands.spawn(Enemy, Spot.of({ x: 1, y: 0 })),
            commands.spawn(Enemy, Spot.of({ x: 2, y: 0 })),
          ];
          spawned.push(ids);
          yield* Commands.flush;
          seen.after.push(born.entities());
          // Written after they were placed: a change to the same entities.
          const world = yield* World.writes(Spot);
          for (const id of ids) {
            world.set((yield* World).placed(id)!, Spot, { y: 1 });
          }
        });
        const Watch = System.tick("fl/Watch", function* () {
          later.born.push((yield* Query.View(Born)).entities());
          later.moved.push((yield* Query.View(Moved)).entities());
        });
        const app = yield* App.make(App.define({ systems: [Breed, Watch] }));
        for (let i = 0; i < 4; i++) {
          yield* app.tick(1);
        }
        const world = yield* app.read(World);
        const ids = spawned.map((pair) => pair.map((id) => world.placed(id)!));
        // The flushing system visits its own spawns once, after the flush in
        // the tick it spawned them, and never before a flush.
        expect(seen.before).toEqual([[], [], [], []]);
        expect(seen.after).toEqual(ids);
        // A later system sees each spawn once, and each write once, in the
        // same tick.
        expect(later.born).toEqual(ids);
        expect(later.moved).toEqual(ids);
      })
  );
});

describe("Commands.flush in a stage's start", () => {
  const Stage = State.define("fl/Stage", ["one", "two"]);

  /**
   * Places rocks, then shrines clear of them: the shrines read where the
   * rocks are from the world, through the index.
   */
  const beginStage = (offset: number) =>
    Effect.gen(function* () {
      const random = yield* Random;
      const commands = yield* Commands.spawns(Rock, Shrine, Spot);
      for (let i = 0; i < 30; i++) {
        commands.spawn(
          Rock,
          Spot.of({ x: offset + random.range(0, 8), y: random.range(0, 8) })
        );
      }
      yield* Commands.flush;
      const index = Spatial.make({ cell: 1 });
      Spatial.rebuild(index, yield* Query.View(Rocks), "x", "y");
      const found: number[] = [];
      let shrines = 0;
      while (shrines < 6) {
        const x = offset + random.range(0, 8);
        const y = random.range(0, 8);
        if (Spatial.within(index, x, y, 1, found) === 0) {
          commands.spawn(Shrine, Spot.of({ x, y }));
          shrines++;
        }
      }
    });

  const Next = System.tick("fl/Stages.update", function* () {
    if ((yield* Time).tick === 1) {
      (yield* State.Setter(Stage)).set("two");
    }
  });
  const Second = State.onEnter(Stage, "two", "fl/Stages.begin", function* () {
    yield* beginStage(100);
  });
  const Stages = Plugin.make("fl/Stages", {
    systems: [Next, Second],
    setup: beginStage(0),
  });
  const Game = App.define({ plugins: [Stages] });

  it.effect(
    "places what follows clear of what it has just placed, in a setup and in a state's hook",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Game, { seed: 5 });
        expect(yield* shrinesClear(app, 1)).toEqual({
          rocks: 30,
          shrines: 6,
          clear: true,
        });
        yield* app.tick(1);
        yield* app.tick(1);
        expect(yield* shrinesClear(app, 1)).toEqual({
          rocks: 60,
          shrines: 12,
          clear: true,
        });
      })
  );
});

describe("a game that flushes", () => {
  /**
   * Spawns two enemies by each boss and despawns the oldest past six, then
   * moves the bosses, which reads nothing the commands made: with a flush
   * before the move or without, it ends the same.
   */
  const spawning = (flushes: boolean) =>
    System.tick("fl/Spawn", function* () {
      const commands = yield* Commands.spawns(Enemy, Spot);
      const random = yield* Random;
      const enemies = (yield* Query.View(Enemies)).entities();
      for (let i = 0; i < enemies.length - 6; i++) {
        commands.despawn(enemies[i]!);
      }
      const bosses = yield* Query.View(Bosses);
      bosses.each((at) => {
        commands.spawn(Enemy, Spot.of({ x: at.x + random.next(), y: at.y }));
        commands.spawn(Enemy, Spot.of({ x: at.x, y: at.y + random.next() }));
      });
      if (flushes) {
        yield* Commands.flush;
      }
      bosses.each((at) => {
        at.x += random.range(-1, 1);
      });
    });

  const Lair = Plugin.make("fl/Lair", {
    setup: Effect.map(Commands.spawns(Boss, Spot), (commands) => {
      commands.spawn(Boss, Spot.of({ x: 0, y: 0 }));
      commands.spawn(Boss, Spot.of({ x: 10, y: 0 }));
    }),
  });
  const Flushing = App.define({
    plugins: [Lair],
    systems: [spawning(true)],
  });
  const Applying = App.define({
    plugins: [Lair],
    systems: [spawning(false)],
  });

  it.effect(
    "hashes as the same game without the flush, tick by tick, and replays, rewinds and loads to the same hash",
    () =>
      Effect.gen(function* () {
        const flushing = yield* App.make(Flushing, { seed: 3 });
        const applying = yield* App.make(Applying, { seed: 3 });
        const hashes: number[] = [];
        for (let i = 0; i < 20; i++) {
          yield* flushing.tick(1);
          yield* applying.tick(1);
          const hash = (yield* flushing.read(World)).hash();
          expect(hash).toBe((yield* applying.read(World)).hash());
          hashes.push(hash);
        }
        expect(new Set(hashes).size).toBe(20);

        const again = yield* Replay.verify(
          yield* Replay.record(flushing),
          Flushing
        );
        expect((yield* again.read(World)).hash()).toBe(hashes[19]);

        const broken = yield* App.make(Flushing, { seed: 3 });
        for (let i = 0; i < 10; i++) {
          yield* broken.tick(1);
        }
        const moment = yield* Timeline.capture(broken);
        const save = yield* Save.make(broken);
        for (let i = 0; i < 10; i++) {
          yield* broken.tick(1);
        }
        yield* Timeline.rewind(broken, moment);
        for (let i = 0; i < 10; i++) {
          yield* broken.tick(1);
        }
        expect((yield* broken.read(World)).hash()).toBe(hashes[19]);

        const loaded = yield* App.make(Flushing, {
          save: yield* Save.decode(Save.encode(save)),
        });
        for (let i = 0; i < 10; i++) {
          yield* loaded.tick(1);
        }
        expect((yield* loaded.read(World)).hash()).toBe(hashes[19]);
        assert((yield* loaded.read(World)).entityCount > 2);
      })
  );
});
