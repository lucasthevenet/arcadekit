import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { kept } from "../../../tooling/build/saves.ts";
import { readSnapshot } from "../src/Ecs/index.ts";
import { Component, Field, Migrate, Save } from "../src/index.ts";
import { Kinds, Kit } from "./kitGame.ts";

// A world that has not met `kit/Kinds` loads it by the definition made last
// with its name, this copy, so the copy stays out of Corpus.test.ts.
const { single: _single, ...others } = Kinds.schema;
Component.define("kit/Kinds", {
  ...others,
  share: Field.f64.pipe(Migrate.was("single")),
});

describe("each save of the kit's game that a build wrote, into a game that renamed a field with `Migrate.was`", () => {
  for (const { name, bytes } of kept(new URL("saves/", import.meta.url))) {
    it.effect(
      `${name} loads with the field renamed, widened and put last, its value kept`,
      () =>
        Effect.gen(function* () {
          const fitted = yield* Save.fit(Kit, yield* Save.decode(bytes));
          expect(
            fitted.changes.filter(
              (change) =>
                "component" in change && change.component === "kit/Kinds"
            )
          ).toEqual([
            {
              _tag: "FieldRenamed",
              component: "kit/Kinds",
              from: "single",
              to: "share",
            },
            {
              _tag: "FieldWidened",
              component: "kit/Kinds",
              field: "share",
              from: "f32",
              to: "f64",
            },
            { _tag: "FieldsReordered", component: "kit/Kinds" },
          ]);
          const kinds = readSnapshot(fitted.save.world).tables.find((table) =>
            table.components.includes("kit/Kinds")
          )?.columns["kit/Kinds"];
          expect(kinds?.["share"]).toEqual(Float64Array.of(0.5));
          expect(kinds?.["single"]).toBeUndefined();
        })
    );
  }
});
