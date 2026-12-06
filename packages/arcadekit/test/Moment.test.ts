/// <reference types="node" />
import { createHash } from "node:crypto";

import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  Component,
  World as EcsWorld,
  Field,
  readSnapshot,
} from "../src/Ecs/index.ts";
import { App, Query, Seed, Singleton, System, Timeline } from "../src/index.ts";
import {
  Aura,
  Body,
  Chilled,
  Marked,
  Rules,
  Score,
  Sheet,
  lessTransient,
  sheetOf,
  wholeWorld,
} from "./wholeWorld.ts";

/** What a world saves and hashes: a digest of its snapshot's bytes, its hash and its full hash. */
const pinsOf = (world: EcsWorld) => ({
  saved: createHash("sha256").update(world.snapshot()).digest("hex"),
  hash: world.hash(),
  fullHash: world._fullHash(),
});

const bits = { word: Field.u32, single: Field.f32, double: Field.f64 };
const Bits = Component.define("nan/Bits", bits);
const SparseBits = Component.define("nan/SparseBits", bits, {
  storage: "sparse",
});

/**
 * A world of numbers a hash could take for others: a `u32` of 4,294,967,295,
 * whose bits are a NaN's as a 32-bit float, and NaN in an `f32` and an `f64`,
 * of a live entity in a table and in a sparse set.
 */
const nanWorld = () => {
  const world = new EcsWorld({ seed: 5 });
  const value = { word: 4_294_967_295, single: Number.NaN, double: Number.NaN };
  world.spawn(Bits.of({ word: 1, single: 1.5, double: 2.5 }));
  const entity = world.spawn(Bits.of(value), SparseBits.of(value));
  return { world, entity };
};

// The values are written out, so that a change to what a world saves or
// hashes of a table, a sparse set, a singleton, the ids to come or the random
// state shows here. `AppStores.test.ts` holds the same of the stores.
describe("what a world saves and hashes", () => {
  it("of a field of every kind, in tables, sparse sets and singletons", () => {
    const { world } = wholeWorld();
    // The world holds what the pins are of.
    const held = readSnapshot(world.snapshot());
    expect(held.tables.map((table) => table.entities.length)).toEqual([
      1, 3, 4, 3, 0,
    ]);
    expect(held.freed.length).toBeGreaterThan(0);
    expect(held.sparse.map((set) => set.component)).toEqual([
      "ww/Aura",
      "ww/Chilled",
      "ww/Orbits",
    ]);
    expect(held.singletons.map((single) => single.component)).toEqual([
      Score.component.name,
    ]);
    expect(world.holds(Rules)).toBe(false);
    expect(pinsOf(world)).toEqual({
      saved: "ef0ad52cdfa409610923afd3142f3b7eafcba459426e9c4db0e3cd7e9a3a7b27",
      hash: 2_787_208_232,
      fullHash: 2_787_208_232,
    });
  });

  it("of the same world once a hash is cached, a table is written and an entity despawned", () => {
    const { auras, sheets, world } = wholeWorld();
    world.hash();
    world.set(sheets[0]!, Body, { x: -0, y: Number.NaN });
    world.despawn(auras[1]!);
    expect(pinsOf(world)).toEqual({
      saved: "551a079cd2178f56293ebc8f7d0f2820d50725a21b8cb7d911a38e0dc0363a96",
      hash: 1_101_135_198,
      fullHash: 1_101_135_198,
    });
  });

  it("of a u32 whose bits are a NaN's as a 32-bit float, and an f32 and an f64 that are NaN, in a table and a sparse set", () => {
    const { entity, world } = nanWorld();
    // The world holds what the pins are of.
    for (const def of [Bits, SparseBits]) {
      expect(world.get(entity, def)).toEqual({
        word: 4_294_967_295,
        single: Number.NaN,
        double: Number.NaN,
      });
    }
    // Taken on 1821e1d, before the table of field kinds.
    expect(pinsOf(world)).toEqual({
      saved: "cb5a3065d4826c346a17ae8a4320d8af874da68ec537ffc208ccda2312f741b4",
      hash: 3_404_757_410,
      fullHash: 3_404_757_410,
    });
  });
});

type Whole = ReturnType<typeof wholeWorld>;

/** A change query of the world's own reader, which looks at what moved. */
const Moved = Query.all(Body).pipe(Query.changed(Body));

const looks = ({ world }: Whole): number => {
  world.reader = "ww/watcher";
  let seen = 0;
  world.view(Moved).each(() => {
    seen++;
  });
  return seen;
};

/**
 * The world plays on: a table gains a row, entities are spawned and
 * despawned, a table, a sparse set and a singleton are written, a sparse set
 * loses a member, a singleton only read until now is written, a random
 * number is drawn, and a change query looks.
 */
