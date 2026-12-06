---
title: "Saving and loading"
description: "A save captures a game between two ticks, and a game loaded from it continues exactly as the saved one would have. Learn how to save, load in place, keep saves in slots, save when the rules ask, and read why a load was refused."
---

A **save** captures a game between two ticks. A game loaded from a save continues exactly as the saved game would have. [Migrating old saves](migrating-saves.md) covers saves that an older version of the game wrote, and [settings](settings.md) what a game keeps that isn't the game.

## Save a game and load it again

```ts
import {
  App,
  Commands,
  Component,
  Field,
  Plugin,
  Save,
  World,
} from "arcadekit";
import { Effect } from "effect";

const Position = Component.define("game/Position", { x: Field.f32 });
const Rules = Plugin.make("game/Rules", {
  setup: Effect.gen(function* () {
    (yield* Commands.spawns(Position)).spawn(Position.of({ x: 3 }));
  }),
});
const Game = App.define({ plugins: [Rules] });

const program = Effect.gen(function* () {
  const app = yield* Effect.acquireRelease(
    App.make(Game),
    (made) => made.close
  );
  const world = yield* app.read(World);
  yield* app.tick(1 / 60);
  const save = yield* Save.make(app); // fails with Save.Refused
  const saved = world.hash();

  yield* app.tick(1 / 60);
  yield* Save.load(app, save); // fails with Save.LoadRefused
  world.hash() === saved; // true
}).pipe(Effect.scoped);
```

`Save.make(app)` works between two ticks. The save holds the world as a [snapshot](snapshots.md), which holds the game's time, the actions queued for the next tick, the simulation's own among them, the events waiting to be read with each system's place in them, and what change queries haven't visited. Beside the world, it holds the version of what wrote each part of it: the game's `version`, each plugin's by its name in `plugins`, and arcadekit's own in `kit`, which a load reads to [migrate](migrating-saves.md#migrate-a-plugins-part-of-a-save) the parts that changed since.

