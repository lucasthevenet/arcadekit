import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { readSnapshot } from "../src/Ecs/index.ts";
import { Body, Rules, Score, wholeWorld } from "./wholeWorld.ts";

/** What a snapshot and the hashes hold of a world: a digest of the snapshot's bytes. */
const pinsOf = (world: ReturnType<typeof wholeWorld>["world"]) => ({
  saved: createHash("sha256").update(world.snapshot()).digest("hex"),
  hash: world.hash(),
  fullHash: world._fullHash(),
});

// The values are written out, so that a change to what a world saves or
// hashes of any part of it shows here.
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

  it("of the same world once a hash is cached and one table is written", () => {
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
});
