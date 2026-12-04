import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { Effect } from "effect";

import {
  App,
  Commands,
  Component,
  Exact,
  Field,
  Plugin,
  Query,
  Seed,
  System,
  Vec2,
  World,
} from "../src/index.ts";

// ECMAScript lets each engine round these its own way. This one rounds them a
// number up.
const inAnotherEngine = (): void => {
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
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Exact.sin and Exact.cos", () => {
  it("give the bits of fixed angles", () => {
    expect(Exact.sin(0)).toBe(0);
    expect(Object.is(Exact.sin(-0), -0)).toBe(true);
    expect(Exact.cos(0)).toBe(1);
    expect(Exact.sin(Math.PI / 6)).toBe(0.49999999999999994);
    expect(Exact.cos(Math.PI / 3)).toBe(0.5000000000000001);
    expect(Exact.sin(Math.PI / 2)).toBe(1);
    expect(Exact.cos(Math.PI / 2)).toBe(6.123233995736766e-17);
    expect(Exact.sin(Math.PI)).toBe(1.2246467991473532e-16);
    expect(Exact.cos(Math.PI)).toBe(-1);
    expect(Exact.sin(Infinity)).toBeNaN();
    expect(Exact.cos(-Infinity)).toBeNaN();
    expect(Exact.sin(Number.NaN)).toBeNaN();
  });

  it("give the bits of V8's Math.sin and Math.cos below 2^20 π/2, which Node runs on", () => {
    const angles: number[] = [];
    for (let i = 0; i < 100_000; i++) {
      angles.push(-1000 + i * 0.020_000_3);
    }
    // Next to every quarter turn, where a sine or a cosine is near 0.
    for (let quarters = -2000; quarters <= 2000; quarters++) {
      const at = (quarters * Math.PI) / 2;
      angles.push(at, at * (1 + Number.EPSILON), at * (1 - Number.EPSILON));
    }
    const off = angles.filter(
      (angle) =>
        !Object.is(Exact.sin(angle), Math.sin(angle)) ||
        !Object.is(Exact.cos(angle), Math.cos(angle))
    );
    expect(off).toEqual([]);
  });

  it("are within a rounding of the angle far around the circle", () => {
    for (const angle of [3.3e6, -1e7, 123_456_789.123, 1e12, -5e14]) {
      const sin = Exact.sin(angle);
      const cos = Exact.cos(angle);
      expect(Math.abs(sin - Math.sin(angle))).toBeLessThanOrEqual(
        Math.abs(angle) * Number.EPSILON
      );
      expect(Math.abs(cos - Math.cos(angle))).toBeLessThanOrEqual(
        Math.abs(angle) * Number.EPSILON
      );
      expect(sin * sin + cos * cos).toBeCloseTo(1, 15);
    }
  });
});

describe("Exact.hypot", () => {
  it("is the length of a vector, as Vec2.length is", () => {
    expect(Exact.hypot(3, 4)).toBe(5);
    expect(Exact.hypot(-5, 12)).toBe(13);
    expect(Exact.hypot(0, 0)).toBe(0);
    expect(Exact.hypot(1e200, 0)).toBe(1e200);
    expect(Exact.hypot(3e-200, 4e-200)).toBe(Vec2.length(3e-200, 4e-200));
    expect(Exact.hypot(Number.NaN, 1)).toBeNaN();
  });
});

describe("Exact.powInt", () => {
  it("raises a number to a whole power", () => {
    expect(Exact.powInt(2, 10)).toBe(1024);
    expect(Exact.powInt(2, -3)).toBe(0.125);
    expect(Exact.powInt(-3, 3)).toBe(-27);
    expect(Exact.powInt(0.5, 8)).toBe(0.00390625);
    expect(Exact.powInt(10, -2)).toBe(0.01);
    expect(Exact.powInt(7, 1)).toBe(7);
    expect(Exact.powInt(0, -1)).toBe(Infinity);
    // As `**` does: anything to the power of 0 is 1, NaN among them.
    expect(Exact.powInt(Number.NaN, 0)).toBe(1);
    expect(Exact.powInt(0, 0)).toBe(1);
  });

  it("is NaN for an exponent that is not a whole number", () => {
    expect(Exact.powInt(2, 0.5)).toBeNaN();
    expect(Exact.powInt(2, Infinity)).toBeNaN();
    expect(Exact.powInt(2, Number.NaN)).toBeNaN();
  });

  it("is within a few roundings of **", () => {
    const bases = [0.5, 0.9, 1.1, 1.0001, 3, 7.25, 10, -2.5, Math.PI, Math.E];
    for (const base of bases) {
      for (let exponent = -40; exponent <= 40; exponent++) {
        const near = base ** exponent;
        expect(
          Math.abs(Exact.powInt(base, exponent) - near),
          `${base} ** ${exponent}`
        ).toBeLessThanOrEqual(Math.abs(near) * 8 * Number.EPSILON);
      }
    }
  });
});

describe("a tick that turns with Exact", () => {
  const Orbit = Component.define("ex/Orbit", {
    angle: Field.f64,
    radius: Field.f64,
  });
  const Spot = Component.define("ex/Spot", { x: Field.f64, y: Field.f64 });
  const orbiting = Query.all(Spot, Orbit).pipe(Query.writes(Spot, Orbit));
  const turnWith = (
    sin: (x: number) => number,
    cos: (x: number) => number,
    hypot: (x: number, y: number) => number
  ) =>
    System.tick("ex/Turn", function* () {
      (yield* Query.View(orbiting)).each((spot, orbit) => {
        orbit.angle += 0.37;
        orbit.radius = hypot(orbit.radius, 0.1);
        spot.x = orbit.radius * cos(orbit.angle);
        spot.y = orbit.radius * sin(orbit.angle);
      });
    });
  const hashAfter = (system: ReturnType<typeof turnWith>) =>
    Effect.gen(function* () {
      const app = yield* App.make(
        App.define({
          plugins: [
            Plugin.make("ex/Orbits", {
              setup: Effect.gen(function* () {
                const commands = yield* Commands.spawns(Spot, Orbit);
                for (let i = 0; i < 16; i++) {
                  commands.spawn(Spot, Orbit.of({ angle: i, radius: 1 + i }));
                }
              }),
            }),
          ],
          systems: [system],
        })
      ).pipe(Seed.withSeed(0));
      for (let tick = 0; tick < 120; tick++) {
        yield* app.tick(1 / 60);
      }
      return (yield* app.read(World)).hash();
    });

  it.effect(
    "ends on the same world in an engine that rounds Math.sin, Math.cos and Math.hypot another way",
    () =>
      Effect.gen(function* () {
        const exact = turnWith(Exact.sin, Exact.cos, Exact.hypot);
        const approximated = turnWith(
          (x) => Math.sin(x),
          (x) => Math.cos(x),
          (x, y) => Math.hypot(x, y)
        );
        const here = yield* hashAfter(exact);
        const hereApproximated = yield* hashAfter(approximated);
        inAnotherEngine();
        expect(yield* hashAfter(exact)).toBe(here);
        // The same rules with Math's own end on another world there.
        expect(yield* hashAfter(approximated)).not.toBe(hereApproximated);
      })
  );
});