It also holds an `id`, by which the app that took it [finds where it took it](#return-to-the-present-from-a-save): the app's token, then a count. The app draws its token when it is made, from `SecureRandom`, and taking a save draws nothing, so a save changes neither the game nor its hash. Two saves of one game at one tick differ by their ids when one app took both, or two apps drew two tokens: compare `save.world` to compare the games. Two apps given one `SecureRandom` that repeats its bytes share ids, as [returning to the present](#return-to-the-present-from-a-save) says.

`Save.load(app, save)` puts the game the save holds into the app that runs, between two ticks. The app, its plugins' layers, its frame and input stages, its views and its sound stay as they are, and so does the driver that runs it: a page keeps drawing and playing as it was. The app is then the one `App.make(game, { save })` would make, and plays on to the same hashes.

- Its action log starts over, as that app's starts empty, and `Replay.record(app)` records from the save.
- The frame and input stages hear the loaded game from then on, and nothing of the game it replaced. Their change queries visit every entity again, so what draws draws all of it.
- A moment captured with `Timeline.capture` before the load is of the game the load replaced. `Timeline.rewind` refuses it, and `Timeline.contents` and `Timeline.difference` still read what that game held.
- A save it refuses, with the reasons [below](#read-why-a-load-was-refused), leaves the app as it was.
- It dies on an app that a [session](sessions.md) has taken over, where it would move this machine's game alone.

## Keep saves in slots

```ts
import { App, Driver, Plugin, Save } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect, Option } from "effect";

const Game = App.define({ plugins: [Plugin.make("game/Game", {})] });

/** Keeps the game in slot 2. */
const keep = (app: App.Any) =>
  Effect.flatMap(Save.make(app), (save) => Save.write("slot2", save));

/** Loads slot 2 into the game, if it holds a save. */
const restore = (app: App.Any) =>
  Effect.flatMap(Save.read("slot2"), (saved) =>
    Option.isSome(saved) ? Save.load(app, saved.value) : Effect.void
  );

Browser.runMain(
  Effect.scoped(
    Effect.gen(function* () {
      const run = yield* Driver.start(Game, { hz: 60 });
      // The game goes on from slot 2, and is kept there a minute in.
      yield* restore(run.app);
      yield* Effect.sleep("1 minute");
      yield* keep(run.app);
      return yield* run.join;
    })
  ).pipe(Effect.provide(Save.layer(Browser.saves("mygame")))),
  { target: document.querySelector("canvas")! }
);
```

A **slot** is a name a save is kept under in `Save.Store`. `Save.write(slot, save)` keeps it, in place of what the slot held, and `Save.read(slot)` reads it back, or none for an empty slot. An Effect that a program yields runs between two frames, so between two ticks, where `Save.make(app)` and `Save.load` work. The game goes on drawing and playing through a load.

A menu's Save and Load buttons run `keep` and `restore` in a `Command.Service` of the game's own, which reaches the run with [`Screen.run`](ui.md#read-views-hear-events-and-send-actions). Its failure, such as the `Save.StoreFailed` of a page whose storage is full, comes back to the menu as the Command's result.

| Store | Keeps the saves |
| --- | --- |
| `Browser.saves(name)` | In the page's local storage, under the game's name, through a reload |
| `Save.makeMemory()` | In memory, for a test |
| One of your own | Wherever it keeps them: a `Save.StoreShape`, given to `Save.layer` |

- `(yield* Save.Store).slots` lists the slots that hold a save, for a menu of saved games, and `remove(slot)` empties one.
- `Save.write` and `Save.read` fail with `Save.StoreFailed` when the store can't keep or read a slot, and `Save.read` with `Save.LoadRefused` when the slot holds what isn't a save.
- A page's local storage holds about 5 MB for its whole site, and keeps a save as base64 text, a third larger than its bytes.

## Save when the rules ask

```ts
import {
  App,
  Driver,
  Field,
  Save,
  Signal,
  Singleton,
  System,
  Timer,
} from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect } from "effect";

const Level = Singleton.define(
  "game/Level",
  { won: Field.bool },
  { won: false }
);

// The rules say when: once the level is won, and every minute of play.
const LevelEnd = System.tick("game/LevelEnd", function* () {
  if ((yield* Singleton.Read(Level)).won) {
    (yield* Signal.Emitter(Save.Asked)).emit({ slot: "level" });
  }
});
const Autosave = System.tick("game/Autosave", function* () {
  (yield* Signal.Emitter(Save.Asked)).emit({ slot: "auto" });
}).pipe(Timer.every(60));
const Game = App.define({ systems: [LevelEnd, Autosave] });

Browser.runMain(
  Effect.scoped(
    Effect.gen(function* () {
      const run = yield* Driver.start(Game, { hz: 60 });
      yield* Save.autosave(run.app);
      return yield* run.join;
    })
  ).pipe(Effect.provide(Save.layer(Browser.saves("mygame")))),
  { target: document.querySelector("canvas")! }
);
```

The rules ask for a save with the signal `Save.Asked`, which names a slot. `Save.autosave(app)` keeps what they ask for: once the tick that asked has run, between two ticks, it takes the game's save and writes it to each slot asked for. Nothing outside the game watches its world for the moment.

- The save is of the game as the tick that asked left it, and is written before the next tick runs. A handler that `app.dispatch` runs can ask too, and its save is taken once the dispatch has run.
- `Timer.every` keeps the interval in the world, so a replay asks at the same ticks, and a game loaded from the save goes on counting from where it was.
- A save that can't be taken, or a slot the store can't keep, is logged as an error, and the game goes on. The next ask tries again, and [the slot's status](#tell-the-player-whether-the-game-is-saved) says so meanwhile.
- A store of the game's own fails with `Save.StoreFailed` when it can't keep a slot. One that throws in its place has a bug, which isn't caught: the tick that asked dies with it, and so does `Driver.run`.
- A game that nothing autosaves, as a replay or a server, asks and nothing happens.
- It takes an app that ticks by itself. An app that other code steps, as `App.steer` makes it and a session of `@arcadekit/net` holds, doesn't compile given to it, and dies if it is reached all the same: that code may run a tick again, so nothing runs after its ticks. It keeps the saves itself, with `Save.make` and `Save.write`, between two ticks it won't run again.
- It keeps saves for as long as the scope it runs in lasts: in the program's scope, for as long as the game runs.

## Tell the player whether the game is saved

```ts
import { Save, View } from "arcadekit";

// The rules ask with `{ slot: Auto.name }`.
export const Auto = Save.slot("auto");

const Saved = View.define("game/Saved", { label: "" });

export const ShowSaved = View.publish(Saved, function* () {
  return {
    label: Save.match(yield* Save.Status(Auto), {
      Off: () => "",
      Unasked: () => "",
      Saved: () => "Saved",
      Failed: ({ error }) => `Not saved: ${error.message}`,
    }),
  };
});
```

`Save.slot(name)` names a slot. In a frame or input system, `yield*` of it returns what `Save.autosave` last did with the slot, and `Save.match` gives a case for each status, so a [view](ui.md) of it tells the player whether the game is saved:

| Status | The slot |
| --- | --- |
| `Off` | Nothing autosaves the app, so an ask keeps nothing. |
| `Unasked` | The rules haven't asked for it since `Save.autosave` began. |
| `Saved` | It holds the save the rules last asked for. |
| `Failed` | It doesn't hold the save the rules last asked for. `error` is `Save.Refused` when the save couldn't be taken, and `Save.StoreFailed` when the store couldn't keep it. |

A slot that `Save.write` keeps has no status. Like a [setting](settings.md), the status is outside the world: the hash, the log and a save don't hold it, and the tick can't read it.

## Start a game from a save

```ts sketch
const bytes = Save.encode(save); // a Uint8Array, for a file
const read = yield * Save.decode(bytes); // fails with Save.LoadRefused
const again = yield * App.make(Game, { save: read });
```

`Save.encode` writes a short header, the versions and the id as a little JSON text, then the snapshot unchanged. `Save.decode` reads the format arcadekit writes now, 6, and formats 3 to 5, in which no build wrote an id: 5 holds the versions, and 3 and 4 the game's version alone. A save read back has the id its header holds, which format 6 writes. For 100,000 entities with four float fields, a save is 2.8 MB and takes about 0.7 ms.

`App.make(game, { save })` makes a new app that continues the game from a save. Pass the game the save was made with. No plugin's `setup` runs, since the save already holds what each setup spawned. To start a page from a save, give it to `Driver.run`, as in `Driver.run(game, { hz: 60, save })`. A save holds where the game's random sequence had got to, so a seed given with `Seed.withSeed` is ignored when a save is given.

To return the same app to an earlier moment in the same run, use `Timeline.capture(app)` and `Timeline.rewind(app, moment)`, which work in memory. See [capturing and rewinding](capturing-and-rewinding.md).

## Keep a game savable

- **Keep the names of what a save holds.** A save names every component, singleton, state and event it holds. A load finds each by the definition your program has under that name, with no list to register them in. A save that holds a component your program no longer defines fails to load with `"unknown component"`, and the message names it. Rename it with `Migrate.rename`, or drop it with `Migrate.drop`, in a [migration](migrating-saves.md#change-a-save). A later version can then give the old name to something new, as [using a name again](migrating-saves.md#use-a-name-again) shows. A load drops the waiting events of a name your program no longer defines, and the app logs a warning that names them.
- **Change a component's fields as the game needs.** A load fits a save to the game's components, matching fields by name. A field added, removed, put in another order, or widened to a number type that holds each of its values needs no [migration](migrating-saves.md#change-a-component-with-no-migration), and the app logs a warning that lists what the load changed. `Save.fit` returns the list, as [reading what a load changed](migrating-saves.md#read-what-a-load-changed) shows.
- **Change an event's payload as the game needs.** A load drops each waiting event whose schema no longer takes its payload, and keeps the others, as [changing an event with no migration](migrating-saves.md#change-an-event-with-no-migration) says. The warning lists what it dropped. A save holds no signal, so a signal's payload changes freely.
- **Keep what the game is in the middle of in the world.** Work that takes [many ticks](systems.md#spread-work-over-many-ticks), such as a countdown or a wave of enemies, keeps its place in a component, a singleton or a state, so a save holds it.
- **Save after a tick.** A game can't be saved while commands are queued but not applied. A tick applies them at its end.

`Save.make(app)` fails with `Save.Refused`, whose message names the problem, when commands are queued, when a field holds a value that can't be saved, or when a queued action or a waiting event has a payload its schema doesn't take.

These aren't saved: `Field.transient` fields, which are `undefined` after a load, and anything kept outside the world, such as a variable of a module.

## Keep old saves loading

A test that makes its saves with the build it tests can't see a change that stops an old save from loading. Keep the bytes of a save of each build that changed what the game saves, in a folder beside the test, and never write over them. A test loads each with the build of today, and states what a load of it changes:

```ts
import { readFileSync, readdirSync } from "node:fs";

import { describe, expect, it } from "@effect/vitest";
import { App, Save } from "arcadekit";
import { Effect } from "effect";

const Game = App.define({ version: 1 });

const saves = new URL("./saves/", import.meta.url);
const changesOnLoad: Record<string, readonly Save.Change[]> = {
  "1.2.0.save": [
    { _tag: "FieldAdded", component: "game/Ship", field: "shield" },
  ],
  "1.4.0.save": [],
};

describe("each save of an earlier build", () => {
  it("is listed with what a load of it changes", () => {
    expect(readdirSync(saves).toSorted()).toEqual(
      Object.keys(changesOnLoad).toSorted()
    );
  });

  for (const [name, changes] of Object.entries(changesOnLoad)) {
    it.effect(`${name} loads, fitted as it says, and plays on`, () =>
      Effect.gen(function* () {
        const bytes = new Uint8Array(readFileSync(new URL(name, saves)));
        const save = yield* Save.decode(bytes);
        expect((yield* Save.fit(Game, save)).changes).toEqual(changes);
        const app = yield* App.make(Game, { save });
        yield* app.tick(1 / 60);
      })
    );
  }
});
```

Write a build's save once, from the game played from a seed, with `Save.encode(yield* Save.make(app))`, and commit it with the change that made it. Make its app with `Seed.withSeed`, and provide a `SecureRandom` that repeats its bytes, from `effect/crypto`: the app draws the token of its saves' ids from that, so the save's id, and so its bytes, are the same on every run. A later change that makes a load fit an old save another way fails the test, which shows the changes: state them, or give the game a [migration](migrating-saves.md). A save the load refuses fails it with the load's own message.

arcadekit keeps its own saves so. [`packages/arcadekit/test/Corpus.test.ts`](../../../../../packages/arcadekit/test/Corpus.test.ts) loads the saves of a game that holds each component, singleton, state and event of the kit, and the duel and the demo of the examples keep theirs beside their `game.ts`.

## Return to the present from a save

```ts sketch
const tail = yield * Replay.record(app, save); // from the save's tick to now
const present = yield * Replay.verify(tail, Game);
```

The app knows, by a save's id, where in its action log it took the save. Record what the game played since its last save, and replay only that tail to return to the present. The tail holds the save, so replaying it costs the same however long the game has run.

`Replay.record(app, save)` finds a save by its `id`: the one `Save.make` gave, or a copy read back from its bytes, as `Save.read` gives one from a slot. It dies for a save the app didn't take or begin from, and for one its log no longer reaches: the app loaded a save since, or the game went back to before the save and hasn't come to it again, or came to it again past a move or a tick of another length, as a rollback of a session does. A game that undoes a turn back to its save still records since it. An app made from a save starts its own log empty, and a recording of it begins at that save.

A save another app took dies, though it is of the same game at the same tick, unless the app began from it or took a save of the same id at that tick. Two apps given one `SecureRandom` that repeats its bytes draw one token, and their saves share ids: `Replay.record` takes a save of one for the other's save of that id when both say the same tick, and `Replay.verify` is what catches a recording that then doesn't replay. Provide that `SecureRandom` around `App.make`, with `Seed.withSeed`, where a save's bytes must be the same on every run, as a test or a corpus does, and nowhere else.

A save with no id, made by hand as `{ version, world }` or written by a build before format 6, is found only as the very save the app began from: the one given to `App.make` or `Save.load`, or the save they fitted from it, which `Replay.record(app)` holds. Any other save with no id dies, a copy of that one among them, and `Replay.record(app)` records since the save the app began from.

The [replay](replays.md) checks itself against the tail's hash checks, so a save that didn't restore the game exactly is caught at the next hash check. A save whose bytes were changed after it was taken keeps its id, and `Replay.record` checks only that its world says the tick its log has the save at. `Replay.verify` is what catches a tail that doesn't replay.

## Read why a load was refused

`Save.decode`, and `App.make`, `Save.load` and `Save.fit` with a save, fail with `Save.LoadRefused`. Its `problem` identifies the kind of failure, and its message names the component, field or version involved:

| `problem` | The save |
| --- | --- |
| `"not a save"`, `"not a snapshot"` | Isn't a saved game at all |
| `"truncated"`, `"corrupt"` | Is incomplete or damaged |
| `"older format"` | Was written by an earlier version of arcadekit, in a format this one doesn't read |
| `"newer format"` | Was written by a later version of arcadekit |
| `"newer version"` | Was written by a later version of the game, of one of its plugins or of arcadekit. The message says whose |
| `"no migration"` | Is older, and there is no migration from its version, or from a version on the way. The message says whose version it is |
| `"migration failed"` | Is older, and a migration threw. The message says whose migration, from which version, and what it threw |
| `"unknown component"` | Holds a component this program doesn't define, or no longer by that name |
| `"store changed"` | Holds actions queued for the next tick that are not in the form an app saves them in |
| `"unknown store"` | Holds what the world it was loaded into has no store for, such as queued actions in a world with no app |
| `"component changed"` | Holds a component the load can't fit to the game's alone after any migrations ran, as [changing a component with no migration](migrating-saves.md#change-a-component-with-no-migration) lists, or a number other than 0 or 1 where the game has a `Field.bool`. The message names the field and the move of a migration that converts it, or lists the component's fields as saved and as the game has them |

## Read more

- [Settings](settings.md), for what a game keeps that isn't the game.
- [`Save`](/reference/arcadekit/Save) and [`Migrate`](/reference/arcadekit/Migrate) in the API reference.
