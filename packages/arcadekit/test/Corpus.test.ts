import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { keepWhenWriting, kept } from "../../../tooling/build/saves.ts";
import { App, Save } from "../src/index.ts";
import { Kit, played } from "./kitGame.ts";

const SAVES = new URL("saves/", import.meta.url);
const saves = kept(SAVES);

const widenedToF64 = (component: string, field: string): Save.Change => ({
  _tag: "FieldWidened",
  component,
  field,
  from: "f32",
  to: "f64",
});

const CHANGES_ON_LOAD: Readonly<Record<string, readonly Save.Change[]>> = {
  "0.7.0-2026-12-01.save": [
    widenedToF64("arcadekit/Transform2d.Position", "x"),
    widenedToF64("arcadekit/Transform2d.Position", "y"),
    widenedToF64("arcadekit/Transform3d.Position", "x"),
    widenedToF64("arcadekit/Transform3d.Position", "y"),
    widenedToF64("arcadekit/Transform3d.Position", "z"),
  ],
  "0.7.0-2026-12-03.2.save": [],
  "0.7.0-2026-12-03.save": [],
  "0.7.0-2026-12-04.2.save": [],
  "0.7.0-2026-12-04.save": [],
};

/** The newest save of the corpus: the one the kit's game as it is writes. */
const NEWEST = "0.7.0-2026-12-04.2.save";

describe("each save of the kit's game that a build wrote", () => {
  it("is listed with what a load of it changes", () => {
    expect(saves.map(({ name }) => name)).toEqual(
      Object.keys(CHANGES_ON_LOAD).toSorted()
    );
  });

  for (const { name, bytes } of saves) {
    it.effect(`${name} loads, fitted as it says, and plays on`, () =>
      Effect.gen(function* () {
        const save = yield* Save.decode(bytes);
        const fitted = yield* Save.fit(Kit, save);
        expect(fitted.changes).toEqual(CHANGES_ON_LOAD[name]);
        const app = yield* App.make(Kit, { save });
        for (let tick = 0; tick < 3; tick++) {
          yield* app.tick(1 / 60);
        }
      })
    );
  }
});

it.effect(
  "a save of the kit's game as it is fits it with no change, and is the save `bun run saves` writes",
  () =>
    Effect.gen(function* () {
      const save = yield* played;
      const fitted = yield* Save.fit(Kit, save);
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
    })
);
