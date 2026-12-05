---
title: "Migrating old saves"
description: "A save records the version of the game, of each plugin and of arcadekit. A migration, the game's or a plugin's, turns a save an older version wrote into one the current version loads, by a list of moves that name what the game has now by its definition."
---

A **migration** turns a save written by an older version of your game into a save the current version loads. [Saving and loading](saving-and-loading.md) covers saves themselves.

## Version a game and migrate its saves

```ts
import {
  Action,
  App,
  Component,
  Field,
  Message,
  Migrate,
  Plugin,
  Save,
  State,
} from "arcadekit";
import { Schema } from "effect";

// The game as it is now, version 2.
const Health = Component.define("game/Health", {
  armor: Field.i32,
  points: Field.f32,
});
const Struck = Message.define("game/Struck", Schema.Struct({ by: Schema.Int }));
const Walk = Action.define("game/Walk", {
  payload: Schema.Struct({ dx: Schema.Int, run: Schema.Boolean }),
});
const Phase = State.define("game/Phase", ["menu", "playing", "over"]);

const migrations = [
  // From version 1 to version 2.
  Migrate.step(1, [
    Migrate.rename(Health, "game/Hp"),
    Migrate.to(Health, {
      insert: { armor: 0 },
      map: { points: (hp: number) => hp / 2 },
    }),
    Migrate.rename(Struck, "game/Hit"),
    Migrate.to(Walk, {
      payload: (old) => ({ ...(old as { dx: number }), run: false }),
    }),
    Migrate.rename(Phase, { playing: "play" }),
    Migrate.drop("game/Crane"),
  ]),
];

const Game = Plugin.make("game/Game", {});
const Duel = App.define({ plugins: [Game], version: 2, migrations });

const load = (save: Save.Save) => App.make(Duel, { save });
```

