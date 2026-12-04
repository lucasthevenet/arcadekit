import { describe, expect, it } from "@effect/vitest";
import { App, Resource, Save } from "arcadekit";
import { Effect, Layer, Random } from "effect";

import { keepWhenWriting, kept } from "../../../tooling/build/saves.ts";
import { Demo, Launch, Thaw } from "./game.ts";
import { Gravity } from "./physics/index.ts";
import * as Sketch from "./sketch/index.ts";

const Game = App.define({ plugins: [Demo] });
const runs = Layer.merge(
  Resource.layer(Gravity, -20),
  Layer.succeed(Sketch.Note, { frames: 0, highest: 0 })
);

const SAVES = new URL("saves/", import.meta.url);
const saves = kept(SAVES);

const CHANGES_ON_LOAD: Readonly<Record<string, readonly Save.Change[]>> = {
  "0.7.0-2026-12-03.2.save": [],
  "0.7.0-2026-12-03.save": [],
  "0.7.0-2026-12-04.2.save": [],
  "0.7.0-2026-12-04.save": [],
};

/** The newest save of the corpus: the one the demo as it is writes. */
const NEWEST = "0.7.0-2026-12-04.2.save";

const played = Effect.gen(function* () {
  // Given no seed and made under a seed of Effect's Random, which the app
  // draws the token of its saves' ids and the game's seed from: every run
  // takes the same bytes.
  const app = yield* App.make(Game).pipe(Random.withSeed("demo"));
  for (let tick = 0; tick < 60; tick++) {
    if (tick === 30) {
      yield* app.enqueue(Thaw);
    }
    yield* app.tick(1 / 60);
  }
  yield* app.enqueue(Launch, { speed: 30 });
  return yield* Save.make(app);
});

describe("each save of the demo that a build wrote", () => {
  it("is listed with what a load of it changes", () => {
    expect(saves.map(({ name }) => name)).toEqual(
      Object.keys(CHANGES_ON_LOAD).toSorted()
    );
  });

  for (const { name, bytes } of saves) {
    it.effect(`${name} loads, fitted as it says, and plays on`, () =>
      Effect.gen(function* () {
        const save = yield* Save.decode(bytes);
        const fitted = yield* Save.fit(Game, save);
        expect(fitted.changes).toEqual(CHANGES_ON_LOAD[name]);
        const app = yield* App.make(Game, { save });
        for (let tick = 0; tick < 3; tick++) {
          yield* app.tick(1 / 60);
        }
      }).pipe(Effect.provide(runs))
    );
  }
});

it.effect(
  "a save of the demo as it is fits it with no change, and is the save `bun run saves` writes",
  () =>
    Effect.gen(function* () {
      const save = yield* played;
      const fitted = yield* Save.fit(Game, save);
      expect(fitted.changes).toEqual([]);
      expect(fitted.save).toBe(save);
      const bytes = Save.encode(save);
      expect(yield* Save.decode(bytes)).toEqual(save);
      // Played again, the same bytes: a second run of `bun run saves` writes
      // nothing.
      expect(Save.encode(yield* played)).toEqual(bytes);
      keepWhenWriting(SAVES, bytes);
      // A game that saves otherwise fails here, once `bun run saves` has
      // written its save, until NEWEST names that save.
      expect(saves.find(({ name }) => name === NEWEST)?.bytes).toEqual(bytes);
    }).pipe(Effect.provide(runs))
);
