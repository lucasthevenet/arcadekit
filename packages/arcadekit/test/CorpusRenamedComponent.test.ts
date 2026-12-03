import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { kept } from "../../../tooling/build/saves.ts";
import { readSnapshot } from "../src/Ecs/index.ts";
import { Component, Migrate, Save } from "../src/index.ts";
import { Kinds, Kit } from "./kitGame.ts";

const Sorts = Component.define("kit/Sorts", Kinds.schema).pipe(
  Migrate.was(Kinds.name)
);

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
                [Kinds.name, Sorts.name].some(
                  (name) => name === change.component
                ))
          )
        ).toEqual([
          { _tag: "ComponentRenamed", from: Kinds.name, to: Sorts.name },
        ]);
        const sorts = columnsOf(fitted.save.world, Sorts.name);
        expect(sorts).toBeDefined();
        expect(sorts).toEqual(columnsOf(save.world, Kinds.name));
        expect(columnsOf(fitted.save.world, Kinds.name)).toBeUndefined();
      })
    );
  }
});
