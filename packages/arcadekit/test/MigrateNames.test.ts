import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";

import {
  World as EcsWorld,
  readSnapshot,
  writeSnapshot,
} from "../src/Ecs/index.ts";
import type {
  ComponentDef,
  ComponentInput,
  SnapshotContents,
} from "../src/Ecs/index.ts";
import {
  App,
  Commands,
  Component,
  Field,
  Migrate,
  Plugin,
  Query,
  Save,
  State,
  World,
} from "../src/index.ts";

/** A save of a world that holds an entity of each list of components, of a version of the game. */
const savedWith = (
  version: number,
  ...entities: readonly (readonly ComponentInput[])[]
): Save.Save => {
  const world = new EcsWorld();
  for (const components of entities) {
    world.spawn(...components);
  }
  return { version, world: world.snapshot() };
};

/** The values a save's tables hold of each component, by its name and its fields' names. */
const heldIn = (save: Save.Save) => {
  const world = readSnapshot(save.world);
  return Object.fromEntries(
    world.components.map(({ name, fields }) => [
      name,
      Object.fromEntries(
        fields.map((field) => [
          field.name,
          world.tables.flatMap((table) => [
            ...(table.columns[name]?.[field.name] ?? []),
          ]),
        ])
      ),
    ])
  );
};

/** Where a save holds a state: its value, the value it is going to, and the tags of its values. */
const stateIn = (save: Save.Save, state: string) => {
  const world = readSnapshot(save.world);
  const { columns } = world.singletons.find(
    (single) => single.component === state
  )!;
  return {
    value: columns["value"]?.[0],
    next: columns["next"]?.[0],
    tags: world.components
      .map(({ name }) => name)
      .filter((name) => name.startsWith(`${state}.Scoped.`)),
  };
};

/** The message a migration of a save of version 0 by one step is refused with. */
const refusedBy = (save: Save.Save, moves: readonly Migrate.Move[]) =>
  Effect.map(
    Effect.flip(Migrate.migrate(save, 1, [Migrate.step(0, moves)])),
    (refused) => refused.message
  );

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
          savedWith(0, [
            Component.define("rn/Vim", { points: Field.f32 }).of({ points: 1 }),
          ]),
          savedWith(1, [
            Component.define("rn/Verve", { points: Field.f32 }).of({
              points: 2,
            }),
          ]),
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
        const old = savedWith(0, [
          Component.define("rn/Pep", { hp: Field.f32 }).of({ hp: 1 }),
        ]);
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

describe("the renames of one step", () => {
  const OldA = Component.define("sw/A", { a: Field.u8 });
  const OldB = Component.define("sw/B", { b: Field.u8 });
  const A = Component.define("sw/A", { b: Field.u8 });
  const B = Component.define("sw/B", { a: Field.u8 });
  const Pair = Component.define("sw/Pair", { x: Field.u8, y: Field.u8 });

  it.effect(
    "swap the names of two definitions, and refuse a name the save still holds after the others moved away",
    () =>
      Effect.gen(function* () {
        const old = savedWith(0, [OldA.of({ a: 1 })], [OldB.of({ b: 2 })]);
        const swapped = yield* Migrate.migrate(old, 1, [
          Migrate.step(0, [
            Migrate.rename(A, "sw/B"),
            Migrate.rename(B, "sw/A"),
          ]),
        ]);
        expect(heldIn(swapped)).toEqual({
          "sw/A": { b: [2] },
          "sw/B": { a: [1] },
        });
        expect(yield* refusedBy(old, [Migrate.rename(A, "sw/B")])).toBe(
          'The migration of the game from version 0 to version 1 failed: The save already holds a component named "sw/A".'
        );
      })
  );

  it.effect(
    "swap the names of two fields, in one move or in two, and refuse a name the save still holds",
    () =>
      Effect.gen(function* () {
        const old = savedWith(0, [Pair.of({ x: 1, y: 2 })]);
        for (const moves of [
          [Migrate.rename(Pair, { x: "y", y: "x" })],
          [Migrate.rename(Pair, { x: "y" }), Migrate.rename(Pair, { y: "x" })],
        ]) {
          const swapped = yield* Migrate.migrate(old, 1, [
            Migrate.step(0, moves),
          ]);
          expect(heldIn(swapped)).toEqual({ "sw/Pair": { x: [2], y: [1] } });
        }
        expect(yield* refusedBy(old, [Migrate.rename(Pair, { x: "y" })])).toBe(
          'The migration of the game from version 0 to version 1 failed: "sw/Pair" already has a field named "x".'
        );
      })
  );

  it.effect(
    "swap the names of two values of a state, and refuse a value the save still holds",
    () =>
      Effect.gen(function* () {
        const Light = State.define("sw/Light", ["off", "red", "green"]);
        const played = yield* App.make(
          App.define({
            plugins: [
              Plugin.make("sw/Lights", {
                setup: Effect.gen(function* () {
                  const red = State.scoped(Light, "red");
                  (yield* Commands.spawns(red)).spawn(red);
                  (yield* State.Setter(Light)).set("red");
                }),
              }),
            ],
          })
        );
        yield* played.tick(1);
        const saved = yield* Effect.orDie(Save.make(played));
        // At "red", and going to "green".
        const world = readSnapshot(saved.world);
        world.singletons.find(
          (single) => single.component === "sw/Light"
        )!.columns["next"] = ["green"];
        const old = { ...saved, world: writeSnapshot(world) };
        const swapped = yield* Migrate.migrate(old, 1, [
          Migrate.step(0, [
            Migrate.rename(Light, { red: "green", green: "red" }),
          ]),
        ]);
        expect(stateIn(swapped, "sw/Light")).toEqual({
          value: "green",
          next: "red",
          tags: ["sw/Light.Scoped.green"],
        });
        expect(
          yield* refusedBy(old, [Migrate.rename(Light, { red: "green" })])
        ).toBe(
          'The migration of the game from version 0 to version 1 failed: The save already holds the value "red" of the state "sw/Light": the state is at it or going to it, or an entity is scoped to it.'
        );
      })
  );
});
