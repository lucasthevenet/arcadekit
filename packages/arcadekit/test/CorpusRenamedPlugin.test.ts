import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { kept } from "../../../tooling/build/saves.ts";
import { readSnapshot } from "../src/Ecs/index.ts";
import { Migrate, Plugin, Save } from "../src/index.ts";
import { Kinds, Kit } from "./kitGame.ts";

const saves = kept(new URL("saves/", import.meta.url));

const LISTED_UNDER_THE_OLD_NAME = ["0.7.0-2026-12-03.2.save"];

const [Rules] = Kit.plugins;
const Laws = Plugin.make("kit/Laws", {
  version: 1,
  migrations: [
    Migrate.step(0, [
      Migrate.to(Kinds, { map: { small: (small: number) => small - 1 } }),
    ]),
  ],
});

/** The kit's game a version on, whose step from the version before renames its plugin. */
const Renamed = {
  plugins: [...Rules.plugins, Laws],
  version: Kit.version + 1,
  migrations: [
    ...Kit.migrations,
    Migrate.step(Kit.version, [Migrate.rename(Laws, Rules.name)]),
  ],
};
/** The same game with a step that doesn't rename its plugin. */
const Unrenamed = {
  ...Renamed,
  migrations: [...Kit.migrations, Migrate.step(Kit.version, [])],
};

const smallIn = (save: Save.Save) =>
  readSnapshot(save.world).tables.find(({ components }) =>
    components.includes(Kinds.name)
  )?.columns[Kinds.name]?.["small"];

describe("each save of the kit's game that a build wrote, into a game whose step renames its plugin", () => {
  it.effect("lists the plugin under the name it had, or lists no plugins", () =>
    Effect.gen(function* () {
      const listed = [];
      for (const { name, bytes } of saves) {
        const { plugins } = yield* Save.decode(bytes);
        if (plugins !== undefined) {
          expect(plugins[Rules.name]).toBe(0);
          listed.push(name);
        }
      }
      expect(listed).toEqual(LISTED_UNDER_THE_OLD_NAME);
    })
  );

  for (const { name, bytes } of saves) {
    const listed = LISTED_UNDER_THE_OLD_NAME.includes(name);
    it.effect(
      listed
        ? `${name} runs the plugin's step from the version it lists under the name it had, which only the game's step reads it under`
        : `${name} runs the plugin's step from version 0, with or without the game's step that renames it`,
      () =>
        Effect.gen(function* () {
          const save = yield* Save.decode(bytes);
          expect(smallIn((yield* Save.fit(Kit, save)).save)).toEqual(
            Uint8Array.of(200)
          );
          const renamed = (yield* Save.fit(Renamed, save)).save;
          expect(smallIn(renamed)).toEqual(Uint8Array.of(199));
          expect(renamed.plugins?.[Laws.name]).toBe(1);
          expect(Object.keys(renamed.plugins ?? {})).not.toContain(Rules.name);
          expect(smallIn((yield* Save.fit(Unrenamed, save)).save)).toEqual(
            Uint8Array.of(listed ? 200 : 199)
          );
        })
    );
  }
});
