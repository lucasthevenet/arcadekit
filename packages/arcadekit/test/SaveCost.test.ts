import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { vi } from "vitest";

import * as hash from "../src/Ecs/hash.ts";
import { App, Commands, Component, Field, Plugin, Save } from "../src/index.ts";

// Each fold of a word into a hash, wherever the kit hashes.
vi.mock(import("../src/Ecs/hash.ts"), async (real) => {
  const { add, finish, ...rest } = await real();
  return {
    ...rest,
    add: vi.fn<typeof add>(add),
    finish: vi.fn<typeof finish>(finish),
  };
});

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
    const app = yield* App.make(App.define({ plugins: [Dots] }), {
      hashEvery: 0,
    });
    yield* app.tick(1 / 60);
    vi.mocked(hash.add).mockClear();
    vi.mocked(hash.finish).mockClear();
    const save = yield* Save.make(app);
    expect(save.world.length).toBeGreaterThan(2000 * 16);
    expect(hash.add).not.toHaveBeenCalled();
    expect(hash.finish).not.toHaveBeenCalled();
  })
);
