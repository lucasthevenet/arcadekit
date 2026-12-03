import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";

import { World as EcsWorld, readSnapshot } from "../src/Ecs/index.ts";
import type { ComponentDef, SnapshotContents } from "../src/Ecs/index.ts";
import {
  App,
  Commands,
  Component,
  Field,
  Migrate,
  Plugin,
  Query,
  Save,
  World,
} from "../src/index.ts";

/** A save of a world that holds one entity of a component, of a version of the game. */
const savedWith = (
  version: number,
  component: ComponentDef,
  values: Record<string, number>
): Save.Save => {
  const world = new EcsWorld();
  world.spawn(component.of(values));
  return { version, world: world.snapshot() };
};

/** The names of the components a save holds, with the names of their fields. */
const namesIn = (save: Save.Save) =>
  readSnapshot(save.world).components.map(
    ({ name, fields }) =>
      `${name}: ${fields.map((field) => field.name).join(", ")}`
  );

/**
 * Renames a field of a table component, in a save's world, to a name its
 * definition no longer has, which `Migrate.rename` doesn't take.
 */
const renameByHand =
  (component: string, from: string, to: string) =>
  (world: SnapshotContents): void => {
    const listed = world.components.find((each) => each.name === component)!;
    listed.fields.find((field) => field.name === from)!.name = to;
    for (const table of world.tables) {
      const columns = table.columns[component];
      if (columns?.[from] !== undefined) {
        columns[to] = columns[from];
        delete columns[from];
      }
    }
  };

/** A save of an app started fresh. */
const saveOf = <E>(made: Effect.Effect<App.Any, E>) =>
  Effect.flatMap(made, (app) => Effect.orDie(Save.make(app)));

/** A field of each entity that has a component, in the order of the values. */
const valuesOf = (
  app: Pick<App.Any, "read">,
  component: ComponentDef,
  field: string
) =>
  Effect.gen(function* () {
    const world = yield* app.read(World);
    return (yield* app.read(Query.View(Query.all(component))))
      .entities()
      .map((entity) => world.get(entity, component)?.[field])
      .toSorted((a, b) => Number(a) - Number(b));
  });

/** Version 0: hit points are `rn/Hp`. */
const version0 = () => {
  const Hp = Component.define("rn/Hp", { points: Field.f32 });
  return App.define({
    plugins: [
      Plugin.make("rn/Game", {
        setup: Effect.map(Commands.spawns(Hp), (commands) => {
          commands.spawn(Hp.of({ points: 3 }));
          commands.spawn(Hp.of({ points: 5 }));
        }),
      }),
    ],
  });
};

/** Version 1: hit points are `rn/Health`, which a save of version 0 holds as `rn/Hp`. */
const version1 = () => {
  const Health = Component.define("rn/Health", { points: Field.f32 });
  return App.define({
    version: 1,
    migrations: [Migrate.step(0, [Migrate.rename(Health, "rn/Hp")])],
    plugins: [
      Plugin.make("rn/Game", {
        setup: Effect.map(Commands.spawns(Health), (commands) => {
          commands.spawn(Health.of({ points: 7 }));
        }),
      }),
    ],
  });
};

/**
 * Version 2: hit points count tenths, and `rn/Hp` is a shield, a component
 * new to the game under the name hit points had in version 0.
 */
const version2 = () => {
  const Health = Component.define("rn/Health", { points: Field.f32 });
  const Hp = Component.define("rn/Hp", { shield: Field.u8 });
  const game = App.define({
    version: 2,
    migrations: [
      Migrate.step(0, [Migrate.rename(Health, "rn/Hp")]),
      Migrate.step(1, [
        Migrate.to(Health, {
          map: { points: (points: number) => points * 10 },
        }),
      ]),
    ],
    plugins: [
      Plugin.make("rn/Game", {
        setup: Effect.map(Commands.spawns(Health, Hp), (commands) => {
          commands.spawn(Health.of({ points: 90 }), Hp.of({ shield: 2 }));
        }),
      }),
    ],
  });
  return { game, Health, Hp };
};

describe("a name a game used again", () => {
  it.effect(
    "loads the saves of each version, the old name renamed and the new one the new component's",
    () =>
      Effect.gen(function* () {
        const saves = [
          yield* saveOf(App.make(version0())),
          yield* saveOf(App.make(version1())),
        ];
        // Of two definitions of a name, a load finds the last.
        const { game, Health, Hp } = version2();
        saves.push(yield* saveOf(App.make(game)));
        expect(saves.map((save) => save.version)).toEqual([0, 1, 2]);
        const loaded = [];
        for (const save of saves) {
          const fitted = Save.fit(game, save);
          if (Exit.isFailure(fitted)) {
            throw new Error(`the save of version ${save.version} was refused`);
          }
          expect(fitted.value.save.version).toBe(2);
          expect(fitted.value.changes).toEqual([]);
          const app = yield* App.make(game, { save });
          loaded.push({
            points: yield* valuesOf(app, Health, "points"),
            shields: yield* valuesOf(app, Hp, "shield"),
          });
        }
        expect(loaded).toEqual([
          { points: [30, 50], shields: [] },
          { points: [70], shields: [] },
          { points: [90], shields: [2] },
        ]);
      })
  );

  it.effect(
    "renames a component renamed in two versions by the step of each, the later finding nothing in a save the earlier renamed",
    () =>
      Effect.gen(function* () {
        const saves = [
          savedWith(0, Component.define("rn/Vim", { points: Field.f32 }), {
            points: 1,
          }),
          savedWith(1, Component.define("rn/Verve", { points: Field.f32 }), {
            points: 2,
          }),
        ];
        const Vigor = Component.define("rn/Vigor", { points: Field.f32 });
        const migrations = [
          Migrate.step(0, [Migrate.rename(Vigor, "rn/Vim")]),
          Migrate.step(1, [Migrate.rename(Vigor, "rn/Verve")]),
        ];
        for (const save of saves) {
          expect(namesIn(yield* Migrate.migrate(save, 2, migrations))).toEqual([
            "rn/Vigor: points",
          ]);
        }
      })
  );

  it.effect(
    "refuses a save whose field a later step renames again, unless the earlier step renames it to the name it had then by hand",
    () =>
      Effect.gen(function* () {
        const old = savedWith(
          0,
          Component.define("rn/Pep", { hp: Field.f32 }),
          {
            hp: 1,
          }
        );
        const Pep = Component.define("rn/Pep", { pts: Field.f32 });
        const later = Migrate.step(1, [Migrate.rename(Pep, { pts: "points" })]);
        const refused = yield* Effect.flip(
          Migrate.migrate(old, 2, [
            Migrate.step(0, [Migrate.rename(Pep, { pts: "hp" })]),
            later,
          ])
        );
        expect(refused.problem).toBe("migration failed");
        expect(refused.message).toBe(
          'The migration of the game from version 1 to version 2 failed: "rn/Pep" has no field named "points" in the save. It has: pts.'
        );
        const byHand = yield* Migrate.migrate(old, 2, [
          Migrate.step(0, [
            Migrate.edit(renameByHand("rn/Pep", "hp", "points")),
          ]),
          later,
        ]);
        expect(namesIn(byHand)).toEqual(["rn/Pep: pts"]);
      })
  );
});
