import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";

import {
  World as EcsWorld,
  readSnapshot,
  writeSnapshot,
} from "../src/Ecs/index.ts";
import type { ComponentDef, ComponentInput } from "../src/Ecs/index.ts";
import {
  Action,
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

const refusedBy = (save: Save.Save, moves: readonly Migrate.Move[]) =>
  Effect.map(
    Effect.flip(Migrate.migrate(save, 1, [Migrate.step(0, moves)])),
    (refused) => refused.message
  );

const saveOf = <E>(made: Effect.Effect<App.Any, E>) =>
  Effect.flatMap(made, (app) => Effect.orDie(Save.make(app)));

const listing = (
  version: number,
  plugins: Readonly<Record<string, number>>
): Save.Save => ({ ...savedWith(version), plugins });

const recording = (ran: string[], who: string, version: number) =>
  Array.from({ length: version }, (_, from) =>
    Migrate.step(from, [
      Migrate.edit(() => {
        ran.push(`${who} ${from}`);
      }),
    ])
  );

/** The steps of plugins that a load of the save ran, and the plugins the save lists after it. */
const loadedBy = (
  ran: string[],
  game: Parameters<typeof Save.fit>[0],
  save: Save.Save
) =>
  Effect.map(Save.fit(game, save), ({ save: { plugins } }) => {
    const steps = [...ran];
    ran.length = 0;
    return { steps, plugins };
  });

/**
 * Expects a load of the save to run the steps of plugins that a load of the
 * save migrated first to each version of the game from its own runs, and
 * returns what `loadedBy` gives for the save.
 */
const expectEachWay = (
  ran: string[],
  game: Parameters<typeof Save.fit>[0],
  save: Save.Save
) =>
  Effect.gen(function* () {
    const alone = yield* loadedBy(ran, game, save);
    for (let to = save.version; to <= game.version; to++) {
      const migrated = yield* Migrate.migrate(save, to, game.migrations);
      const { steps } = yield* loadedBy(ran, game, migrated);
      expect({ to, steps }).toEqual({ to, steps: alone.steps });
    }
    return alone;
  });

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
    "renames a component renamed in two versions from the name it had to the name of each version",
    () =>
      Effect.gen(function* () {
        const Vim = Component.define("rn/Vim", { points: Field.f32 });
        const Verve = Component.define("rn/Verve", { points: Field.f32 });
        const Vigor = Component.define("rn/Vigor", { points: Field.f32 });
        const migrations = [
          Migrate.step(0, [Migrate.rename(Vigor, "rn/Vim")]),
          Migrate.step(1, [Migrate.rename(Vigor, "rn/Verve")]),
        ];
        const old = savedWith(0, [Vim.of({ points: 1 })]);
        expect(heldIn(yield* Migrate.migrate(old, 1, migrations))).toEqual({
          "rn/Verve": { points: [1] },
        });
        expect(heldIn(yield* Migrate.migrate(old, 2, migrations))).toEqual({
          "rn/Vigor": { points: [1] },
        });
        const newer = savedWith(1, [Verve.of({ points: 2 })]);
        expect(heldIn(yield* Migrate.migrate(newer, 2, migrations))).toEqual({
          "rn/Vigor": { points: [2] },
        });
      })
  );

  it.effect(
    "renames a field renamed in two versions from the name it had to the name of each version",
    () =>
      Effect.gen(function* () {
        const Pep0 = Component.define("rn/Pep", { hp: Field.f32 });
        const Pep1 = Component.define("rn/Pep", { points: Field.f32 });
        const Pep = Component.define("rn/Pep", { pts: Field.f32 });
        const migrations = [
          Migrate.step(0, [Migrate.rename(Pep, { pts: "hp" })]),
          Migrate.step(1, [Migrate.rename(Pep, { pts: "points" })]),
        ];
        const old = savedWith(0, [Pep0.of({ hp: 1 })]);
        expect(heldIn(yield* Migrate.migrate(old, 1, migrations))).toEqual({
          "rn/Pep": { points: [1] },
        });
        expect(heldIn(yield* Migrate.migrate(old, 2, migrations))).toEqual({
          "rn/Pep": { pts: [1] },
        });
        const newer = savedWith(1, [Pep1.of({ points: 2 })]);
        expect(heldIn(yield* Migrate.migrate(newer, 2, migrations))).toEqual({
          "rn/Pep": { pts: [2] },
        });
      })
  );

  it.effect(
    "changes a definition in a step before the one that renames it, under the name it had then",
    () =>
      Effect.gen(function* () {
        const Hp = Component.define("vn/Hp", { points: Field.f32 });
        const Health = Component.define("vn/Health", { points: Field.f32 });
        const migrations = [
          Migrate.step(0, [
            Migrate.to(Health, {
              map: { points: (points: number) => points / 2 },
            }),
          ]),
          Migrate.step(1, [Migrate.rename(Health, "vn/Hp")]),
        ];
        const old = savedWith(0, [Hp.of({ points: 8 })]);
        expect(heldIn(yield* Migrate.migrate(old, 2, migrations))).toEqual({
          "vn/Health": { points: [4] },
        });
      })
  );

  it.effect(
    "changes a field in a step before the one that renames it again, under the name it had then, and adds fields where the game has them",
    () =>
      Effect.gen(function* () {
        const Zest0 = Component.define("vn/Zest", { hp: Field.u8 });
        const Zest = Component.define("vn/Zest", {
          max: Field.u8,
          pts: Field.f32,
          lit: Field.bool,
        });
        const migrations = [
          Migrate.step(0, [
            Migrate.rename(Zest, { pts: "hp" }),
            Migrate.to(Zest, {
              insert: { max: 9, lit: true },
              map: { pts: (hp: number) => hp * 10 },
            }),
          ]),
          Migrate.step(1, [Migrate.rename(Zest, { pts: "points", lit: "on" })]),
        ];
        const old = savedWith(0, [Zest0.of({ hp: 4 })]);
        expect(
          readSnapshot((yield* Migrate.migrate(old, 1, migrations)).world)
            .components
        ).toEqual([
          {
            name: "vn/Zest",
            storage: "table",
            fields: [
              { name: "max", kind: "u8" },
              { name: "points", kind: "f32" },
              { name: "on", kind: "u8" },
            ],
          },
        ]);
        const fitted = yield* Save.fit(
          App.define({ version: 2, migrations }),
          old
        );
        expect(heldIn(fitted.save)).toEqual({
          "vn/Zest": { max: [9], pts: [40], lit: [1] },
        });
        expect(fitted.changes).toEqual([]);
      })
  );

  it.effect(
    "changes a field under the name another field has now, by its own kind",
    () =>
      Effect.gen(function* () {
        const Pos0 = Component.define("vn/Pos", { y: Field.f32 });
        const Spot = Component.define("vn/Pos", { y: Field.u8, x: Field.f32 });
        const Lit = Component.define("vn/Pos", { y: Field.bool, x: Field.f32 });
        const games = [
          {
            migrations: [
              Migrate.step(0, [
                Migrate.to(Spot, { map: { x: (y: number) => y / 2 } }),
              ]),
              Migrate.step(1, [
                Migrate.rename(Spot, { x: "y" }),
                Migrate.to(Spot, { insert: { y: 0 } }),
              ]),
            ],
          },
          {
            migrations: [
              Migrate.step(0, [
                Migrate.to(Lit, { map: { x: (y: number) => y / 2 } }),
              ]),
              Migrate.step(1, [
                Migrate.rename(Lit, { x: "y" }),
                Migrate.to(Lit, { insert: { y: false } }),
              ]),
            ],
          },
        ];
        for (const { migrations } of games) {
          const game = App.define({ version: 2, migrations });
          for (const old of [1000, 8]) {
            const fitted = yield* Save.fit(
              game,
              savedWith(0, [Pos0.of({ y: old })])
            );
            expect(fitted.changes).toEqual([]);
            expect(readSnapshot(fitted.save.world).components).toEqual([
              {
                name: "vn/Pos",
                storage: "table",
                fields: [
                  { name: "y", kind: "u8" },
                  { name: "x", kind: "f32" },
                ],
              },
            ]);
            expect(heldIn(fitted.save)).toEqual({
              "vn/Pos": { y: [0], x: [old / 2] },
            });
          }
        }
      })
  );

  it.effect(
    "names a definition and a field by their names now when a step refuses a value, whatever a later step renames them from",
    () =>
      Effect.gen(function* () {
        const failed = (save: Save.Save, migrations: Migrate.Migration[]) =>
          Effect.map(
            Effect.flip(Migrate.migrate(save, 2, migrations)),
            (refused) => refused.message
          );
        const Count = Component.define("vn/Count", { n: Field.u8 });
        const Old = Component.define("vn/Old", { m: Field.u8 });
        expect(
          yield* failed(savedWith(0, [Old.of({ m: 1 })]), [
            Migrate.step(0, [Migrate.to(Count, { map: { n: () => 300 } })]),
            Migrate.step(1, [
              Migrate.rename(Count, "vn/Old"),
              Migrate.rename(Count, { n: "m" }),
            ]),
          ])
        ).toBe(
          'The migration of the game from version 0 to version 1 failed: The u8 field "n" of "vn/Count" cannot hold 300: it holds whole numbers from 0 to 255.'
        );
        const Heal = Action.define("vn/Heal", {
          payload: Schema.Struct({ amount: Schema.Int }),
        });
        const Mend = Action.define("vn/Mend", {
          payload: Schema.Struct({ by: Schema.Int }),
        });
        const app = yield* App.make(
          App.define({
            plugins: [
              Plugin.make("vn/Healing", {
                handlers: [Action.handler(Heal, function* () {})],
              }),
            ],
          })
        );
        yield* app.enqueue(Heal, { amount: 3 });
        expect(
          yield* failed(yield* Effect.orDie(Save.make(app)), [
            Migrate.step(0, [
              Migrate.to(Mend, { payload: () => ({ by: 1.5 }) }),
            ]),
            Migrate.step(1, [Migrate.rename(Mend, "vn/Heal")]),
          ])
        ).toMatch(
          /^The migration of the game from version 0 to version 1 failed: A payload of "vn\/Mend" is not one its schema takes/
        );
      })
  );

  it.effect(
    "names a definition and a field as the save holds them just after the step when the save refuses a move, a name written only in a later step",
    () =>
      Effect.gen(function* () {
        const failed = (save: Save.Save, migrations: Migrate.Migration[]) =>
          Effect.map(
            Effect.flip(Migrate.migrate(save, 2, migrations)),
            (refused) => refused.message
          );
        const Hp = Component.define("vn/Hp", { points: Field.f32 });
        const Vigor0 = Component.define("vn/Vigor", { points: Field.f32 });
        const Health = Component.define("vn/Health", { points: Field.f32 });
        expect(
          yield* failed(
            savedWith(0, [Hp.of({ points: 1 })], [Vigor0.of({ points: 2 })]),
            [
              Migrate.step(0, [Migrate.rename(Health, "vn/Hp")]),
              Migrate.step(1, [Migrate.rename(Health, "vn/Vigor")]),
            ]
          )
        ).toBe(
          'The migration of the game from version 0 to version 1 failed: The save already holds a component named "vn/Vigor".'
        );
        const Pep0 = Component.define("vn/Pep", {
          hp: Field.f32,
          points: Field.f32,
        });
        const Pep = Component.define("vn/Pep", { pts: Field.f32 });
        expect(
          yield* failed(savedWith(0, [Pep0.of({ hp: 1, points: 2 })]), [
            Migrate.step(0, [Migrate.rename(Pep, { pts: "hp" })]),
            Migrate.step(1, [Migrate.rename(Pep, { pts: "points" })]),
          ])
        ).toBe(
          'The migration of the game from version 0 to version 1 failed: "vn/Pep" already has a field named "points".'
        );
      })
  );

  it.effect(
    "renames a state's value renamed in two versions from the name it had to the name of each version",
    () =>
      Effect.gen(function* () {
        const Mood0 = State.define("vn/Mood", ["calm", "happy"]);
        const Mood = State.define("vn/Mood", ["calm", "glad"]);
        const Moody = App.define({
          plugins: [
            Plugin.make("vn/Moody", {
              setup: Effect.gen(function* () {
                const happy = State.scoped(Mood0, "happy");
                (yield* Commands.spawns(happy)).spawn(happy);
                (yield* State.Setter(Mood0)).set("happy");
              }),
            }),
          ],
        });
        const played = yield* App.make(Moody);
        yield* played.tick(1);
        const old = yield* Effect.orDie(Save.make(played));
        expect(stateIn(old, "vn/Mood")).toEqual({
          value: "happy",
          next: null,
          tags: ["vn/Mood.Scoped.happy"],
        });
        const migrations = [
          Migrate.step(0, [Migrate.rename(Mood, { glad: "happy" })]),
          Migrate.step(1, [Migrate.rename(Mood, { glad: "joyful" })]),
        ];
        expect(
          stateIn(yield* Migrate.migrate(old, 1, migrations), "vn/Mood")
        ).toEqual({
          value: "joyful",
          next: null,
          tags: ["vn/Mood.Scoped.joyful"],
        });
        const app = yield* App.make(App.define({ version: 2, migrations }), {
          save: old,
        });
        expect((yield* app.read(State.Reader(Mood))).value).toBe("glad");
        expect((yield* app.read(World)).entityCount).toBe(1);
      })
  );

  it.effect(
    "migrates a save to a version before the last with the names of that version, which the later steps go on from",
    () =>
      Effect.gen(function* () {
        const Bolt0 = Component.define("vn/Bolt", { len: Field.u8 });
        const Nail1 = Component.define("vn/Nail", { size: Field.u8 });
        const Pin = Component.define("vn/Pin", { mm: Field.u16 });
        const migrations = [
          Migrate.step(0, [
            Migrate.rename(Pin, "vn/Bolt"),
            Migrate.rename(Pin, { mm: "len" }),
          ]),
          Migrate.step(1, [
            Migrate.rename(Pin, "vn/Nail"),
            Migrate.rename(Pin, { mm: "size" }),
            Migrate.to(Pin, { map: { mm: (size: number) => size * 10 } }),
          ]),
        ];
        const old = savedWith(0, [Bolt0.of({ len: 3 })]);
        const middle = yield* Migrate.migrate(old, 1, migrations);
        expect(middle.version).toBe(1);
        expect(middle.world).toEqual(
          savedWith(1, [Nail1.of({ size: 3 })]).world
        );
        const last = yield* Migrate.migrate(middle, 2, migrations);
        expect(heldIn(last)).toEqual({ "vn/Pin": { mm: [30] } });
        expect(last.world).toEqual(
          (yield* Migrate.migrate(old, 2, migrations)).world
        );
      })
  );

  it.effect(
    "refuses a save migrated to a version before the last when a step after it is missing or renames a name from two, as a load of the game would",
    () =>
      Effect.gen(function* () {
        const Vim = Component.define("vn/Vim", { points: Field.f32 });
        const Vigor = Component.define("vn/Vigor", { points: Field.f32 });
        const old = savedWith(0, [Vim.of({ points: 1 })]);
        const first = Migrate.step(0, [Migrate.rename(Vigor, "vn/Vim")]);
        const refused = (
          save: Save.Save,
          migrations: readonly Migrate.Migration[]
        ) =>
          Effect.map(
            Effect.flip(Migrate.migrate(save, 1, migrations)),
            ({ problem, message }) => ({ problem, message })
          );
        const gap = [
          first,
          Migrate.step(2, [Migrate.rename(Vigor, "vn/Verve")]),
        ];
        expect(yield* refused(old, gap)).toEqual({
          problem: "no migration",
          message:
            "The save was written by version 0 of the game, and this is version 3. There is no migration from version 1 to version 2.",
        });
        expect(
          yield* Effect.flip(
            Save.fit(App.define({ version: 3, migrations: gap }), old)
          )
        ).toMatchObject({
          problem: "no migration",
          message:
            "The save was written by version 0 of the game, and this is version 3. There is no migration from version 1 to version 2.",
        });
        expect(
          yield* refused(old, [
            first,
            Migrate.step(1, [
              Migrate.rename(Vigor, "vn/Verve"),
              Migrate.rename(Vigor, "vn/Valor"),
            ]),
          ])
        ).toEqual({
          problem: "migration failed",
          message:
            'The migration of the game from version 1 to version 2 failed: It renames "vn/Vigor" from two names, "vn/Verve" and "vn/Valor".',
        });
        const at1 = savedWith(1, [Vim.of({ points: 2 })]);
        expect(yield* Migrate.migrate(at1, 1, gap)).toBe(at1);
      })
  );

  it.effect(
    "refuses a damaged save for its damage, before a step's refusal",
    () =>
      Effect.gen(function* () {
        const A = Component.define("vn/A", { n: Field.u8 });
        const refused = yield* Effect.flip(
          Migrate.migrate({ version: 0, world: new Uint8Array(40) }, 1, [
            Migrate.step(0, [
              Migrate.rename(A, "vn/X"),
              Migrate.rename(A, "vn/Y"),
            ]),
          ])
        );
        expect(refused.problem).toBe("not a snapshot");
      })
  );

  it.effect(
    "changes a plugin's definition in the plugin's step under the name it has before a step of the game renames it, and under its name now in a save the game's step has renamed",
    () =>
      Effect.gen(function* () {
        const Sprocket = Component.define("vn/Sprocket", { teeth: Field.u8 });
        const Cog = Component.define("vn/Cog", { teeth: Field.u8 });
        const Game = App.define({
          version: 1,
          migrations: [Migrate.step(0, [Migrate.rename(Cog, "vn/Sprocket")])],
          plugins: [
            Plugin.make("vn/Gear", {
              version: 1,
              migrations: [
                Migrate.step(0, [
                  Migrate.to(Cog, {
                    map: { teeth: (teeth: number) => teeth * 2 },
                  }),
                ]),
              ],
            }),
          ],
        });
        const plugins = { "vn/Gear": 0 };
        const old = savedWith(0, [Sprocket.of({ teeth: 5 })]);
        expect(
          heldIn((yield* Save.fit(Game, { ...old, plugins })).save)
        ).toEqual({ "vn/Cog": { teeth: [10] } });
        const renamed = savedWith(1, [Cog.of({ teeth: 6 })]);
        expect(
          heldIn((yield* Save.fit(Game, { ...renamed, plugins })).save)
        ).toEqual({ "vn/Cog": { teeth: [12] } });
      })
  );

  it.effect(
    "loads the saves of each version of a plugin's name, the old name the renamed plugin's and the new one the new plugin's",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const saves = [
          yield* saveOf(
            App.make(
              App.define({
                plugins: [Plugin.make("pn/Hangar", { version: 1 })],
              })
            )
          ),
        ];
        const Shipyard = Plugin.make("pn/Shipyard", {
          version: 2,
          migrations: recording(ran, "pn/Shipyard", 2),
        });
        const Hangar = Plugin.make("pn/Hangar", {
          version: 2,
          migrations: recording(ran, "pn/Hangar", 2),
        });
        const migrations = [
          Migrate.step(0, [Migrate.rename(Shipyard, "pn/Hangar")]),
        ];
        saves.push(
          yield* saveOf(
            App.make(
              App.define({
                plugins: [
                  Plugin.make("pn/Shipyard", { version: 1 }),
                  Plugin.make("pn/Hangar", {}),
                ],
                version: 1,
                migrations,
              })
            )
          )
        );
        expect(saves.map(({ version, plugins }) => [version, plugins])).toEqual(
          [
            [0, { "pn/Hangar": 1 }],
            [1, { "pn/Shipyard": 1, "pn/Hangar": 0 }],
          ]
        );
        const game = App.define({
          plugins: [Shipyard, Hangar],
          version: 1,
          migrations,
        });
        const loaded = [];
        for (const save of saves) {
          loaded.push(yield* loadedBy(ran, game, save));
        }
        expect(loaded).toEqual([
          {
            steps: ["pn/Shipyard 1"],
            plugins: { "pn/Shipyard": 2, "pn/Hangar": 2 },
          },
          {
            steps: ["pn/Shipyard 1", "pn/Hangar 0", "pn/Hangar 1"],
            plugins: { "pn/Shipyard": 2, "pn/Hangar": 2 },
          },
        ]);
      })
  );
});

