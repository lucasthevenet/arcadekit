import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { vi } from "vitest";

import * as hash from "../src/Ecs/hash.ts";
import {
  App,
  Commands,
  Component,
  Field,
  Plugin,
  Save,
  Seed,
  World,
} from "../src/index.ts";

// A spy in place of each function the hash module exports. A spy sees each
// call from outside the module, and none that one function of the module
// makes of another.
vi.mock(import("../src/Ecs/hash.ts"), async (real) =>
  Object.fromEntries(
    Object.entries(await real()).map(([name, value]) => [
      name,
      typeof value === "function" ? vi.fn(value) : value,
    ])
  )
);

const spies = Object.values(hash).filter((value) => vi.isMockFunction(value));

const Dot = Component.define("cost/Dot", { x: Field.f64, y: Field.f64 });
const Dots = Plugin.make("cost/Dots", {
  setup: Effect.map(Commands.spawns(Dot), (commands) => {
    for (let i = 0; i < 2000; i++) {
      commands.spawn(Dot.of({ x: i, y: -i }));
    }
  }),
});

it.effect("taking a save hashes none of its bytes", () =>
  Effect.gen(function* () {
    expect(spies.length).toBe(
      Object.values(hash).filter((value) => typeof value === "function").length
    );
    const app = yield* App.make(App.define({ plugins: [Dots] }), {
      hashEvery: 0,
    }).pipe(Seed.withSeed(0));
    yield* app.tick(1 / 60);
    const world = yield* app.read(World);
    for (const spy of spies) {
      spy.mockClear();
    }
    const save = yield* Save.make(app);
    expect(save.world.length).toBeGreaterThan(2000 * 16);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
    }
    // The spies are in place: hashing the world is seen.
    world.hash();
    expect(spies.some((spy) => spy.mock.calls.length > 0)).toBe(true);
  })
);
