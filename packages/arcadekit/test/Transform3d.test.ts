import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { Effect, Exit } from "effect";

import type { ComponentDef } from "../src/Ecs/index.ts";
import type { Spawned } from "../src/index.ts";
import {
  App,
  Commands,
  Component,
  Plugin,
  Query,
  Save,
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
    "is three components of the game, of 32-bit floats, each known by its name",
    () =>
      Effect.gen(function* () {
        expect(Position.name).toBe("arcadekit/Transform3d.Position");
        expect(Rotation.name).toBe("arcadekit/Transform3d.Rotation");
        expect(Scale.name).toBe("arcadekit/Transform3d.Scale");
        expect(Position.fields).toEqual(["x", "y", "z"]);
        expect(Rotation.fields).toEqual(["x", "y", "z", "w"]);
        expect(Scale.fields).toEqual(["x", "y", "z"]);
        for (const component of [Position, Rotation, Scale]) {
          expect(new Set(component.kinds)).toEqual(new Set(["f32"]));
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
        const app = yield* App.make(App.define({ plugins: [Bare] }));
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
        );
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
      const app = yield* App.make(App.define({ plugins: [Turned] }));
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
        const app = yield* App.make(Game);
        const made = yield* app.read(rocks);
        const save = yield* Effect.exit(Save.make(app));
        if (Exit.isFailure(save)) {
          throw new Error("The game could not be saved");
        }
        const read = Save.decode(Save.encode(save.value));
        if (Exit.isFailure(read)) {
          throw new Error("The save could not be read back");
        }
        const again = yield* App.make(Game, { save: read.value });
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
});

describe("Transform3d.define", () => {
  const Place = Transform3d.define("tf/Place", { precision: "f64" });
  const Hero = Component.tag("tf/Hero", { requires: [Place.Position] });
  const Heroes = Query.all(Place.Position).pipe(Query.with(Hero));
  /** The game's heroes. */
  const heroesOf = (app: App.Any) =>
    Effect.map(app.read(Query.View(Heroes)), (view) => view.entities());

  it.effect(
    "makes a transform of the precision picked, apart from the module's, each component named after it",
    () =>
      Effect.gen(function* () {
        const parts = [
          Place.Position,
          Place.Rotation,
          Place.Scale,
          Place.Teleports,
        ];
        expect(parts.map((part) => part.name)).toEqual([
          "tf/Place.Position",
          "tf/Place.Rotation",
          "tf/Place.Scale",
          "tf/Place.Teleports",
        ]);
        expect(parts.map((part) => new Set(part.kinds))).toEqual([
          new Set(["f64"]),
          new Set(["f64"]),
          new Set(["f64"]),
          new Set(["u32"]),
        ]);
        // Of 32-bit floats, it is the module's own but for its names.
        const Narrow = Transform3d.define("tf/Narrow", { precision: "f32" });
        const shape = (part: ComponentDef) => ({
          fields: part.fields,
          kinds: part.kinds,
          initial: part.initial,
          storage: part.storage,
        });
        expect(
          [
            Narrow.Position,
            Narrow.Rotation,
            Narrow.Scale,
            Narrow.Teleports,
          ].map(shape)
        ).toEqual(
          [Position, Rotation, Scale, Transform3d.Teleports].map(shape)
        );
        // A hero spawned bare is at the origin and of its own size, and no
        // query of the module's Position finds it.
        const Bare = Plugin.make("tf/BareHero", {
          setup: Effect.gen(function* () {
            (yield* Commands.spawns(Hero, Place.Scale)).spawn(
              Hero,
              Place.Scale
            );
          }),
        });
        const app = yield* App.make(App.define({ plugins: [Bare] }));
        const world = yield* app.read(World);
        const [hero] = yield* heroesOf(app);
        expect([
          world.get(hero!, Place.Position),
          world.get(hero!, Place.Scale),
        ]).toEqual([
          { x: 0, y: 0, z: 0 },
          { x: 1, y: 1, z: 1 },
        ]);
        expect(
          (yield* app.read(Query.View(Query.all(Position)))).entities()
        ).toEqual([]);
      })
  );

  it.effect(
    "keeps what 32 bits round: a foot set on the ground stays on it, and a step too small for 32 bits still moves it",
    () =>
      Effect.gen(function* () {
        const GROUND = 0.7;
        const STEP = 1e-5;
        // Each tick, every hero and every rock steps along x and is set on
        // the ground: a hero of the transform, a rock of the module.
        const walk = (
          start: number,
          end: number,
          position: {
            readonly x: Float32Array | Float64Array;
            readonly y: Float32Array | Float64Array;
          }
        ) => {
          for (let i = start; i < end; i++) {
            position.x[i] = position.x[i]! + STEP;
            position.y[i] = GROUND;
          }
        };
        const Walk = System.tick("tf/Walk", function* () {
          (yield* Query.View(
            Heroes.pipe(Query.writes(Place.Position))
          )).eachChunk(walk);
          (yield* Query.View(
            Query.all(Position).pipe(Query.with(Rock), Query.writes(Position))
          )).eachChunk(walk);
        });
        const Start = Plugin.make("tf/Start", {
          setup: Effect.gen(function* () {
            const commands = yield* Commands.spawns(
              Hero,
              Place.Position,
              Rock,
              Position
            );
            commands.spawn(Hero, Place.Position.of({ x: 1000, y: 5, z: 0 }));
            commands.spawn(Rock, Position.of({ x: 1000, y: 5, z: 0 }));
          }),
        });
        const app = yield* App.make(
          App.define({ plugins: [Start], systems: [Walk] })
        );
        for (let i = 0; i < 100; i++) {
          yield* app.tick(1);
        }
        let x = 1000;
        for (let i = 0; i < 100; i++) {
          x += STEP;
        }
        const world = yield* app.read(World);
        const [hero] = yield* heroesOf(app);
        expect(world.get(hero!, Place.Position)).toEqual({
          x,
          y: GROUND,
          z: 0,
        });
        // The module's 32-bit floats keep the rock below the ground, and
        // where it started.
        const [rock] = (yield* app.read(
          Query.View(Query.all(Position).pipe(Query.with(Rock)))
        )).entities();
        const sunk = world.get(rock!, Position)!;
        expect(sunk.y).toBeLessThan(GROUND);
        expect(sunk.x).toBe(1000);
      })
  );

  it.effect("hashes, saves, loads and rewinds every bit of its numbers", () =>
    Effect.gen(function* () {
      // Each tick, every hero steps along x.
      const Step = System.tick("tf/Step", function* () {
        (yield* Query.View(Heroes.pipe(Query.writes(Place.Position)))).each(
          (position) => {
            position.x += 1e-5;
          }
        );
      });
      // A game whose hero is at x, each of its numbers one that 32 bits round.
      const placed = (x: number) =>
        App.define({
          plugins: [
            Plugin.make("tf/Placed", {
              setup: Effect.gen(function* () {
                (yield* Commands.spawns(
                  Hero,
                  Place.Position,
                  Place.Rotation,
                  Place.Scale
                )).spawn(
                  Hero,
                  Place.Position.of({ x, y: 0.7, z: 1000.00001 }),
                  Place.Rotation.of({ x: 0.1, y: 0.2, z: 0.3, w: 0.9 }),
                  Place.Scale.of({ x: 1.1, y: 1.3, z: 0.7 })
                );
              }),
            }),
          ],
          systems: [Step],
        });
      // What a reader of the game sees of its hero.
      const seen = (app: App.Any) =>
        Effect.gen(function* () {
          const world = yield* app.read(World);
          const [hero] = yield* heroesOf(app);
          return {
            hash: world.hash(),
            hero: [
              world.get(hero!, Place.Position),
              world.get(hero!, Place.Rotation),
              world.get(hero!, Place.Scale),
            ],
          };
        });
      const Game = placed(0.1);
      const app = yield* App.make(Game);
      yield* app.tick(1);
      yield* app.tick(1);
      const then = yield* seen(app);
      expect(then.hero).toEqual([
        { x: 0.1 + 1e-5 + 1e-5, y: 0.7, z: 1000.00001 },
        { x: 0.1, y: 0.2, z: 0.3, w: 0.9 },
        { x: 1.1, y: 1.3, z: 0.7 },
      ]);
      // Two places that 32 bits can't tell apart hash apart.
      const nearby = 0.1 + 2 ** -40;
      expect(Math.fround(nearby)).toBe(Math.fround(0.1));
      const other = yield* App.make(placed(nearby));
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
      expect(yield* seen(yield* App.make(Game, { save: read.value }))).toEqual(
        then
      );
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

  it.effect(
    "is drawn between two ticks by its own smooth, and where it landed when it teleports",
    () =>
      Effect.gen(function* () {
        // Each tick, every hero runs on, but one at 20, which teleports to
        // 500.
        const Run = System.tick("tf/Run", function* () {
          (yield* Query.View(
            Query.all(Place.Position, Place.Teleports).pipe(
              Query.with(Hero),
              Query.writes(Place.Position, Place.Teleports)
            )
          )).each((position, teleports) => {
            if (position.x === 20) {
              position.x = 500;
              teleports.count += 1;
            } else {
              position.x += 10;
            }
          });
        });
        const drawn: number[] = [];
        const Draw = System.frame("tf/Draw", function* () {
          const smooth = yield* Place.smooth;
          (yield* Query.View(Heroes)).each((position, entity) => {
            drawn.push(smooth.position(entity, position).x);
          });
        });
        const Start = Plugin.make("tf/Runner", {
          setup: Effect.gen(function* () {
            (yield* Commands.spawns(Hero, Place.Teleports)).spawn(
              Hero,
              Place.Teleports
            );
          }),
        });
        const app = yield* App.make(
          App.define({ plugins: [Start], systems: [Run, Draw] })
        );
        for (let i = 0; i < 4; i++) {
          yield* app.tick(1);
          yield* app.frame(0.5);
        }
        // Where it is the first frame it is seen, then halfway from where it
        // was a tick ago, but where it landed after the teleport.
        expect(drawn).toEqual([10, 15, 500, 505]);
      })
  );
});
