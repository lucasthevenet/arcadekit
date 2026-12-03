import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { kept } from "../../../tooling/build/saves.ts";
import { readSnapshot } from "../src/Ecs/index.ts";
import { Migrate, Plugin, Save } from "../src/index.ts";
import { Kinds, Kit } from "./kitGame.ts";

const LISTED_UNDER_THE_OLD_NAME = ["0.7.0-2026-12-03.2.save"];

const [Rules] = Kit.plugins;
const LawsUnnamed = Plugin.make("kit/Laws", {
  version: 1,
  migrations: [
    Migrate.step(0, [
      Migrate.to(Kinds, { map: { small: (small: number) => small - 1 } }),
    ]),
  ],
});
const Laws = LawsUnnamed.pipe(Migrate.was(Rules.name));
const gameWith = (plugin: Plugin.Any) => ({
  version: Kit.version,
  migrations: Kit.migrations,
  plugins: [...Rules.plugins, plugin],
});

const smallIn = (world: Uint8Array) =>
  readSnapshot(world).tables.find(({ components }) =>
    components.includes(Kinds.name)
  )?.columns[Kinds.name]?.["small"];

describe("each save of the kit's game that a build wrote, into a game that renamed its plugin", () => {
  for (const { name, bytes } of kept(new URL("saves/", import.meta.url))) {
    const listed = LISTED_UNDER_THE_OLD_NAME.includes(name);
    it.effect(
      listed
        ? `${name} lists the plugin under the name it had, which only \`Migrate.was\` finds, and runs its step from the version listed there`
        : `${name} lists no plugins, and runs the plugin's step from version 0, with or without \`Migrate.was\``,
      () =>
        Effect.gen(function* () {
          const save = yield* Save.decode(bytes);
          expect(save.plugins).toEqual(
            listed ? expect.objectContaining({ [Rules.name]: 0 }) : undefined
          );
          expect(smallIn((yield* Save.fit(Kit, save)).save.world)).toEqual(
            Uint8Array.of(200)
          );
          const fitted = yield* Save.fit(gameWith(Laws), save);
          expect(smallIn(fitted.save.world)).toEqual(Uint8Array.of(199));
          expect(fitted.save.plugins?.[Laws.name]).toBe(1);
          expect(Object.keys(fitted.save.plugins ?? {})).not.toContain(
            Rules.name
          );
          const unnamed = yield* Save.fit(gameWith(LawsUnnamed), save);
          expect(smallIn(unnamed.save.world)).toEqual(
            Uint8Array.of(listed ? 200 : 199)
          );
        })
    );
  }
});
