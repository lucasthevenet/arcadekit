---
title: "Migrating old saves"
description: "A save records the version of the game, of each plugin and of arcadekit. A migration, the game's or a plugin's, turns a save an older version wrote into one the current version loads, naming what the game has now by its definition."
---

A **migration** turns a save written by an older version of your game into a save the current version loads. [Saving and loading](saving-and-loading.md) covers saves themselves.

## Version a game and migrate its saves

```ts
import {
  Action,
  App,
  Component,
  Event,
  Field,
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
}).pipe(Migrate.was("game/Hp"));
const Struck = Event.define(
  "game/Struck",
  Schema.Struct({ by: Schema.Int })
).pipe(Migrate.was("game/Hit"));
const Move = Action.define("game/Move", {
  payload: Schema.Struct({ dx: Schema.Int, run: Schema.Boolean }),
});
const Phase = State.define("game/Phase", ["menu", "playing", "over"]);

const migrations = [
  Migrate.step(1, (save) => {
    // From version 1 to version 2.
    save.addField(Health, "armor", 0);
    save.mapField(Health, "points", (hp: number) => hp / 2);
    save.mapPayloads(Move, (payload) => ({
      ...(payload as { dx: number }),
      run: false,
    }));
    save.renameStateValue(Phase, "play", "playing");
  }),
];

const Game = Plugin.make("game/Game", {});
const Duel = App.define({ plugins: [Game], version: 2, migrations });

const load = (save: Save.Save) => App.make(Duel, { save });
```