describe("a plugin a step of the game renames", () => {
  it.effect(
    "is read under the name it had in the save's version, renamed in two versions, from a save of each",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const Dock = Plugin.make("pn/Dock", {
          version: 3,
          migrations: recording(ran, "pn/Dock", 3),
        });
        const game = App.define({
          plugins: [Dock],
          version: 2,
          migrations: [
            Migrate.step(0, [Migrate.rename(Dock, "pn/Bay")]),
            Migrate.step(1, [Migrate.rename(Dock, "pn/Pier")]),
          ],
        });
        const now = { "pn/Dock": 3 };
        expect(yield* loadedBy(ran, game, listing(0, { "pn/Bay": 1 }))).toEqual(
          { steps: ["pn/Dock 1", "pn/Dock 2"], plugins: now }
        );
        expect(
          yield* loadedBy(ran, game, listing(1, { "pn/Pier": 2 }))
        ).toEqual({ steps: ["pn/Dock 2"], plugins: now });
        expect(
          yield* loadedBy(ran, game, listing(2, { "pn/Dock": 0 }))
        ).toEqual({
          steps: ["pn/Dock 0", "pn/Dock 1", "pn/Dock 2"],
          plugins: now,
        });
      })
  );

  it.effect(
    "runs no step of the plugin in a save that lists none of it under the name it had in the save's version",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const Dock = Plugin.make("pn/Dock", {
          version: 1,
          migrations: recording(ran, "pn/Dock", 1),
        });
        const game = App.define({
          plugins: [Dock],
          version: 2,
          migrations: [
            Migrate.step(0, [Migrate.rename(Dock, "pn/Bay")]),
            Migrate.step(1, [Migrate.rename(Dock, "pn/Pier")]),
          ],
        });
        for (const save of [
          listing(0, { "pn/Dock": 0 }),
          listing(0, { "pn/Pier": 0 }),
          listing(1, { "pn/Bay": 0, "pn/Dock": 0 }),
          listing(2, { "pn/Bay": 0, "pn/Pier": 0 }),
        ]) {
          expect((yield* loadedBy(ran, game, save)).steps).toEqual([]);
        }
        expect((yield* loadedBy(ran, game, { ...savedWith(0) })).steps).toEqual(
          ["pn/Dock 0"]
        );
      })
  );

  it.effect(
    "is listed under the name of the version a save is migrated to, and a plugin the save does not list under the name it had is not",
    () =>
      Effect.gen(function* () {
        const Dock = Plugin.make("pn/Dock", {});
        const migrations = [
          Migrate.step(0, [Migrate.rename(Dock, "pn/Bay")]),
          Migrate.step(1, [Migrate.rename(Dock, "pn/Pier")]),
        ];
        const old = listing(0, { "pn/Keep": 1, "pn/Bay": 4 });
        expect((yield* Migrate.migrate(old, 1, migrations)).plugins).toEqual({
          "pn/Keep": 1,
          "pn/Pier": 4,
        });
        expect((yield* Migrate.migrate(old, 2, migrations)).plugins).toEqual({
          "pn/Keep": 1,
          "pn/Dock": 4,
        });
        const unlisted = listing(0, { "pn/Keep": 1 });
        expect(
          (yield* Migrate.migrate(unlisted, 2, migrations)).plugins
        ).toEqual({ "pn/Keep": 1 });
        const none = yield* Migrate.migrate(savedWith(0), 2, migrations);
        expect(Object.keys(none)).toEqual(["version", "world"]);
      })
  );

  it.effect(
    "is listed under its new name with the version the save lists under the name it had, or with none, in place of what the save lists under the new name",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        // Version 0 named Slip "pn/Ramp", and had another plugin named
        // "pn/Slip", since removed.
        const Slip = Plugin.make("pn/Slip", {
          version: 3,
          migrations: recording(ran, "pn/Slip", 3),
        });
        const migrations = [Migrate.step(0, [Migrate.rename(Slip, "pn/Ramp")])];
        const game = App.define({ plugins: [Slip], version: 1, migrations });
        const both = listing(0, { "pn/Ramp": 1, "pn/Slip": 7 });
        expect((yield* Migrate.migrate(both, 1, migrations)).plugins).toEqual({
          "pn/Slip": 1,
        });
        expect(yield* loadedBy(ran, game, both)).toEqual({
          steps: ["pn/Slip 1", "pn/Slip 2"],
          plugins: { "pn/Slip": 3 },
        });
        const removed = listing(0, { "pn/Slip": 7 });
        expect(
          (yield* Migrate.migrate(removed, 1, migrations)).plugins
        ).toEqual({});
        expect(yield* loadedBy(ran, game, removed)).toEqual({
          steps: [],
          plugins: { "pn/Slip": 3 },
        });
      })
  );

  it.effect(
    "runs the same steps of each plugin from the same versions in a save that a load migrates first to any version",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const Zed = Plugin.make("pn/Zed", {
          version: 9,
          migrations: recording(ran, "pn/Zed", 9),
        });
        const renamedTwice = App.define({
          plugins: [Zed],
          version: 2,
          migrations: [
            Migrate.step(0, [Migrate.rename(Zed, "pn/Yew")]),
            Migrate.step(1, [Migrate.rename(Zed, "pn/Ex")]),
          ],
        });
        // "pn/Ex" is a plugin's since removed, and the save lists no "pn/Yew".
        expect(
          yield* expectEachWay(ran, renamedTwice, listing(0, { "pn/Ex": 7 }))
        ).toEqual({ steps: [], plugins: { "pn/Zed": 9 } });
        expect(
          yield* expectEachWay(
            ran,
            renamedTwice,
            listing(0, { "pn/Yew": 7, "pn/Ex": 8 })
          )
        ).toEqual({
          steps: ["pn/Zed 7", "pn/Zed 8"],
          plugins: { "pn/Zed": 9 },
        });
        expect(
          yield* expectEachWay(ran, renamedTwice, listing(1, { "pn/Zed": 8 }))
        ).toEqual({ steps: [], plugins: { "pn/Zed": 9 } });
        const Shipyard = Plugin.make("pn/Shipyard", {
          version: 2,
          migrations: recording(ran, "pn/Shipyard", 2),
        });
        const Hangar = Plugin.make("pn/Hangar", {
          version: 2,
          migrations: recording(ran, "pn/Hangar", 2),
        });
        const nameUsedAgain = App.define({
          plugins: [Shipyard, Hangar],
          version: 1,
          migrations: [
            Migrate.step(0, [Migrate.rename(Shipyard, "pn/Hangar")]),
          ],
        });
        expect(
          yield* expectEachWay(
            ran,
            nameUsedAgain,
            listing(0, { "pn/Hangar": 1 })
          )
        ).toEqual({
          steps: ["pn/Shipyard 1"],
          plugins: { "pn/Shipyard": 2, "pn/Hangar": 2 },
        });
        expect(
          yield* expectEachWay(
            ran,
            nameUsedAgain,
            listing(1, { "pn/Shipyard": 1, "pn/Hangar": 0 })
          )
        ).toEqual({
          steps: ["pn/Shipyard 1", "pn/Hangar 0", "pn/Hangar 1"],
          plugins: { "pn/Shipyard": 2, "pn/Hangar": 2 },
        });
      })
  );

  it.effect(
    'refuses with "migration failed", in a load and in a migration, a save old enough to run steps that give two plugins one name in one version, and names both, the name and the version',
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const Ex = Plugin.make("pn/Ex", {
          version: 2,
          migrations: recording(ran, "pn/Ex", 2),
        });
        const Bee = Plugin.make("pn/Bee", {
          version: 2,
          migrations: recording(ran, "pn/Bee", 2),
        });
        const migrations = [
          ...[0, 1, 2].map((from) => Migrate.step(from, [])),
          Migrate.step(3, [Migrate.rename(Ex, "pn/Cue")]),
          Migrate.step(4, [Migrate.rename(Bee, "pn/Ex")]),
        ];
        const game = App.define({ plugins: [Ex, Bee], version: 5, migrations });
        const refusal = {
          problem: "migration failed",
          message:
            'The migration of the game from version 3 to version 4 failed: It renames the plugin "pn/Ex" from "pn/Cue", and the step from version 4 renames the plugin "pn/Bee" from "pn/Ex", so the steps name both plugins "pn/Ex" in version 4. The rename of a plugin that the game no longer has goes when the plugin goes.',
        };
        for (const version of [0, 1, 2, 3]) {
          for (const save of [
            listing(version, { "pn/Cue": 1, "pn/Ex": 2 }),
            savedWith(version),
          ]) {
            expect(yield* Effect.flip(Save.fit(game, save))).toMatchObject(
              refusal
            );
            for (let to = version + 1; to <= game.version; to++) {
              expect(
                yield* Effect.flip(Migrate.migrate(save, to, migrations))
              ).toMatchObject(refusal);
            }
          }
        }
        yield* Save.fit(game, listing(4, { "pn/Ex": 2 }));
        yield* Save.fit(game, listing(5, { "pn/Ex": 1, "pn/Bee": 2 }));
        yield* Migrate.migrate(listing(4, { "pn/Ex": 2 }), 5, migrations);
      })
  );

  it.effect(
    "counts a rename of a plugin the game no longer has, so a save old enough to run it is refused once a later step gives the plugin's name to another, and loads once the rename goes with the plugin",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const Gone = Plugin.make("pn/X", {});
        const Que = Plugin.make("pn/Q2", {
          version: 2,
          migrations: recording(ran, "pn/Q2", 2),
        });
        const later = [
          Migrate.step(1, []),
          Migrate.step(2, []),
          Migrate.step(3, [Migrate.rename(Que, "pn/X")]),
        ];
        const save = listing(0, { "pn/R0": 1 });
        const kept = App.define({
          plugins: [Que],
          version: 4,
          migrations: [
            Migrate.step(0, [Migrate.rename(Gone, "pn/R0")]),
            ...later,
          ],
        });
        expect(yield* Effect.flip(Save.fit(kept, save))).toMatchObject({
          problem: "migration failed",
          message:
            'The migration of the game from version 0 to version 1 failed: It renames the plugin "pn/X" from "pn/R0", and the step from version 3 renames the plugin "pn/Q2" from "pn/X", so the steps name both plugins "pn/X" in version 3. The rename of a plugin that the game no longer has goes when the plugin goes.',
        });
        const removed = App.define({
          plugins: [Que],
          version: 4,
          migrations: [Migrate.step(0, []), ...later],
        });
        expect(yield* loadedBy(ran, removed, save)).toEqual({
          steps: [],
          plugins: { "pn/Q2": 2 },
        });
      })
  );

  it.effect(
    "loads a save of each version of a game that renames a plugin from a name it then gives a new plugin, and later renames the new plugin from it",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const Shipyard = Plugin.make("mp/Shipyard", {
          version: 2,
          migrations: recording(ran, "mp/Shipyard", 2),
        });
        // Added in version 1, named "mp/Hangar" until version 6.
        const Depot = Plugin.make("mp/Depot", {
          version: 2,
          migrations: recording(ran, "mp/Depot", 2),
        });
        const game = App.define({
          plugins: [Shipyard, Depot],
          version: 6,
          migrations: [
            Migrate.step(0, [Migrate.rename(Shipyard, "mp/Hangar")]),
            ...[1, 2, 3, 4].map((from) => Migrate.step(from, [])),
            Migrate.step(5, [Migrate.rename(Depot, "mp/Hangar")]),
          ],
        });
        const now = { "mp/Shipyard": 2, "mp/Depot": 2 };
        expect(
          yield* expectEachWay(ran, game, listing(0, { "mp/Hangar": 0 }))
        ).toEqual({ steps: ["mp/Shipyard 0", "mp/Shipyard 1"], plugins: now });
        for (const save of [
          ...[1, 2, 3, 4, 5].map((version) =>
            listing(version, { "mp/Shipyard": 0, "mp/Hangar": 1 })
          ),
          listing(6, { "mp/Shipyard": 0, "mp/Depot": 1 }),
        ]) {
          expect(yield* expectEachWay(ran, game, save)).toEqual({
            steps: ["mp/Shipyard 0", "mp/Shipyard 1", "mp/Depot 1"],
            plugins: now,
          });
        }
      })
  );

  it.effect(
    "is not read in a save that the game's steps can't bring up to date, which the load refuses for the game, after the kit",
    () =>
      Effect.gen(function* () {
        const Shipyard = Plugin.make("pn/Shipyard", {
          version: 2,
          migrations: recording([], "pn/Shipyard", 2),
        });
        const game = App.define({
          plugins: [Shipyard, Plugin.make("pn/Hangar", {})],
          version: 2,
          migrations: [
            Migrate.step(0, [Migrate.rename(Shipyard, "pn/Hangar")]),
          ],
        });
        const refused = (save: Save.Save) =>
          Effect.map(
            Effect.flip(Save.fit(game, save)),
            ({ problem, message }) => ({
              problem,
              message,
            })
          );
        expect(yield* refused(listing(0, { "pn/Hangar": 1 }))).toEqual({
          problem: "no migration",
          message:
            "The save was written by version 0 of the game, and this is version 2. There is no migration from version 1 to version 2.",
        });
        expect(yield* refused(listing(3, { "pn/Hangar": 1 }))).toEqual({
          problem: "newer version",
          message:
            "The save was written by version 3 of the game, and this is version 2. An earlier version cannot read what a later one wrote.",
        });
        expect(
          yield* refused({ ...listing(0, { "pn/Hangar": 1 }), kit: 1 })
        ).toEqual({
          problem: "newer version",
          message:
            "The save was written by version 1 of the kit, and this is version 0. An earlier version cannot read what a later one wrote.",
        });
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
    "swap the names of two definitions, and refuse a name the save holds that no rename of the step frees",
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
        const C = Component.define("sw/C", { c: Field.u8 });
        const three = savedWith(
          0,
          [OldA.of({ a: 1 })],
          [OldB.of({ b: 2 })],
          [C.of({ c: 3 })]
        );
        expect(
          yield* refusedBy(three, [
            Migrate.rename(B, "sw/A"),
            Migrate.rename(C, "sw/B"),
          ])
        ).toBe(
          'The migration of the game from version 0 to version 1 failed: The save already holds a component named "sw/C".'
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
    "swap the names of two values of a state, where it is and where it is going, and refuse a value the save still holds",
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

  it.effect(
    "refuse a step that renames one definition, field or value from two names, or two from one name",
    () =>
      Effect.gen(function* () {
        const old = savedWith(0, [OldA.of({ a: 1 })]);
        const failed =
          "The migration of the game from version 0 to version 1 failed:";
        expect(
          yield* refusedBy(old, [
            Migrate.rename(A, "sw/X"),
            Migrate.rename(A, "sw/Y"),
          ])
        ).toBe(
          `${failed} It renames "sw/A" from two names, "sw/X" and "sw/Y".`
        );
        expect(
          yield* refusedBy(old, [
            Migrate.rename(A, "sw/X"),
            Migrate.rename(B, "sw/X"),
          ])
        ).toBe(`${failed} It renames "sw/X" to two names, "sw/A" and "sw/B".`);
        expect(
          yield* refusedBy(old, [
            Migrate.rename(Pair, { x: "p" }),
            Migrate.rename(Pair, { x: "q" }),
          ])
        ).toBe(
          `${failed} It renames "x" of "sw/Pair" from two names, "p" and "q".`
        );
        expect(
          yield* refusedBy(old, [Migrate.rename(Pair, { x: "z", y: "z" })])
        ).toBe(
          `${failed} It renames "z" of "sw/Pair" to two names, "x" and "y".`
        );
        const Light = State.define("sw/Light", ["off", "red", "green"]);
        expect(
          yield* refusedBy(old, [
            Migrate.rename(Light, { red: "a" }),
            Migrate.rename(Light, { red: "b" }),
          ])
        ).toBe(
          `${failed} It renames "red" of "sw/Light" from two names, "a" and "b".`
        );
        expect(
          yield* refusedBy(old, [
            Migrate.rename(Light, { red: "z", green: "z" }),
          ])
        ).toBe(
          `${failed} It renames "z" of "sw/Light" to two names, "red" and "green".`
        );
      })
  );

  it.effect(
    "rename in a save that holds names which start with NUL, as the names moved aside to",
    () =>
      Effect.gen(function* () {
        const Nul = Component.define("\u00000", { n: Field.u8 });
        const Old = Component.define("sw/Old", {
          a: Field.u8,
          "\u00000": Field.u8,
          "\u0000\u00000": Field.u8,
        });
        const New = Component.define("sw/New", {
          b: Field.u8,
          "\u00000": Field.u8,
          "\u0000\u00000": Field.u8,
        });
        const old = savedWith(
          0,
          [Nul.of({ n: 1 })],
          [Old.of({ a: 2, "\u00000": 3, "\u0000\u00000": 4 })]
        );
        const renamed = yield* Migrate.migrate(old, 1, [
          Migrate.step(0, [
            Migrate.rename(New, "sw/Old"),
            Migrate.rename(New, { b: "a" }),
          ]),
        ]);
        expect(heldIn(renamed)).toEqual({
          "\u00000": { n: [1] },
          "sw/New": { b: [2], "\u00000": [3], "\u0000\u00000": [4] },
        });
      })
  );

  it.effect("take a rename listed twice as one", () =>
    Effect.gen(function* () {
      const Vim = Component.define("sw/Vim", { p: Field.u8 });
      const Vigor = Component.define("sw/Vigor", { x: Field.u8 });
      const Mill = Plugin.make("sw/Mill", {});
      const twice = yield* Migrate.migrate(
        { ...savedWith(0, [Vim.of({ p: 1 })]), plugins: { "sw/Wheel": 2 } },
        1,
        [
          Migrate.step(0, [
            Migrate.rename(Vigor, "sw/Vim"),
            Migrate.rename(Vigor, "sw/Vim"),
            Migrate.rename(Vigor, { x: "p" }),
            Migrate.rename(Vigor, { x: "p" }),
            Migrate.rename(Mill, "sw/Wheel"),
            Migrate.rename(Mill, "sw/Wheel"),
          ]),
        ]
      );
      expect(heldIn(twice)).toEqual({ "sw/Vigor": { x: [1] } });
      expect(twice.plugins).toEqual({ "sw/Mill": 2 });
    })
  );

  it.effect(
    "swap the names of two plugins, in a migrated save and in a load, and list a plugin under its new name with the version it had, in place of the version the save lists there",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const PlugA = Plugin.make("sw/A", {
          version: 3,
          migrations: recording(ran, "sw/A", 3),
        });
        const PlugB = Plugin.make("sw/B", {
          version: 3,
          migrations: recording(ran, "sw/B", 3),
        });
        const old = listing(0, { "sw/A": 1, "sw/B": 2 });
        const swap = [
          Migrate.step(0, [
            Migrate.rename(PlugA, "sw/B"),
            Migrate.rename(PlugB, "sw/A"),
          ]),
        ];
        expect((yield* Migrate.migrate(old, 1, swap)).plugins).toEqual({
          "sw/A": 2,
          "sw/B": 1,
        });
        expect(
          yield* loadedBy(
            ran,
            App.define({
              plugins: [PlugA, PlugB],
              version: 1,
              migrations: swap,
            }),
            old
          )
        ).toEqual({
          steps: ["sw/A 2", "sw/B 1", "sw/B 2"],
          plugins: { "sw/A": 3, "sw/B": 3 },
        });
        const onto = [Migrate.step(0, [Migrate.rename(PlugA, "sw/B")])];
        expect((yield* Migrate.migrate(old, 1, onto)).plugins).toEqual({
          "sw/A": 2,
        });
        expect(
          yield* loadedBy(
            ran,
            App.define({
              plugins: [PlugA, PlugB],
              version: 1,
              migrations: onto,
            }),
            old
          )
        ).toEqual({
          steps: ["sw/A 2"],
          plugins: { "sw/A": 3, "sw/B": 3 },
        });
        expect(
          (yield* Migrate.migrate(listing(0, { "sw/B": 2 }), 1, swap)).plugins
        ).toEqual({ "sw/A": 2 });
      })
  );

  it.effect(
    "refuse a step that renames one plugin from two names, or two from one name",
    () =>
      Effect.gen(function* () {
        const old = listing(0, { "sw/X": 1 });
        const PlugA = Plugin.make("sw/A", {});
        const PlugB = Plugin.make("sw/B", {});
        const failed =
          "The migration of the game from version 0 to version 1 failed:";
        expect(
          yield* refusedBy(old, [
            Migrate.rename(PlugA, "sw/X"),
            Migrate.rename(PlugA, "sw/Y"),
          ])
        ).toBe(
          `${failed} It renames the plugin "sw/A" from two names, "sw/X" and "sw/Y".`
        );
        expect(
          yield* refusedBy(old, [
            Migrate.rename(PlugA, "sw/X"),
            Migrate.rename(PlugB, "sw/X"),
          ])
        ).toBe(
          `${failed} It renames the plugin "sw/X" to two names, "sw/A" and "sw/B".`
        );
        expect(
          (yield* Migrate.migrate(old, 1, [
            Migrate.step(0, [
              Migrate.rename(PlugA, "sw/X"),
              Migrate.rename(OldA, "sw/X"),
            ]),
          ])).plugins
        ).toEqual({ "sw/A": 1 });
      })
  );
});