const playOn = (whole: Whole): number => {
  const { auras, hub, sheets, world } = whole;
  world.spawn(Sheet.of(sheetOf(9, hub)), Body.of({ x: 9, y: 9 }));
  world.despawn(sheets[0]!);
  world.set(sheets[2]!, Sheet, {
    single: 42,
    note: "written",
    heights: new Float32Array([7, 7, 7]),
    handle: { id: 42 },
  });
  world.remove(auras[0]!, Chilled);
  world.set(auras[2]!, Aura, { double: 99, handle: { id: 99 } });
  world.spawn(Marked);
  Object.assign(world.singleton(Score), { signed: 77, handle: { id: 77 } });
  world.singleton(Rules).speed = 5;
  world.random.next();
  return looks(whole);
};

/** What `_fullHash`, `snapshot` and `contents` give of a world now. */
const readNow = (whole: Whole) => ({
  fullHash: whole.world._fullHash(),
  saved: whole.world.snapshot(),
  contents: whole.world.contents(),
});

describe("a moment the world has left", () => {
  it("gives the hash, the snapshot and the contents the world had when it captured it, less transient fields, and the world plays on as one that read nothing", () => {
    const reading = wholeWorld();
    const twin = wholeWorld();
    const both = [reading, twin];
    for (const whole of both) {
      looks(whole);
    }
    // An earlier moment, which the later shares what did not change with.
    const earlier = both.map(({ world }) => world._capture());
    const atEarlier = readNow(reading);
    for (const { sheets, world } of both) {
      world.set(sheets[3]!, Body, { x: -1 });
    }
    const atMoment = readNow(reading);
    const moments = both.map(({ world }) => world._capture());
    const looked = both.map(playOn);
    expect(looked[0]).toBeGreaterThan(0);
    expect(reading.world._fullHash()).not.toBe(atMoment.fullHash);

    const { world } = reading;
    for (const [moment, then] of [
      [moments[0]!, atMoment],
      [earlier[0]!, atEarlier],
    ] as const) {
      expect(world._hashAt(moment)).toBe(then.fullHash);
      expect(world._snapshotAt(moment)).toEqual(then.saved);
      expect(world._contentsAt(moment)).toEqual(lessTransient(then.contents));
    }

    // The world is where it was, and goes on as the one that read nothing.
    expect(readNow(reading)).toEqual(readNow(twin));
    expect(world.hash()).toBe(twin.world.hash());
    for (let turn = 0; turn < 3; turn++) {
      expect(looks(reading)).toBe(looks(twin));
      world.spawn(Body.of({ x: turn, y: world.random.next() }));
      twin.world.spawn(Body.of({ x: turn, y: twin.world.random.next() }));
      expect(world.hash()).toBe(twin.world.hash());
      expect(readNow(reading)).toEqual(readNow(twin));
    }
  });

  it("leaves a transient field out of its contents, which the world shows as it is", () => {
    const { auras, sheets, world } = wholeWorld();
    const moment = world._capture();
    const handleOf = (
      contents: ReturnType<typeof world.contents>,
      name: string,
      of?: unknown
    ) =>
      of === undefined
        ? (contents.singletons[name] as Record<string, unknown>)
        : (contents.entities.find((entity) => entity.id === of)!.components[
            name
          ] as Record<string, unknown>);
    const live = world.contents();
    const past = world._contentsAt(moment);
    for (const [name, of] of [
      [Sheet.name, sheets[0]],
      [Aura.name, auras[0]],
      [Score.component.name, undefined],
    ] as const) {
      expect(handleOf(live, name, of)).toHaveProperty("handle");
      expect(handleOf(past, name, of)).not.toHaveProperty("handle");
      expect(handleOf(past, name, of)).toHaveProperty("note");
    }
  });

  it("is read by no world but the one that captured it", () => {
    const { world } = wholeWorld();
    const moment = wholeWorld().world._capture();
    expect(() => world._hashAt(moment)).toThrow(
      "World._hashAt() was given a moment that this world did not capture."
    );
    expect(() => world._snapshotAt(moment)).toThrow(/did not capture/);
    expect(() => world._contentsAt(moment)).toThrow(/did not capture/);
  });
});

/**
 * Runs `body` while `Int32Array` and `Uint16Array` are kinds of themselves
 * that count each array made of them, by `new` and by a copy, `slice`,
 * which makes one of the kind of the array it copies. `body` is given the
 * count so far.
 */