`App.define` takes the game's `version`, an integer that defaults to 0. Increment it whenever a save of the game before needs a migration to load as the game means it. A save records the game's version that wrote it, beside [each plugin's and arcadekit's](#migrate-a-plugins-part-of-a-save):

- A save of the current version loads as it is.
- An older save is migrated one version at a time, by the step `from` each version on the way, `Migrate.step(from, edit)`.
- A newer save is refused with `"newer version"`.

## Migrate a plugin's part of a save

A save is migrated by whoever defines what changed in it. A plugin that changes what it saves has a version and migrations of its own, so each game that installs it loads its old saves with no migration of the game's:

```ts
import { App, Component, Field, Migrate, Plugin } from "arcadekit";

// The plugin as it is now, version 1.
export const Velocity = Component.define("physics/Velocity", {
  x: Field.f32,
}).pipe(Migrate.was("physics/Speed"));

export const Physics = Plugin.make("physics/Physics", {
  version: 1,
  migrations: [
    Migrate.step(0, (save) => {
      // From version 0 of the plugin to version 1: pixels to metres.
      save.mapField(Velocity, "x", (pixels: number) => pixels / 100);
    }),
  ],
});

// The game's version stays as it was.
const Game = App.define({ plugins: [Physics] });
```

`Plugin.make` takes a `version` and `migrations` as `App.define` does, and a plugin's step is given the whole save, as a game's is. arcadekit keeps a version of its own for what the kit defines, such as the game's time, which is no version of the package. A save records the three: the game's, each plugin's by its name, and the kit's. A load brings each up to date from the version the save holds of it, in this order:

1. arcadekit's steps.
2. Each plugin's, after those of the plugins it depends on, in the order the app installs them.
3. The game's.

Before each step, it renames what the save holds under a name a definition gives with [`Migrate.was`](#rename-a-definition-or-a-field), so every step names it as the game does. It then [fits](#change-a-component-with-no-migration) what the steps leave to the game's definitions, renaming what is still under such a name, and loads it.

- A plugin the save doesn't list, under its name or a name it [had](#rename-a-definition-or-a-field), was added to the game since the save was written. Its steps don't run, as the save holds nothing of it to migrate.
- A plugin the save lists that the game no longer has is ignored. What it left in the world is refused with `"unknown component"`, unless a step of the game's removes it, with `save.removeComponent`.
- A save that lists no plugins, of a format arcadekit wrote before it recorded them or made as `{ version, world }`, reads as of arcadekit's version 0 and each plugin's version 0, so each plugin's steps run from the first.
- A save of a later version of arcadekit, of a plugin or of the game is refused with `"newer version"`, and the message says whose version it is, as it does for `"no migration"` and `"migration failed"`.

## Rename a definition or a field

A component, a relation, a tag, a singleton, an event, an action, a state, a plugin or a field whose name changed gives each name it had with `Migrate.was`, piped. A field is any field, in a component, a relation's `fields` or a singleton. Each of these definitions pipes, as a query and a system do:

```ts
import {
  Action,
  App,
  Component,
  Event,
  Field,
  Migrate,
  Plugin,
  State,
} from "arcadekit";
import { Schema } from "effect";

const Ship = Component.define("game/Ship", {
  shield: Field.f64.pipe(Migrate.was("armor", "plating")),
}).pipe(Migrate.was("game/Vessel"));
const Docked = Event.define(
  "game/Docked",
  Schema.Struct({ at: Schema.Int })
).pipe(Migrate.was("game/Moored"));
const Steer = Action.define("game/Steer", {
  payload: Schema.Struct({ dx: Schema.Int }),
}).pipe(Migrate.was("game/Turn"));
const Voyage = State.define("game/Voyage", ["port", "sailing"]).pipe(
  Migrate.was("game/Trip")
);
const Harbour = Plugin.make("game/Harbour", {}).pipe(Migrate.was("game/Port"));

export const Game = App.define({
  plugins: [Harbour],
  version: 1,
  migrations: [
    Migrate.step(0, (save) => {
      save.mapField(Ship, "shield", (armor: number) => armor * 10);
      save.renameStateValue(Voyage, "at sea", "sailing");
    }),
  ],
});
```

A load renames what the save holds under those names, whatever the version, so the rename needs no step and no new version:

| Renamed | With |
| --- | --- |
| A component, a relation, a tag or a singleton | Its data, and what its change queries had yet to visit, so they go on from where they were |
| A field | Its values, fitted as a field of its new name, so one that was also widened loads with both changes |
| An event | Its events waiting to be read, with where each system had read to |
| An action | Its actions queued for the next tick, each in its place in the queue |
| A state | Its value, and the tag of the entities scoped to each value the save holds |

It lists the renames as `ComponentRenamed`, `FieldRenamed`, `StateRenamed`, `EventRenamed` and `ActionRenamed`, with what it fitted.

A load renames nothing for a plugin. It reads the plugin's version under the plugin's name when the save lists it, and otherwise under the first name `Migrate.was` gave it that the save lists, and runs the plugin's steps from that version. It lists no change for the plugin.

- A state's value that changed is a step's to rename, with `renameStateValue`, which finds the state by its name now, as above.
- A save that holds `shield` too keeps it and drops the other, and one that holds two of its old names keeps the first in its order of fields.
- A save that holds a component, a state or events waiting under two names that load as one is refused, until a step removes one. Actions queued under both load, each in its place.
- A field of a component that a step renames with `renameComponent` is renamed after that step.
- A step that still renames what `Migrate.was` renamed, with `renameComponent("game/Vessel", Ship)`, `renameField(Ship, "armor", "shield")`, `renameEvent`, `renameAction` or `renameState`, finds nothing under the old name, and the load fails with a message that says `Migrate.was` renamed it.
- A name that is a field of the component now, or that two of its fields give, throws where the component is defined. A definition's own name throws where it is piped. A name that is another's of its kind, or that two of a kind give, throws where both are met, as [`Migrate.was`](/reference/arcadekit/Migrate) says. For two plugins, `App.define` throws.
- A load that runs no step leaves the save's list of plugins as given, so it lists a renamed plugin under the name it had. A load that runs a step, and `Save.make`, list each plugin under its name now.
- No save holds the list of names `Migrate.was` was given, and the hash doesn't read it.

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

- A field of another type that may not hold each old value, such as an `f64` that is now an `f32`, an `i32` that is now a `u32`, or an `entity` that is now a number: `mapField`.
- A `Field.array` of another length: `mapField`.
- A field removed beside one added of the same type and length, which a load can't tell from a renamed field: [`Migrate.was`](#rename-a-definition-or-a-field) piped to the new field when it was renamed, and `removeField` when it was removed.
- A component stored another way, such as a table that is now a sparse set.
- A component or a state held under two names that [`Migrate.was`](#rename-a-definition-or-a-field) loads as one: `removeComponent` of one of them, and of the tags of its values.

A change that keeps a field's name and type is not seen, and a `Field.u8` that is now a `Field.bool` is seen only by a number other than 0 or 1 in it. If a field now holds metres where it held pixels, or a `json` field holds objects of another shape, a save of the same version loads with no error and the game reads the old values as new ones. Increment the version with each such change, and convert the values in its migration with `mapField`.

## Change an event with no migration

After the migrations, a load also fits the events waiting to be read to the game's events:

| The save holds | The load |
| --- | --- |
| Events of a name the game no longer defines | Drops them, with each system's place in them |
| Events in a form their schema no longer takes | Drops each of them, and keeps the other events of that name |

A system or a handler that had read some of the events of a name goes on from where it was among those kept. It reads none of them twice and skips none. The app's warning lists what the load dropped, with the changes to components, and so does `Save.fit`.

To keep the events of a renamed event instead, give it the name it had with [`Migrate.was`](#rename-a-definition-or-a-field), and convert their payloads with `mapPayloads` in a migration. Events waiting under two names that `Migrate.was` loads as one are refused with `"store changed"`, until a step removes one with `removeEvent`. A queued action of a name the game no longer handles, or with a payload its schema no longer takes, loads as it was saved, and the next tick refuses it as an `Action.Rejected` event.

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

Each change is a `Save.Change`, which a game tells apart by its `_tag`. It names what it changed as the game defines it:

| `_tag` | Its fields | The load |
| --- | --- | --- |
| `ComponentRenamed` | `from`, `to` | Renamed a component or a singleton saved as `from` to `to`, the game's that gives `from` with `Migrate.was` |
| `StateRenamed` | `from`, `to` | Renamed a state saved as `from`, with the tags of its values, to `to`, the game's that gives `from` with `Migrate.was` |
| `FieldAdded` | `component`, `field` | Gave a field the save doesn't hold what a component added without a value holds |
| `FieldDropped` | `component`, `field` | Dropped a field the game's component no longer has, with its values |
| `FieldRenamed` | `component`, `from`, `to` | Renamed a field saved as `from` to `to`, the game's field that gives `from` with `Migrate.was` |
| `FieldWidened` | `component`, `field`, `from`, `to` | Widened a number field from the type it was saved in, `from`, to the game's, `to` |
| `FieldsReordered` | `component` | Put the fields of a component in the game's order |
| `EventRenamed` | `from`, `to` | Renamed the waiting events saved as `from` to `to`, the game's event that gives `from` with `Migrate.was` |
| `EventDropped` | `event`, `count` | Dropped the `count` waiting events of a name the game no longer defines |
| `PayloadsDropped` | `event`, `count` | Dropped `count` waiting events in a form their schema no longer takes |
| `ActionRenamed` | `from`, `to` | Renamed the queued actions saved as `from` to `to`, the game's action that gives `from` with `Migrate.was` |

The changes come in the order the app's warning lists them. `fitted.save` loads with no change and no warning, as the app made from the save given. A save that needs no change fits as the very save given. A test of a game's [old saves](saving-and-loading.md#keep-old-saves-loading) states the changes it expects of each.

## Change a save

A step, the game's or a plugin's, is given the whole save as `Migrate.Contents`, which changes it in place. Each change names what the game has now by its definition, and what it no longer has by its old name:

| Change | Does |
| --- | --- |
| `renameComponent(old, Def)` | Renames a component or a singleton to its definition's name, with what its change queries had yet to visit, so they go on from where they were. Throws for a name the definition gives with [`Migrate.was`](#rename-a-definition-or-a-field), once the load renamed it |
| `removeComponent(old)` | Removes a component and every entity's values of it. The entities remain |
| `renameField(Def, old, field)` | Renames a field to one of the definition's. Throws for a name the field gives with [`Migrate.was`](#rename-a-definition-or-a-field) |
| `addField(Def, field, value)` | Adds a field of the definition's, of its kind and at its place, with one value for every entity |
| `removeField(Def, old)` | Removes a field the definition no longer has |
| `mapField(Def, field, map)` | Changes a field to the definition's kind, each value computed from the old one |
| `renameEvent(old, Event)`, `removeEvent(old)` | Renames, or removes, the events of a name that are waiting to be read. A rename throws onto a name the save holds waiting, and for a name the event gives with [`Migrate.was`](#rename-a-definition-or-a-field), once the load renamed it |
| `renameAction(old, Action)`, `removeAction(old)` | Renames, or removes, the actions of a name queued for the next tick. A rename throws for a name the action gives with [`Migrate.was`](#rename-a-definition-or-a-field), once the load renamed it |
| `mapPayloads(Event or Action, map)` | Computes anew the payload of each waiting event or queued action of the definition, from the old one in its JSON form |
| `renameState(old, State)` | Renames a state, with the tag of the entities scoped to each value the save holds. Throws for a name the state gives with [`Migrate.was`](#rename-a-definition-or-a-field), once the load renamed it |
| `renameStateValue(State, old, value)` | Renames a value of a state: where the state is, where it is going, and the tag of the entities scoped to it |

- A field the definition doesn't have doesn't compile, nor does a value of the wrong type for one, nor a state's value it doesn't have.
- Each change throws, naming what it was asked for and what the save holds, when the save doesn't hold it. A migration that throws refuses the save with `"migration failed"`.
- A field of a number type also throws for a value it can't hold, such as a fraction in an `i32`, or 300 in a `u8`, which the typed array would store as something else. An entity is kept as its id, a `Field.bool` as 1 or 0, and a `ref` field encoded by its codec.
- Entities keep their ids, and two tables that only a removed component kept apart are merged.
- A state's value that was renamed in the game and not in the save leaves a tag of a value the state no longer has, and the load is refused with `"unknown component"`. `renameStateValue` renames the tag with the value.
- A migration turns an old save into a new game, so the log recorded before it doesn't replay against the migrated save.

A save the migrations can't bring up to date is refused with `"no migration"` or `"migration failed"`, one the load can't then fit to the game's components with `"component changed"`, one that holds events waiting under two names that load as one with `"store changed"`, and a save of a newer version of arcadekit, a plugin or the game with `"newer version"`. [Read why a load was refused](saving-and-loading.md#read-why-a-load-was-refused) lists every reason.

## Read what a save holds

`save.world` is the save in a plain form that describes itself, for what the changes don't do. It lists components by name with their fields, then tables, sparse sets and singletons, with one column of values per field. The game's time is one of the world's singletons, `arcadekit/Time`. Its `stores` hold what the app keeps of the game beside its entities, each as plain data under a name: the actions queued for the next tick under `Action.INTAKE`, as `{ queued }`, and the events waiting to be read under `Event.STORE`, as one `{ name, waiting, read }` for each event. `yield* Migrate.migrate(save, version, migrations)` runs a game's migrations alone on a save outside an app, and leaves the versions of arcadekit and each plugin as they were. `Save.fit` runs them all. A tool that edits a snapshot makes its own with `new Migrate.Contents(readSnapshot(bytes))`.

## Read more

- [`Migrate`](/reference/arcadekit/Migrate) and [`Save`](/reference/arcadekit/Save) in the API reference.
