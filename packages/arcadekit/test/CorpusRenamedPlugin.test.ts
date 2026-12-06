/// <reference types="node" />
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { kept } from "../../../tooling/build/saves.ts";
import { Migrate, Plugin, Save } from "../src/index.ts";
import { Kit } from "./kitGame.ts";

const saves = kept(new URL("saves/", import.meta.url));

const [Rules] = Kit.plugins;
const ran: number[] = [];
const Laws = Plugin.make("kit/Laws", {
  version: Rules.version + 1,
  migrations: Array.from({ length: Rules.version + 1 }, (_, from) =>
    Migrate.step(from, [
      Migrate.edit(() => {
        ran.push(from);
      }),
    ])
  ),
});

const Renamed = {
  plugins: [...Rules.plugins, Laws],
  version: Kit.version + 1,
  migrations: [
    ...Kit.migrations,
    Migrate.step(Kit.version, [Migrate.rename(Laws, Rules.name)]),
  ],
};
const Unrenamed = {
  ...Renamed,
  migrations: [...Kit.migrations, Migrate.step(Kit.version, [])],
};

const stepsFrom = (version: number | undefined) =>
  version === undefined
    ? []
    : Array.from(
        { length: Laws.version - version },
        (_, step) => version + step
      );

const loaded = (game: typeof Renamed, save: Save.Save) =>
  Effect.map(Save.fit(game, save), ({ save: { plugins } }) => ({
    steps: ran.splice(0),
    plugins,
  }));

describe("the saves of the kit's game that builds wrote", () => {
  it.effect("list the game's plugin by its name, one of them at least", () =>
    Effect.gen(function* () {
      const listing = [];
      for (const { name, bytes } of saves) {
        const { plugins } = yield* Save.decode(bytes);
        if (plugins !== undefined && Object.hasOwn(plugins, Rules.name)) {
          listing.push(name);
        }
      }
      expect(listing).not.toEqual([]);
    })
  );

  for (const { name, bytes } of saves) {
    it.effect(
      `${name}, into a game whose step renames the plugin, runs the plugin's steps from the version it lists under the name it had, or from 0 when it lists no plugins`,
      () =>
        Effect.gen(function* () {
          const save = yield* Save.decode(bytes);
          const listed =
            save.plugins === undefined ? 0 : save.plugins[Rules.name];
          const renamed = yield* loaded(Renamed, save);
          expect(renamed.steps).toEqual(stepsFrom(listed));
          expect(renamed.plugins?.[Laws.name]).toBe(Laws.version);
          expect(Object.keys(renamed.plugins ?? {})).not.toContain(Rules.name);
          expect((yield* loaded(Unrenamed, save)).steps).toEqual(
            stepsFrom(save.plugins === undefined ? 0 : undefined)
          );
        })
    );
  }
});
