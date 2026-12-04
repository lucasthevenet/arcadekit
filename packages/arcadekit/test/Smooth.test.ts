import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  App,
  Commands,
  Component,
  Field,
  Plugin,
  Query,
  Seed,
  Smooth,
  System,
} from "../src/index.ts";

const Charge = Component.define("sm/Charge", { level: Field.f32 });

const Facing = Component.define("sm/Facing", {
  angle: Field.f32,
  lean: Field.f32,
});
const SmoothFacing = Smooth.of(Facing, { angle: "arc" });

describe("Smooth.of", () => {
  it.effect(
    "draws a component of the game's own between its last two ticks",
    () =>
      Effect.gen(function* () {
        const Fill = System.tick("sm/Fill", function* () {
          (yield* Query.View(
            Query.all(Charge).pipe(Query.writes(Charge))
          )).each((charge) => {
            charge.level += 10;
          });
        });
        const Empty = Plugin.make("sm/Empty", {
          setup: Effect.gen(function* () {
            (yield* Commands.spawns(Charge)).spawn(Charge.of({ level: 0 }));
          }),
        });
        const drawn: number[] = [];
        const Draw = System.frame("sm/Draw", function* () {
          // Asked for anew in each frame, it reads the same store.
          const charge = yield* Smooth.of(Charge);
          (yield* Query.View(Query.all(Charge))).each((value, entity) => {
            drawn.push(charge.value(entity, value).level);
          });
        });
        const app = yield* App.make(
          App.define({ plugins: [Empty], systems: [Fill, Draw] })
        ).pipe(Seed.withSeed(0));
        yield* app.frame(1);
        yield* app.tick(1);
        yield* app.frame(0.5);
        // No tick since: between the same two values.
        yield* app.frame(0.75);
        expect(drawn).toEqual([0, 5, 7.5]);
      })
  );

  it.effect(
    'turns a field given "arc" the shorter way round, and blends every other linearly, for a run of rows as for one entity',
    () =>
      Effect.gen(function* () {
        const Turn = System.tick("sm/Turn", function* () {
          (yield* Query.View(
            Query.all(Facing).pipe(Query.writes(Facing))
          )).each((facing) => {
            facing.angle = -facing.angle;
            facing.lean = -facing.lean;
          });
        });
        const Place = Plugin.make("sm/Place", {
          setup: Effect.gen(function* () {
            const commands = yield* Commands.spawns(Facing);
            commands.spawn(Facing.of({ angle: 3, lean: 3 }));
            commands.spawn(Facing.of({ angle: 1, lean: 1 }));
          }),
        });
        const columns: { angle: number; lean: number }[] = [];
        const Columns = System.frame("sm/Columns", function* () {
          const facing = yield* SmoothFacing;
          (yield* Query.View(Query.all(Facing))).eachChunk(
            (start, end, values, entities) => {
              const out = facing.values(start, end, values, entities);
              for (let i = start; i < end; i++) {
                columns.push({ angle: out.angle[i]!, lean: out.lean[i]! });
              }
            }
          );
        });
        const one: { angle: number; lean: number }[] = [];
        const One = System.frame("sm/One", function* () {
          const facing = yield* Smooth.of(Facing, { angle: "arc" });
          (yield* Query.View(Query.all(Facing))).each((value, entity) => {
            one.push(facing.value(entity, value));
          });
        });
        const app = yield* App.make(
          App.define({ plugins: [Place], systems: [Turn, Columns, One] })
        ).pipe(Seed.withSeed(0));
        yield* app.frame(1);
        yield* app.tick(1);
        columns.length = 0;
        one.length = 0;
        yield* app.frame(0.5);
        // From 3 to -3 the short way is through pi, and the long way, which
        // a field blended linearly takes, through 0. From 1 to -1 both go
        // through 0.
        expect(columns).toHaveLength(2);
        expect(columns[0]!.angle).toBeCloseTo(Math.PI, 5);
        expect(columns[0]!.lean).toBe(0);
        expect(columns[1]).toEqual({ angle: 0, lean: 0 });
        // A second reader of the frame blends the same two values.
        expect(one).toEqual(columns);
      })
  );

  it("is read by a frame system alone, of a component whose every field is a number", () => {
    const Lit = Component.define("sm/Lit", { on: Field.bool });
    const Held = Component.define("sm/Held", { by: Field.entity });
    const drawn = System.frame("sm/Drawn", function* () {
      yield* Smooth.of(Charge);
      // @ts-expect-error true or false is no number to blend
      yield* Smooth.of(Lit);
      // @ts-expect-error nor is an entity
      yield* Smooth.of(Held);
      // @ts-expect-error a blend names a field of the component
      yield* Smooth.of(Charge, { angle: "arc" });
    });
    System.tick(
      "sm/Ticked",
      // @ts-expect-error a tick reads the world, not how a frame draws it
      function* () {
        yield* Smooth.of(Charge);
      }
    );
    expect(drawn.stage).toBe("frame");
  });
});