const counting = <A, E, R>(
  body: (made: () => number) => Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> => {
  let made = 0;
  const real = {
    Int32Array: globalThis.Int32Array,
    Uint16Array: globalThis.Uint16Array,
  };
  class Int32 extends real.Int32Array {
    constructor(length: number) {
      super(length);
      made++;
    }
  }
  class Uint16 extends real.Uint16Array {
    constructor(length: number) {
      super(length);
      made++;
    }
  }
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      Object.assign(globalThis, { Int32Array: Int32, Uint16Array: Uint16 });
    }),
    () => body(() => made),
    () =>
      Effect.sync(() => {
        Object.assign(globalThis, real);
      })
  );
};

describe("a moment's singleton", () => {
  // Its fields are of two kinds no other part of a capture, a rewind or a
  // read makes an array of, so the count is of the singleton's columns
  // alone: the world's two, made before the count starts, and a moment's.
  const Clock = Component.singleton(
    "moment/Clock",
    { ticks: Field.i32, lives: Field.u16 },
    { ticks: 0, lives: 3 }
  );

  it.effect(
    "is made into columns by the first read of a moment that holds it, once, and by no capture or rewind",
    () =>
      counting((made) =>
        Effect.sync(() => {
          const world = new EcsWorld({ seed: 3 });
          world.singleton(Clock).ticks = 1;
          const before = made();
          const first = world._capture();
          world.singleton(Clock).ticks = 2;
          const second = world._capture();
          // Not written since: the same row as the moment before.
          const third = world._capture();
          world.singleton(Clock).lives = 2;
          world._rewind(first, []);
          world._rewind(third, []);
          expect(made() - before).toBe(0);

          // The first read makes its two columns, and the others read them.
          const hash = world._hashAt(second);
          expect(made() - before).toBe(2);
          const saved = world._snapshotAt(second);
          const contents = world._contentsAt(second);
          expect(world._hashAt(third)).toBe(hash);
          expect(world._snapshotAt(third)).toEqual(saved);
          expect(world._contentsAt(third)).toEqual(contents);
          expect(made() - before).toBe(2);
          expect(contents.singletons[Clock.component.name]).toEqual({
            ticks: 2,
            lives: 3,
          });
        })
      )
  );

  it.effect(
    "is made into columns by the first Timeline.contents of a moment, once, and by no Timeline.capture",
    () => {
      const Ticks = Singleton.define(
        "moment/Ticks",
        { ticks: Field.i32 },
        { ticks: 0 }
      );
      const Count = System.tick("moment/Count", function* () {
        (yield* Singleton.Write(Ticks)).ticks++;
      });
      return counting((made) =>
        Effect.gen(function* () {
          const app = yield* App.make(App.define({ systems: [Count] })).pipe(
            Seed.withSeed(0)
          );
          yield* app.tick(1 / 60);
          const before = made();
          const moment = yield* Timeline.capture(app);
          yield* app.tick(1 / 60);
          expect(made() - before).toBe(0);
          const first = Timeline.contents(moment);
          expect(made() - before).toBe(1);
          expect(Timeline.contents(moment)).toEqual(first);
          expect(made() - before).toBe(1);
          expect(first.singletons[Ticks.component.name]).toEqual({ ticks: 1 });
        })
      );
    }
  );

  it("puts back a field of every kind, and reads as it did after the rewind and after a write to the world's Field.array", () => {
    const whole = wholeWorld();
    const { followers, hub, world } = whole;
    const atMoment = readNow(whole);
    const moment = world._capture();
    const readMoment = () => ({
      hash: world._hashAt(moment),
      saved: world._snapshotAt(moment),
      contents: world._contentsAt(moment),
    });
    const then = readMoment();
    expect(then).toEqual({
      hash: atMoment.fullHash,
      saved: atMoment.saved,
      contents: lessTransient(atMoment.contents),
    });

    Object.assign(world.singleton(Score), sheetOf(8, hub));
    world._rewind(moment, []);
    // Back as it was, less the transient field, which takes the
    // singleton's initial value.
    const back = readNow(whole);
    expect(back.fullHash).toBe(atMoment.fullHash);
    expect(back.saved).toEqual(atMoment.saved);
    expect(lessTransient(back.contents)).toEqual(
      lessTransient(atMoment.contents)
    );
    expect(world.singleton(Score)).toMatchObject({
      ...sheetOf(7, followers[0]),
      handle: sheetOf(0, undefined).handle,
    });
    expect(readMoment()).toEqual(then);

    // A Field.array is written where it is: the moment holds a copy.
    world.singleton(Score, { writes: true }).heights[0] = 99;
    world.singleton(Score, { writes: true }).counts[1] = 1;
    expect(world.singleton(Score).heights[0]).toBe(99);
    expect(readMoment()).toEqual(then);
  });
});