`App.define` takes the game's `version`, an integer that defaults to 0. Increment it whenever a save of the game before needs a migration to load as the game means it. A save records the game's version that wrote it, beside [each plugin's and arcadekit's](#migrate-a-plugins-part-of-a-save):

- A save of the current version loads as it is.
- An older save is migrated one version at a time, by the step `from` each version on the way, `Migrate.step(from, moves)`, which [changes the save](#change-a-save) by its moves.
- A newer save is refused with `"newer version"`.

## Migrate a plugin's part of a save

A save is migrated by whoever defines what changed in it. A plugin that changes what it saves has a version and migrations of its own, so each game that installs it loads its old saves with no migration of the game's:

```ts
import { App, Component, Field, Migrate, Plugin } from "arcadekit";

// The plugin as it is now, version 1.
export const Velocity = Component.define("physics/Velocity", {
  x: Field.f32,
});

export const Physics = Plugin.make("physics/Physics", {
  version: 1,
  migrations: [
    // From version 0 of the plugin to version 1.
    Migrate.step(0, [Migrate.rename(Velocity, "physics/Speed")]),
  ],
});

// The game's version stays as it was.
const Game = App.define({ plugins: [Physics] });
```

`Plugin.make` takes a `version` and `migrations` as `App.define` does, and a plugin's moves reach the whole save, as a game's do. arcadekit keeps a version of its own for what the kit defines, such as the game's time, which is no version of the package. A save records the three: the game's, each plugin's by its name, and the kit's. A load brings each up to date from the version the save holds of it, in this order:

1. arcadekit's steps.
2. Each plugin's, after those of the plugins it depends on, in the order the app installs them.
3. The game's.

It then [fits](#change-a-component-with-no-migration) what they leave to the game's components and messages, and loads it.

- A plugin the save doesn't list, under the name it had in the save's version of the game, was added to the game since the save was written. Its steps don't run, as the save holds nothing of it to migrate. A step of the game [renames a plugin](#rename-a-plugin).
- A plugin the save lists that the game no longer has is ignored, unless a plugin of the game had its name in the save's version, which is then read at the version listed. What a removed plugin left in the world is refused with `"unknown component"`, unless a step of the game's drops it, with `Migrate.drop`.
- A save that lists no plugins, of a format arcadekit wrote before it recorded them or made as `{ version, world }`, reads as of arcadekit's version 0 and each plugin's version 0, so each plugin's steps run from the first.
- A save of a later version of arcadekit, of a plugin or of the game is refused with `"newer version"`, and the message says whose version it is, as it does for `"no migration"` and `"migration failed"`.

## Rename a plugin

A save records each plugin's version by the plugin's name. A plugin renamed once games have saves is renamed by a step of the game's migrations, with the same `Migrate.rename` that renames a component:

```ts
import { App, Migrate, Plugin } from "arcadekit";

// Version 0 of the game named the plugin "hangar/Hangar".
export const Shipyard = Plugin.make("hangar/Shipyard", {});

export const Game = App.define({
  plugins: [Shipyard],
  version: 1,
  migrations: [
    // From version 0 to version 1.
    Migrate.step(0, [Migrate.rename(Shipyard, "hangar/Hangar")]),
  ],
});
```

A load reads each plugin's version under the name the plugin had in the save's version of the game: its name now, with the plugin renames of the game's steps from that version on undone. It runs the plugin's steps from there, in the [order](#migrate-a-plugins-part-of-a-save) it runs any plugin's, and lists each plugin under its name now. The plugin's own version and steps stay as they were.

- A plugin the save doesn't list under the name it had in the save's version was added since, and its steps don't run. So a later version can give the old name to another plugin: a save of a version before the rename lists the renamed plugin under the old name, and the new plugin is added since, while a save of a later version lists each under its own name.
- A plugin renamed in two versions is renamed by each step from the name it had, as a component is, and a save of each of the three versions loads.
- The renames of plugins in a step happen together, so two plugins can swap names. A step renames each plugin from one name, and each old name to one plugin.
- In the version a step migrates to, the plugin it renames has its new name, and no other plugin has it. So the step lists under that name the version the save lists under the old name, or nothing when the save lists none there. What the save lists under the new name that no rename of the step moves away is of a plugin the game no longer has under that name, and the step replaces or removes it. `Migrate.migrate` returns what the steps list, and a load lists each plugin of the game at its version.
- Two steps that give two plugins one name in one version refuse every save they both run on with `"migration failed"`, and the message names both plugins, the name and the version. With plugins named `"hangar/Bay"` and `"hangar/Shed"`, `Migrate.rename(Bay, "hangar/Dock")` in the step from version 3 and `Migrate.rename(Shed, "hangar/Bay")` in the step from version 4 name both `"hangar/Bay"` in version 4.
- A rename of a plugin counts whether or not the game still has the plugin, so one left for a removed plugin whose name a later plugin was given refuses the saves old enough to run it. Remove the rename of a plugin when the game removes the plugin.
- A refusal of the plugin's version or of its steps names the plugin by both names, as `the plugin "hangar/Shipyard" listed as "hangar/Hangar"`.
- The step that renames the plugin raises the game's version, so a build of the game from before the rename refuses a save written after it with `"newer version"`.
- `Migrate.migrate` to a version before the last lists each plugin under its name in that version.
- `Plugin.make` throws on a step of the plugin's own `migrations` that renames a plugin.

The rename is each game's to write. A plugin of a library that changes its name needs each game that installs it to write the step, and a game that doesn't write it skips that plugin's steps with no error, as it reads the plugin as added since. A library keeps its plugin's name.

## Change a component with no migration

After the migrations, whatever the version, a load fits each component of the save to the game's. It matches their fields by name:

| The game's component | The load |
| --- | --- |
| Has a field the save doesn't hold | Gives the field what it holds in a component [added without a value](components.md#create-and-change-entities) |
| No longer has a field the save holds | Drops the field with its values |
| Holds its fields in another order | Puts them in the game's order |
| Holds a number field in a wider type | Widens the field, each value as it was |

The app logs a warning that lists each change the load made, and [`Save.fit`](#read-what-a-load-changed) returns them to the game. A save that needs none loads as it was written, and the app logs nothing.

A number field widens only to a type that holds every value of its old type. A `Field.bool` is saved as a `u8`, and a `Field.array` widens number for number when its length is the same:

| Saved as     | Widens to                         |
| ------------ | --------------------------------- |
| `u8`         | `u16`, `u32`, `i32`, `f32`, `f64` |
| `u16`        | `u32`, `i32`, `f32`, `f64`        |
| `u32`, `i32` | `f64`                             |
| `f32`        | `f64`                             |

A `Field.transient` field holds nothing in a save, so a field that became transient is dropped, and one that stopped being transient is added.

The load refuses what it can't fit alone with `"component changed"`. For a field, the message names the migration that converts it:

- A field of another type that may not hold each old value, such as an `f64` that is now an `f32`, an `i32` that is now a `u32`, or an `entity` that is now a number: the `map` of `Migrate.to`.
- A `Field.array` of another length: the `map` of `Migrate.to`.
- A field removed beside one added of the same type and length, which a load can't tell from a renamed field: `Migrate.rename` of the field, or `Migrate.drop` of it when the field was removed and not renamed.
- A component stored another way, such as a table that is now a sparse set.

A change that keeps a field's name and type is not seen, and a `Field.u8` that is now a `Field.bool` is seen only by a number other than 0 or 1 in it. If a field now holds metres where it held pixels, or a `json` field holds objects of another shape, a save of the same version loads with no error and the game reads the old values as new ones. Increment the version with each such change, and convert the values in its migration with the `map` of `Migrate.to`.

## Change a message with no migration

After the migrations, a load also fits the messages waiting to be read to the game's messages:

| The save holds | The load |
| --- | --- |
| Messages of a name the game no longer defines | Drops them, with each system's place in them |
| Messages in a form their schema no longer takes | Drops each of them, and keeps the other messages of that name |
| Messages of a name the game now defines as an event | Drops them without a word, since the world never holds an event |

A system or a handler that had read some of the messages of a name goes on from where it was among those kept. It reads none of them twice and skips none. The app's warning lists what the load dropped, with the changes to components, and so does `Save.fit`.

To keep the messages instead, rename them with `Migrate.rename`, or convert their payloads with the `payload` of `Migrate.to`, in a migration. A save holds no event, so no migration moves one. A queued action of a name the game no longer handles, or with a payload its schema no longer takes, loads as it was saved, and the next tick refuses it as an `Action.Rejected` message.

## Read what a load changed

`Save.fit(game, save)` reads a save as `App.make(game, { save })` and `Save.load` do, and makes no app. It returns, as an `Exit`, the save as the game loads it, migrated and fitted, with the list of what the load changed, or the `Save.LoadRefused` the load fails with. The three read a save in one place, so they agree on every save.

```ts
import { App, Save } from "arcadekit";
import { Effect } from "effect";

const Game = App.define({ version: 1 });

export const resume = (save: Save.Save) =>
  Effect.gen(function* () {
    const fitted = yield* Save.fit(Game, save); // fails with Save.LoadRefused
    for (const change of fitted.changes) {
      if (change._tag === "FieldDropped") {
        yield* Effect.log(`${change.component}.${change.field} is gone`);
      }
    }
    return yield* App.make(Game, { save: fitted.save });
  });
```

Each change is a `Save.Change`, which a game tells apart by its `_tag`. It names a component, a field and a message as the game defines them:

| `_tag` | Its fields | The load |
| --- | --- | --- |
| `FieldAdded` | `component`, `field` | Gave a field the save doesn't hold what a component added without a value holds |
| `FieldDropped` | `component`, `field` | Dropped a field the game's component no longer has, with its values |
| `FieldWidened` | `component`, `field`, `from`, `to` | Widened a number field from the type it was saved in, `from`, to the game's, `to` |
| `FieldsReordered` | `component` | Put the fields of a component in the game's order |
| `MessageDropped` | `message`, `count` | Dropped the `count` waiting messages of a name the game no longer defines |
| `PayloadsDropped` | `message`, `count` | Dropped `count` waiting messages in a form their schema no longer takes |

The changes come in the order the app's warning lists them. `fitted.save` loads with no change and no warning, as the app made from the save given. A save that needs no change fits as the very save given. A test of a game's [old saves](saving-and-loading.md#keep-old-saves-loading) states the changes it expects of each.

## Change a save

A step, the game's or a plugin's, lists its moves, and its moves reach the whole save. Each move names what the game has now by its definition, and what the save holds by the name it had:

| Move | Does |
| --- | --- |
| `Migrate.rename(Def, "old")` | Renames what the save holds under `"old"` to its name in the version the step migrates to: a component, a relation, a tag, a singleton, a message, an action or a state. A component keeps what its change queries had yet to visit, so they go on from where they were. A state keeps where it is, where it is going, and the tags of the entities scoped to its values. Waiting messages keep each system's place in them, and queued actions their places in the queue |
| `Migrate.rename(Def, { field: "old" })` | Renames fields of a component, a relation or a singleton, from the name each had to its name in the version the step migrates to. The values are unchanged |
| `Migrate.rename(State, { value: "old" })` | Renames values of a state, from the name each had to its name in the version the step migrates to: where the state is, where it is going, and the tag of the entities scoped to each |
| `Migrate.rename(Plugin, "old")` | In a step of the game's, renames a plugin in the save's list of plugins' versions, as [rename a plugin](#rename-a-plugin) says |
| `Migrate.to(Def, { insert, map })` | Adds each field of `insert`, of its kind and at its place, with one value for every entity, then computes each value of each field of `map` anew from the old one, in the field's kind now |
| `Migrate.to(Message or Action, { payload })` | Computes anew the payload of each waiting message or queued action of the definition, from the old one in its JSON form |
| `Migrate.drop("old")` | Removes what the save holds under a name: a component, a relation, a tag or a singleton with every entity's values of it, a state with the tags of its values, the waiting messages and the queued actions. The entities remain |
| `Migrate.drop(Def, "old")` | Removes a field the definition no longer has, with its values |
| `Migrate.edit((world) => { ... })` | Edits the save by hand, in the form [read what a save holds](#read-what-a-save-holds) describes, for what no move does |

- Name everything by today's definitions, in every step. For each move but a drop, a load works out what the definition, field or state's value was called in the version the step migrates to, by undoing the renames of the steps that run after it, a plugin's and the game's alike. So a rename renames to that version's name, and a `to` in an early step finds a definition that a later step renames. The keys of `insert` and `map` name fields by their names now, which give each its kind and its place.
- `Migrate.drop` takes a name as the save holds it when the step starts. Drops run before the step's renames, so a step can drop a name and rename something else onto it.
- The renames of definitions happen together, and so do the renames of plugins, and those of fields and of states' values, so two can swap names, as `[Migrate.rename(A, "game/B"), Migrate.rename(B, "game/A")]` does. The step's `to` and `edit` moves come last, in the order it lists them.
- A step renames each definition, field, value or plugin from one name, and each old name to one of them. A step that does otherwise refuses every save it runs on.
- A field the definition doesn't have doesn't compile, nor does a value of the wrong type for one, a state's value it doesn't have, or a payload of another type than its schema's.
- A move whose subject the save doesn't hold does nothing, as a save may never have held it: a save holds no component that no entity had, no singleton the game never wrote, no message with none waiting and no action with none queued. A rename or a `map` of a field the save's component doesn't have does nothing too, so one step renames a field that a build added with no step, in the saves of that version which hold it and those which don't. A plugin's rename is the exception in `Migrate.migrate`: from a name the save doesn't list, it removes what the save lists under the plugin's name. A load lists each plugin of the game at its version either way.
- A rename with a wrong old name for a field leaves the field as the save holds it. If the old field and the field now are of one kind, the load refuses the save with `"component changed"`, as it can't tell a renamed field from one removed and one added. If not, the load drops the old field and adds the new one, and `Save.fit` reports a `FieldDropped` and a `FieldAdded`.
- A move throws, naming what in the save stopped it, on a rename of a definition, a field or a state's value onto a name the save holds that no drop or rename of the same step frees, and on a field `insert` adds that the save's component has already. A migration that throws refuses the save with `"migration failed"`, and the message says whose migration, from which version, and what it threw. A message about the save's shape, such as a name it holds already, names each definition and field as the save holds it just after the step, which may be a name that only a later step's rename writes. A message about a value names them by their names now.
- A field of a number type also throws for a value it can't hold, such as a fraction in an `i32`, or 300 in a `u8`, which the typed array would store as something else. `map` is given what the save holds, an entity's id, or -1 for none, a `Field.bool`'s 0 or 1, a `ref` field's encoded form, and returns what the game holds: an entity, `true` or `false`, the value the codec encodes.
- Entities keep their ids, and two tables that only a dropped component kept apart are merged.
- A state's value that was renamed in the game and not in the save leaves a tag of a value the state no longer has, and the load is refused with `"unknown component"`. `Migrate.rename(State, { value: "old" })` renames the tag with the value.
- A migration turns an old save into a new game, so the log recorded before it doesn't replay against the migrated save.

A save the migrations can't bring up to date is refused with `"no migration"` or `"migration failed"`, one the load can't then fit to the game's components with `"component changed"`, and a save of a newer version of arcadekit, a plugin or the game with `"newer version"`. [Read why a load was refused](saving-and-loading.md#read-why-a-load-was-refused) lists every reason.

## Use a name again

A rename frees the name it renames from, and a later version can give that name to something new. Version 1 of this game renamed its hit points from `game/Hp` to `game/Health`, and version 2 counts them in tenths and names a shield `game/Hp`:

```ts
import { App, Component, Field, Migrate } from "arcadekit";

// The game as it is now, version 2.
export const Health = Component.define("game/Health", { points: Field.f32 });
export const Hp = Component.define("game/Hp", { shield: Field.u8 });

export const Game = App.define({
  version: 2,
  migrations: [
    // From version 0 to version 1.
    Migrate.step(0, [Migrate.rename(Health, "game/Hp")]),
    // From version 1 to version 2.
    Migrate.step(1, [
      Migrate.to(Health, { map: { points: (points: number) => points * 10 } }),
    ]),
  ],
});
```

A save of each version loads:

- A save of version 0 holds its hit points as `game/Hp`. The step from version 0 renames them to `game/Health`, then the step from version 1 counts their points in tenths.
- A save of version 1 holds them as `game/Health`, and no `game/Hp`. The step from version 1 counts their points in tenths.
- A save of version 2 holds `game/Hp` as the shield, and loads as it is.

A step runs only on a save of its version or older, so the step from version 0 meets `game/Hp` only as the hit points it was. A definition, a field or a state's value renamed in two versions is renamed by each step from the name it had to its name in the version the step migrates to: in a save of version 0, the step from version 0 renames it to its name in version 1, and the step from version 1 to its name now.

## Read what a save holds

`readSnapshot(save.world)`, of `arcadekit/Ecs`, is the save's world in a plain form that describes itself, `SnapshotContents`. `Migrate.edit` gives a step the same form, for what the moves don't do. It lists components by name with their fields, then tables, sparse sets and singletons, with one column of values per field. The game's time is one of the world's singletons, `arcadekit/Time`. Its `stores` hold what the app keeps of the game beside its entities, each as plain data under a name: the actions queued for the next tick under `Action.INTAKE`, as `{ queued }`, and the messages waiting to be read under `Message.STORE`, as one `{ name, waiting, read }` for each message. `yield* Migrate.migrate(save, version, migrations)` runs a game's migrations alone on a save outside an app. It leaves the version of arcadekit as it was, and those of the plugins, but for what a step's [rename of a plugin](#rename-a-plugin) moves or removes. Migrated to a version before the last step, the save holds the names of that version, and lists each plugin under its name in that version. The steps from that version on don't run, but their renames still tell the steps that run what to name, and they can refuse the save as a load of the game would. `Save.fit` runs them all. A tool that edits a snapshot by hand writes what `readSnapshot` returned back with `writeSnapshot`.

## Read more

- [`Migrate`](/reference/arcadekit/Migrate) and [`Save`](/reference/arcadekit/Save) in the API reference.
