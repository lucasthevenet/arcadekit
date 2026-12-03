import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { kept } from "../../../tooling/build/saves.ts";
import { readSnapshot } from "../src/Ecs/index.ts";
import { Component, Migrate, Save } from "../src/index.ts";
import { Kinds, Kit } from "./kitGame.ts";

// A world that has not met `kit/Kinds` loads it as this, the definition made
// last that had its name, so the rename stays out of Corpus.test.ts.
Component.define("kit/Sorts", Kinds.schema).pipe(Migrate.was("kit/Kinds"));

/** The values a snapshot's table holds of a component, by field. */
const columnsOf = (world: Uint8Array, component: string) =>
  readSnapshot(world).tables.find((table) =>
    table.components.includes(component)
  )?.columns[component];

describe("each save of the kit's game that a build wrote, into a game that renamed a component with `Migrate.was`", () => {
  for (const { name, bytes } of kept(new URL("saves/", import.meta.url))) {
    it.effect(`${name} loads with the component renamed, its data kept`, () =>
      Effect.gen(function* () {
        const save = yield* Save.decode(bytes);
        const fitted = yield* Save.fit(Kit, save);
        expect(
          fitted.changes.filter(
            (change) =>
              change._tag === "ComponentRenamed" ||
              ("component" in change &&
                ["kit/Kinds", "kit/Sorts"].includes(change.component))
          )
        ).toEqual([
          { _tag: "ComponentRenamed", from: "kit/Kinds", to: "kit/Sorts" },
        ]);
        const sorts = columnsOf(fitted.save.world, "kit/Sorts");
        expect(sorts).toBeDefined();
        expect(sorts).toEqual(columnsOf(save.world, "kit/Kinds"));
        expect(columnsOf(fitted.save.world, "kit/Kinds")).toBeUndefined();
      })
    );
  }
});
