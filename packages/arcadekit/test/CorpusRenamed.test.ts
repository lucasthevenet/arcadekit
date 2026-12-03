import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { kept } from "../../../tooling/build/saves.ts";
import { readSnapshot } from "../src/Ecs/index.ts";
import { Component, Field, Grid, Save, Timer } from "../src/index.ts";
import { Kit } from "./kitGame.ts";

// A load finds a component by the definition the program made last with its
// name, so this copy of `kit/Kinds` is what the kit's game loads here, and
// it is in a file of its own, apart from Corpus.test.ts.
Component.define(
  "kit/Kinds",
  {
    small: Field.u8,
    mid: Field.u16,
    count: Field.u32,
    signed: Field.i32,
    share: Field.f64,
    double: Field.f64,
    flag: Field.bool,
    triple: Field.array(Field.f32, 3),
    target: Field.entity,
    names: Field.json<readonly string[]>([]),
    big: Field.schema(Schema.BigInt, 0n),
    floor: Grid.tiles(2, 2),
    wait: Timer.field,
    handle: Field.transient<string>(),
  },
  { was: { share: "single" } }
);

describe("each save of the kit's game that a build wrote, into a game that renamed a field with `was`", () => {
  for (const { name, bytes } of kept(new URL("saves/", import.meta.url))) {
    it.effect(
      `${name} loads with the field renamed and widened, its value kept`,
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
