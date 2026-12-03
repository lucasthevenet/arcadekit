import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { kept } from "../../../tooling/build/saves.ts";
import { readSnapshot } from "../src/Ecs/index.ts";
import { Migrate, Plugin, Save } from "../src/index.ts";
import { Kinds, Kit } from "./kitGame.ts";

const [Rules] = Kit.plugins;
const Laws = Plugin.make("kit/Laws", {
  version: 1,
  migrations: [
    Migrate.step(0, (save) => {
      save.mapField(Kinds, "small", (small: number) => small - 1);
    }),
  ],
}).pipe(Migrate.was(Rules.name));
/** The kit's game as a load reads it, its own plugin renamed, with a step from its version 0. */
const Renamed = {
  version: Kit.version,
  migrations: Kit.migrations,
  plugins: [...Rules.plugins, Laws],
};

const smallIn = (world: Uint8Array) =>
  readSnapshot(world).tables.find(({ components }) =>
    components.includes(Kinds.name)
  )?.columns[Kinds.name]?.["small"];

describe("each save of the kit's game that a build wrote, into a game that renamed its plugin with `Migrate.was`", () => {
  for (const { name, bytes } of kept(new URL("saves/", import.meta.url))) {
    it.effect(
      `${name} runs the plugin's step from the version it saved, and lists the plugin under its name now`,
      () =>
        Effect.gen(function* () {
          const save = yield* Save.decode(bytes);
          const fitted = yield* Save.fit(Renamed, save);
          expect(smallIn((yield* Save.fit(Kit, save)).save.world)).toEqual(
            Uint8Array.of(200)
          );
          expect(smallIn(fitted.save.world)).toEqual(Uint8Array.of(199));
          expect(fitted.save.plugins?.[Laws.name]).toBe(1);
          expect(Object.keys(fitted.save.plugins ?? {})).not.toContain(
            Rules.name
          );
        })
    );
  }
});
