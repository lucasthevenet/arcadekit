import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { Effect, Exit } from "effect";

import type { Spawned } from "../src/index.ts";
import {
  App,
  Commands,
  Component,
  Plugin,
  Query,
  Save,
  Seed,
  System,
  Time,
  Timeline,
  Transform3d,
  World,
} from "../src/index.ts";
import * as Entry from "../src/Transform3d.ts";
import { placedIn } from "./placed.ts";

const { Position, Rotation, Scale } = Transform3d;

const Rock = Component.tag("tf/Rock");

describe("Transform3d", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.effect(
    "is three components of the game, its position of 64-bit floats, each known by its name",
    () =>
      Effect.gen(function* () {
        expect(Position.name).toBe("arcadekit/Transform3d.Position");
        expect(Rotation.name).toBe("arcadekit/Transform3d.Rotation");
        expect(Scale.name).toBe("arcadekit/Transform3d.Scale");
        expect(Position.fields).toEqual(["x", "y", "z"]);
        expect(Rotation.fields).toEqual(["x", "y", "z", "w"]);
        expect(Scale.fields).toEqual(["x", "y", "z"]);
        // A position holds what a tick computed; a rotation and a scale are
        // read from a model's own 32-bit numbers.
        expect(new Set(Position.kinds)).toEqual(new Set(["f64"]));
        expect(new Set(Rotation.kinds)).toEqual(new Set(["f32"]));
        expect(new Set(Scale.kinds)).toEqual(new Set(["f32"]));
        for (const component of [Position, Rotation, Scale]) {
          // In tables, so that a loop over columns reads them row for row.
          expect(component.storage).toBe("table");
        }
        // Added bare, it is where it was made, turned by nothing, and of its
        // own size: a Scale of zeros would be drawn as nothing.
        const Bare = Plugin.make("tf/Bare", {
          setup: Effect.gen(function* () {
            (yield* Commands.spawns(Position, Rotation, Scale)).spawn(
              Position,
              Rotation,
              Scale
            );
          }),
        });
        const app = yield* App.make(App.define({ plugins: [Bare] })).pipe(
          Seed.withSeed(0)
        );
        const world = yield* app.read(World);
        const bare = (yield* app.read(Query.View(Query.all(Position, Scale))))
          .entities()
          .map((entity) => ({
            scale: world.get(entity, Scale),
            position: new Set(Object.values(world.get(entity, Position) ?? {})),
          }));
        expect(bare).toEqual([
          { scale: { x: 1, y: 1, z: 1 }, position: new Set([0]) },
        ]);
        // One module, whichever entry it is reached through.
        expect(Entry.Position).toBe(Position);
      })
  );

  it.effect(
    "is moved by a system with a loop over its columns, like any component",
    () =>
      Effect.gen(function* () {
        const Drift = System.tick("tf/Drift", function* () {
          const { delta } = yield* Time;
          (yield* Query.View(
            Query.all(Position).pipe(Query.writes(Position))
          )).eachChunk((start, end, position) => {
            for (let i = start; i < end; i++) {
              position.x[i] = position.x[i]! + 2 * delta;
              position.z[i] = position.z[i]! - delta;
            }
          });
        });
        const spawned: Spawned[] = [];
        const Rocks = Plugin.make("tf/Rocks", {
          setup: Effect.gen(function* () {
            const commands = yield* Commands.spawns(Position);
            spawned.push(
              commands.spawn(Position.of({ x: 1, y: 2, z: 3 })),
              // Added with no value, it is at the origin.
              commands.spawn(Position)
            );
          }),
        });
        const app = yield* App.make(
          App.define({ plugins: [Rocks], systems: [Drift] })
        ).pipe(Seed.withSeed(0));
        const world = yield* app.read(World);
        yield* app.tick(0.5);
        const moved = spawned.map((id) =>
          world.get(placedIn(world, id), Position)
        );
        expect(moved).toEqual([
          { x: 2, y: 2, z: 2.5 },
          { x: 1, y: 0, z: -0.5 },
        ]);
      })
  );

  it.effect("axisAngle gives the unit quaternion of a turn about an axis", () =>
    Effect.gen(function* () {
      // No turn at all.
      expect(Transform3d.axisAngle(0, 1, 0, 0)).toEqual({
        x: 0,
        y: 0,
        z: 0,
        w: 1,
      });
      // A quarter turn about the vertical: half the angle, in sine and cosine.
      const quarter = Transform3d.axisAngle(0, 1, 0, Math.PI / 2);
      expect(quarter.x).toBe(0);
      expect(quarter.y).toBeCloseTo(Math.SQRT1_2, 12);
      expect(quarter.z).toBe(0);
      expect(quarter.w).toBeCloseTo(Math.SQRT1_2, 12);
      // A half turn about an axis that leans.
      const half = Transform3d.axisAngle(0.6, 0, 0.8, Math.PI);
      expect(half.x).toBeCloseTo(0.6, 12);
      expect(half.y).toBe(0);
      expect(half.z).toBeCloseTo(0.8, 12);
      expect(half.w).toBeCloseTo(0, 12);
      // The other way round is the same turn, backwards.
      const back = Transform3d.axisAngle(1, 0, 0, -1);
      expect(back.x).toBeCloseTo(-Math.sin(0.5), 12);
      expect(back.w).toBeCloseTo(Math.cos(0.5), 12);
      // Of length 1, whatever the angle, for an axis of length 1.
      for (const angle of [0.1, 1, 2.5, 4, -3]) {
        const { w, x, y, z } = Transform3d.axisAngle(0.6, 0.8, 0, angle);
        expect(Math.hypot(x, y, z, w)).toBeCloseTo(1, 12);
      }
      // The axis is a direction: of any length, it is the same turn.
      for (const by of [1e-200, 0.001, 2, 300, 1e200]) {
        const long = Transform3d.axisAngle(0.6 * by, 0, 0.8 * by, 1.3);
        const unit = Transform3d.axisAngle(0.6, 0, 0.8, 1.3);
        expect(long.x).toBeCloseTo(unit.x, 12);
        expect(long.y).toBe(0);
        expect(long.z).toBeCloseTo(unit.z, 12);
        expect(long.w).toBeCloseTo(unit.w, 12);
      }
      // About no axis at all there is no turn, whatever the angle.
      expect(Transform3d.axisAngle(0, 0, 0, 2)).toEqual({
        x: 0,
        y: 0,
        z: 0,
        w: 1,
      });
      // It is what a Rotation is given.
      const Turned = Plugin.make("tf/Turned", {
        setup: Effect.gen(function* () {
          (yield* Commands.spawns(Rotation)).spawn(Rotation.of(quarter));
        }),
      });
      const app = yield* App.make(App.define({ plugins: [Turned] })).pipe(
        Seed.withSeed(0)
      );
      const world = yield* app.read(World);
      const turned = (yield* app.read(Query.View(Query.all(Rotation))))
        .entities()
        .map((entity) => world.get(entity, Rotation)?.w);
      expect(turned).toEqual([Math.fround(quarter.w)]);
    })
  );

  it("axisAngle gives the same numbers in an engine that rounds Math.sin, Math.cos and Math.hypot another way", () => {
    const turns = [
      [0, 1, 0, 0.3],
      [0.6, 0, 0.8, Math.PI / 3],
      [1, 2, 3, -2.5],
      [0.2, -0.4, 0.9, 1000],
      [0, 0, 5, 1e7],
    ] as const;
    const turned = () =>
      turns.map(([x, y, z, angle]) => Transform3d.axisAngle(x, y, z, angle));
    const here = turned();
    const written = Math.sin(0.15);
    // ECMAScript lets each engine round these its own way. This one rounds
    // them a number up.
    const up =
      (f: (...values: number[]) => number) =>
      (...values: number[]) =>
        f(...values) * (1 + Number.EPSILON);
    const another: Math = Object.assign(Object.create(Math), {
      sin: up(Math.sin),
      cos: up(Math.cos),
      hypot: up(Math.hypot),
    });
    vi.stubGlobal("Math", another);
    expect(Math.sin(0.15)).not.toBe(written);
    expect(turned()).toEqual(here);
  });

  it("axisAngle turns by the angle to within a rounding of Math.sin and Math.cos", () => {
    const angles: number[] = [];
    for (let i = 0; i < 20_000; i++) {
      angles.push(-200 + i * 0.020_000_3);
    }
    // Next to every quarter turn, where a sine or a cosine is near 0.
    for (let quarters = -2000; quarters <= 2000; quarters++) {
      const at = (quarters * Math.PI) / 2;
      angles.push(at, at * (1 + Number.EPSILON), at * (1 - Number.EPSILON));
    }
    const off = angles.filter((angle) => {
      const { w, x } = Transform3d.axisAngle(1, 0, 0, 2 * angle);
      const sin = Math.sin(angle);
      const cos = Math.cos(angle);
      return (
        Math.abs(x - sin) > Math.abs(sin) * Number.EPSILON ||
        Math.abs(w - cos) > Math.abs(cos) * Number.EPSILON
      );
    });
    expect(off).toEqual([]);
    // Far around the circle, to within a rounding of the angle itself.
    for (const angle of [3.3e6, -1e7, 123_456_789.123, 1e12, -5e14]) {
      const { w, x } = Transform3d.axisAngle(1, 0, 0, 2 * angle);
      expect(Math.abs(x - Math.sin(angle))).toBeLessThanOrEqual(
        Math.abs(angle) * Number.EPSILON
      );
      expect(Math.abs(w - Math.cos(angle))).toBeLessThanOrEqual(
        Math.abs(angle) * Number.EPSILON
      );
      expect(Math.hypot(x, w)).toBeCloseTo(1, 15);
    }
  });

  it.effect(
    "is saved and loaded by a game that names none of its components, with no renderer anywhere",
    () =>
      Effect.gen(function* () {
        const spawned: Spawned[] = [];
        const Rocks = Plugin.make("tf/Rocks", {
          setup: Effect.gen(function* () {
            const commands = yield* Commands.spawns(
              Rock,
              Position,
              Rotation,
              Scale
            );
            spawned.push(
              commands.spawn(
                Rock,
                Position.of({ x: 1, y: 2, z: 3 }),
                Rotation.of(Transform3d.axisAngle(0, 0, 1, 1)),
                Scale.of({ x: 2, y: 3, z: 4 })
              )
            );
          }),
        });
        const Game = App.define({ plugins: [Rocks] });
        // What a reader of the game sees of the rocks.
        const rocks = Effect.gen(function* () {
          const world = yield* World;
          return {
            hash: world.hash(),
            rocks: spawned
              .map((id) => placedIn(world, id))
              .map((rock) => [
                world.get(rock, Position),
                world.get(rock, Rotation),
                world.get(rock, Scale),
              ]),
          };
        });
        const app = yield* App.make(Game).pipe(Seed.withSeed(0));
        const made = yield* app.read(rocks);
        const save = yield* Effect.exit(Save.make(app));
        if (Exit.isFailure(save)) {
          throw new Error("The game could not be saved");
        }
        const read = Save.decode(Save.encode(save.value));
        if (Exit.isFailure(read)) {
          throw new Error("The save could not be read back");
        }
        const again = yield* App.make(Game, { save: read.value }).pipe(
          Seed.withSeed(0)
        );
        const loaded = yield* again.read(rocks);
        expect(loaded).toEqual(made);
        expect(
          loaded.rocks.map(([position, , scale]) => [position, scale])
        ).toEqual([
          [
            { x: 1, y: 2, z: 3 },
            { x: 2, y: 3, z: 4 },
          ],
        ]);
      })
  );
  it.effect(
    "keeps every bit a tick computed, where 32 bits round a step away and sink a foot",
    () =>
      Effect.gen(function* () {
        // A rock a long way from the origin, stepping by less than 32 bits
        // can tell apart there, with its foot set on the ground each tick.
        const START = 1000;
        const STEP = 1e-5;
        const GROUND = 0.7;
        const Rocks = Query.all(Position).pipe(Query.with(Rock));
        const Walk = System.tick("tf/Walk", function* () {
          (yield* Query.View(Rocks.pipe(Query.writes(Position)))).eachChunk(
            (start, end, position) => {
              for (let i = start; i < end; i++) {
                position.x[i] = position.x[i]! + STEP;
                position.y[i] = GROUND;
              }
            }
          );
        });
        const Start = Plugin.make("tf/Start", {
          setup: Effect.gen(function* () {
            (yield* Commands.spawns(Rock, Position)).spawn(
              Rock,
              Position.of({ x: START, y: 5, z: 0 })
            );
          }),
        });
        const app = yield* App.make(
          App.define({ plugins: [Start], systems: [Walk] })
        ).pipe(Seed.withSeed(0));
        for (let i = 0; i < 100; i++) {
          yield* app.tick(1);
        }
        let x = START;
        for (let i = 0; i < 100; i++) {
          x += STEP;
        }
        const world = yield* app.read(World);
        const [rock] = (yield* app.read(Query.View(Rocks))).entities();
        expect(world.get(rock!, Position)).toEqual({ x, y: GROUND, z: 0 });
        expect(x).toBeGreaterThan(START);
        // What 32-bit columns would have made of the same two numbers: every
        // step rounded away, so the rock never leaves 1000, and a foot set on
        // the ground ends up under it.
        expect(Math.fround(START + STEP)).toBe(START);
        expect(Math.fround(GROUND)).toBeLessThan(GROUND);
      })
  );

  it.effect(
    "hashes, saves, loads and rewinds a position that 32 bits cannot hold",
    () =>
      Effect.gen(function* () {
        // A game whose rock stands at x, and steps by less than 32 bits can
        // tell apart there.
        const Rocks = Query.all(Position).pipe(Query.with(Rock));
        const Step = System.tick("tf/Step", function* () {
          (yield* Query.View(Rocks.pipe(Query.writes(Position)))).each(
            (position) => {
              position.x += 1e-5;
            }
          );
        });
        const placed = (x: number) =>
          App.define({
            plugins: [
              Plugin.make("tf/Placed", {
                setup: Effect.gen(function* () {
                  (yield* Commands.spawns(Rock, Position, Rotation)).spawn(
                    Rock,
                    Position.of({ x, y: 0.7, z: 1000.00001 }),
                    Rotation.of({ x: 0.1, y: 0.2, z: 0.3, w: 0.9 })
                  );
                }),
              }),
            ],
            systems: [Step],
          });
        // What a reader of the game sees of its rock.
        const seen = (app: App.Any) =>
          Effect.gen(function* () {
            const world = yield* app.read(World);
            const [rock] = (yield* app.read(Query.View(Rocks))).entities();
            return { hash: world.hash(), at: world.get(rock!, Position) };
          });
        const Game = placed(0.1);
        const app = yield* App.make(Game).pipe(Seed.withSeed(0));
        yield* app.tick(1);
        yield* app.tick(1);
        const then = yield* seen(app);
        expect(then.at).toEqual({
          x: 0.1 + 1e-5 + 1e-5,
          y: 0.7,
          z: 1000.00001,
        });
        // Two places that 32 bits hold as one hash apart.
        const nearby = 0.1 + 2 ** -40;
        expect(Math.fround(nearby)).toBe(Math.fround(0.1));
        const other = yield* App.make(placed(nearby)).pipe(Seed.withSeed(0));
        yield* other.tick(1);
        yield* other.tick(1);
        expect((yield* seen(other)).hash).not.toBe(then.hash);
        // A save, written out and read back.
        const save = yield* Effect.exit(Save.make(app));
        if (Exit.isFailure(save)) {
          throw new Error("The game could not be saved");
        }
        const read = Save.decode(Save.encode(save.value));
        if (Exit.isFailure(read)) {
          throw new Error("The save could not be read back");
        }
        expect(
          yield* seen(
            yield* App.make(Game, { save: read.value }).pipe(Seed.withSeed(0))
          )
        ).toEqual(then);
        // A rewind, from three ticks on.
        const moment = yield* Effect.exit(Timeline.capture(app));
        if (Exit.isFailure(moment)) {
          throw new Error("The game could not be captured");
        }
        for (let i = 0; i < 3; i++) {
          yield* app.tick(1);
        }
        expect((yield* seen(app)).hash).not.toBe(then.hash);
        yield* Timeline.rewind(app, moment.value);
        expect(yield* seen(app)).toEqual(then);
      })
  );
});