describe("a field the save's component lacks", () => {
  it.effect(
    "is left to the fit by a rename and a map, so one step fits the saves of a version that hold a field the fit added and those that don't",
    () =>
      Effect.gen(function* () {
        const Thing0 = Component.define("pb/Thing", { a: Field.u8 });
        const Later0 = Component.define("pb/Thing", {
          a: Field.u8,
          b: Field.u8,
        });
        const Thing = Component.define("pb/Thing", {
          a: Field.u8,
          c: Field.u8,
        });
        const game = App.define({
          version: 1,
          migrations: [
            Migrate.step(0, [
              Migrate.rename(Thing, { c: "b" }),
              Migrate.to(Thing, { map: { c: (b: number) => b * 2 } }),
            ]),
          ],
        });
        const old = yield* Save.fit(game, savedWith(0, [Thing0.of({ a: 1 })]));
        expect(old.changes).toEqual([
          { _tag: "FieldAdded", component: "pb/Thing", field: "c" },
        ]);
        expect(heldIn(old.save)).toEqual({ "pb/Thing": { a: [1], c: [0] } });
        const added = yield* Save.fit(
          game,
          savedWith(0, [Later0.of({ a: 2, b: 3 })])
        );
        expect(added.changes).toEqual([]);
        expect(heldIn(added.save)).toEqual({ "pb/Thing": { a: [2], c: [6] } });
      })
  );

  it.effect(
    "named wrong in a rename is refused by the fit when its old field is of the same kind, and dropped beside the new one when not",
    () =>
      Effect.gen(function* () {
        const Pep0 = Component.define("pb/Pep", { hp: Field.f32 });
        const Pep = Component.define("pb/Pep", { points: Field.f32 });
        const game = App.define({
          version: 1,
          migrations: [
            Migrate.step(0, [Migrate.rename(Pep, { points: "hpp" })]),
          ],
        });
        const save = savedWith(0, [Pep0.of({ hp: 1 })]);
        const refused = yield* Effect.flip(Save.fit(game, save));
        expect(refused.problem).toBe("component changed");
        expect(refused.message).toContain(
          '"pb/Pep" has a field "points" that the snapshot doesn\'t hold, and no longer has its field "hp", both f32: a load can\'t tell a renamed field from one removed and one added.'
        );
        const Lamp0 = Component.define("pb/Lamp", { on: Field.u8 });
        const Lamp = Component.define("pb/Lamp", { lit: Field.f32 });
        const fitted = yield* Save.fit(
          App.define({
            version: 1,
            migrations: [
              Migrate.step(0, [Migrate.rename(Lamp, { lit: "of" })]),
            ],
          }),
          savedWith(0, [Lamp0.of({ on: 1 })])
        );
        expect(fitted.changes).toEqual([
          { _tag: "FieldDropped", component: "pb/Lamp", field: "on" },
          { _tag: "FieldAdded", component: "pb/Lamp", field: "lit" },
        ]);
      })
  );
});
