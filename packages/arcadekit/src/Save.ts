/**
 * A save is a game captured between two ticks, to continue later: its world
 * as a snapshot, which holds everything that decides what the next tick does,
 * the versions of the kit, of each plugin and of the game that wrote it, and
 * an id, by which the app that took it finds where it took it.
 *
 *   const save = yield* Save.make(app)            // fails with Save.Refused
 *   yield* Save.load(app, save)                   // the same app, where it was
 *
 *   yield* Save.write("slot2", save)               // kept in Save.Store
 *   const saved = yield* Save.read("slot2")        // an Option
 *
 *   const bytes = Save.encode(save)                // for a file or the network
 *   const loaded = yield* Save.decode(bytes)       // fails with Save.LoadRefused
 *   const again = yield* App.make(game, { save: loaded }) // a new app, where it was
 *
 *   const fitted = yield* Save.fit(game, loaded)   // the save a load plays from, and what it changed
 *
 * A save is kept in a slot of `Save.Store`, which a page provides with
 * `Save.layer(Browser.saves(name))` and a test with
 * `Save.layer(Save.makeMemory())`.
 *
 * Its world holds the game's time, the actions queued for the next tick, the
 * events waiting to be read with where each system had read to, and what
 * change queries haven't visited yet. Everything a game is in the middle of
 * is in the world, so the save holds all of it.
 *
 * Everything logged after a save is the game's tail, and
 * `Replay.record(app, save)` records it with the save. Replaying that
 * recording brings the game back to the present, however long it has run:
 *
 *   const tail = yield* Replay.record(app, save)
 *   const present = yield* Replay.verify(tail, game)
 */
import {
  Cause,
  Context,
  Data,
  Effect,
  Exit,
  Layer,
  Option,
  Result,
  Schema,
} from "effect";
import type { Scope } from "effect";

import { said } from "./ActionIntake.ts";
import type * as App from "./App.ts";
import { partsOf } from "./App/Parts.ts";
import type { SnapshotProblem } from "./Ecs/snapshot.ts";
import { World } from "./Ecs/World.ts";
import type { Change } from "./SaveConform.ts";
import { into, storesOf } from "./SaveWorld.ts";
import * as Signal from "./Signal.ts";
import * as System from "./System.ts";
import { lookup, service } from "./Util/lookup.ts";
import type { Given } from "./Util/lookup.ts";

export type { Change } from "./SaveConform.ts";

/**
 * A game captured between two ticks, which `Save.make(app)` makes: its world
 * as a snapshot, the versions of whoever defined what the world holds, the
 * kit, each plugin and the game, and its `id`. `Save.encode` turns it into
 * bytes, `Save.load` puts it back into an app, and `App.make` makes an app
 * from it.
 *
 * A load brings each part of the save up to date with its owner's steps: the
 * kit's first, then each plugin's, dependencies first, then the game's, each
 * from the version the save holds of it. `kit` and `plugins` are optional, so
 * that a save made by hand as `{ version, world }` is one. Such a save, and
 * one that a build before they existed wrote, holds the kit's version 0 and
 * each plugin's 0. `Save.make` always gives both, and so does a load that
 * ran a step.
 *
 * @category Models
 */
export interface Save {
  /**
   * The `version` of the game that wrote the save, as `App.define` was given
   * it, 0 by default. When a save of the version before needs a migration,
   * increment it and give the game one from that version. Whatever the
   * version, a load fits a field added, removed, reordered or widened with
   * no migration, drops the waiting events the game no longer takes, and
   * refuses a change it can't fit alone with `"component changed"`, as
   * `App.Options.version` says. `Save.fit` returns what it changed. A field
   * whose values mean something else is caught only by incrementing the
   * version.
   */
  readonly version: number;
  /**
   * The version of what arcadekit itself defines that the save holds, its
   * components, singletons, states and events and those of its own plugins.
   * It is a count of its own, not the package's version, and goes up when a
   * save of the kit needs a step to load as a later kit means it. A load
   * runs the kit's steps, and refuses with `"newer version"` a save that a
   * later kit wrote. None is 0.
   */
  readonly kit?: number;
  /**
   * The version of each plugin of the game that wrote the save, by its name,
   * as `Plugin.make` was given it, 0 by default: every plugin the game
   * reaches, its plugins' plugins among them. A load runs each plugin's
   * steps from the version listed here under the name the plugin had in the
   * save's version of the game, which a step of the game's gives with
   * `Migrate.rename(plugin, old)`. A plugin the game has that isn't listed
   * under that name was added since, and its steps don't run. A plugin
   * listed that the game no longer has is ignored, unless a plugin of the
   * game had its name in the save's version, which is then read at the
   * version listed. None is every plugin at 0.
   */
  readonly plugins?: Readonly<Record<string, number>>;
  /**
   * The save's id, by which the app that took it finds where in its log it
   * took it, as `Replay.record(app, save)` does: the app's token, then a
   * count. `Save.make` gives one, `Save.encode` writes it, and `Save.fit`,
   * `Save.load`, `App.make` and `Migrate.migrate` keep it in the save they
   * bring up to date. A save made by hand as `{ version, world }` has none,
   * and so has one that a build wrote in a format before 6.
   *
   * Two saves of one game at one tick differ by their ids when one app took
   * both, or two apps drew two tokens: compare their worlds to compare the
   * games. Two apps given one `SecureRandom` that repeats its bytes share
   * ids, as `Save.make` says.
   */
  readonly id?: string;
  /**
   * The world, as `world.snapshot()` writes it. Beside the entities, it holds
   * the game's time, the actions queued for the next tick, the events waiting
   * to be read, and what change queries haven't visited yet.
   */
  readonly world: Uint8Array;
}

/**
 * Saves the game as it is, between ticks, to load later with `Save.load` or
 * `App.make(game, { save })`. The save holds the game's world, which holds
 * its time, the actions queued for the next tick, the events waiting to be
 * read, and what the change queries haven't visited yet. It holds the kit's
 * version, the version of each plugin the game reaches by its name, and the
 * game's. Run it only between ticks, since it dies anywhere else.
 *
 *   const save = yield* Save.make(app)
 *
 * It fails with `Save.Refused`, which names what is in the way: a queued
 * action or a waiting event whose payload its schema doesn't take, a field
 * that holds a value that can't be saved, or commands queued but not applied.
 *
 * **Details**
 *
 * - Each save has an `id`: the app's token, then a count, as
 *   `"9f3a61c204b7e85d-3"`. The app draws its token when it is made, from
 *   `SecureRandom`. Taking a save draws nothing, so it changes neither the
 *   game nor its hash. An app never gives one id twice, nor the id of the
 *   save it plays from, the one it was made from or last loaded.
 * - The app knows where in its log it took each save, by the save's id, so
 *   that `Replay.record(app, save)` records what it played since, given the
 *   save or a copy read back from its bytes. Taking a save hashes none of
 *   its bytes.
 * - Two apps given one `SecureRandom` that repeats its bytes draw one token,
 *   and their saves share ids. `Replay.record(app, save)` takes a save of one
 *   for the other's save of that id when both say the same tick, and
 *   `Replay.verify` is what catches a recording that then doesn't replay.
 *   Provide that `SecureRandom` around `App.make`, with `Seed.withSeed`, where
 *   a save's bytes must be the same on every run, as a test or a corpus does,
 *   and nowhere else.
 * - Two saves of one game at one tick differ by their ids when one app took
 *   both, or two apps drew two tokens. Compare their worlds to compare the
 *   games.
 *
 * @category Constructors
 */
export const make = (
  app: Pick<App.Any, "phase">
): Effect.Effect<Save, Refused> => Effect.suspend(() => partsOf(app).save());

/**
 * Loads a save into an app, in place of the game it plays: the app, its
 * plugins' layers, its frame and input stages, its views and its sound stay
 * as they are, and its game is the one the save holds. The save is brought up
 * to date by the migrations of the kit, of each plugin and of the game first,
 * as `App.make` brings one.
 * Run it only between ticks, since it dies anywhere else.
 *
 *   const save = yield* Save.make(app)
 *   yield* app.tick(1 / 60)
 *   yield* Save.load(app, save)                  // the game where it was saved
 *
 * The app is then the one `App.make(game, { save })` would make, ticks and
 * hashes as that one would, and is played by the same driver. Its action log
 * starts over, as that app's starts empty, and `Replay.record(app)` records
 * from the save. A moment captured before the load is refused by
 * `Timeline.rewind`. The frame and input stages, and code outside the game
 * that reads an event, hear the loaded game from then on, and their change
 * queries visit every entity again.
 *
 * It fails with `Save.LoadRefused` for a save the game can't load, as
 * `App.make` does, and the app is then as it was.
 *
 * **Gotchas**
 *
 * - A steered app, as `App.steer` makes it, has no `tick`, and doesn't
 *   compile here: a load would move the game behind the back of the code
 *   that holds its reins. One reached all the same dies. Make a new app from
 *   the save with `App.steer(game, { save })` instead.
 *
 * @category Running
 */
export const load = (
  app: Pick<App.Any, "phase" | "tick">,
  save: Save
): Effect.Effect<void, LoadRefused> =>
  Effect.suspend(() => partsOf(app).load(save));

/**
 * A save as a load reads it, which `Save.fit` returns: brought up to the
 * versions of the kit, of each plugin and of the game, and fitted to the
 * game's components and events, with what fitting it changed.
 *
 * @category Models
 */
export interface Fitted {
  /**
   * The save as the game loads it, which loads with no change: the very
   * save given when no step ran and nothing was fitted. Once a step ran, it
   * holds the versions of the kit, of each plugin and of the game as they
   * are.
   */
  readonly save: Save;
  /** What the load changed to fit the save, in the order it warns of them. */
  readonly changes: readonly Change[];
}

/**
 * Reads a save as `App.make(game, { save })` and `Save.load` would, and makes
 * no app: it brings the save up to date as a load does, fits it to the
 * components and events the program defines, and returns what the load would
 * play from with each change it made, which a load only logs. It fails with
 * the `Save.LoadRefused` the load would fail with.
 *
 *   const fitted = yield* Save.fit(game, save)
 *   for (const change of fitted.changes) {
 *     if (change._tag === "FieldDropped") {
 *       yield* Effect.log(`${change.component} lost ${change.field}`)
 *     }
 *   }
 *
 * A test that keeps a game's old saves loading decodes each with
 * `Save.decode` and expects the changes `Save.fit` returns.
 *
 * @typeParam G the game: its version, its migrations and its plugins
 *
 * @category Running
 */
export const fit = <
  G extends Pick<
    App.Game<App.Systems, App.Handlers, App.Plugins>,
    "version" | "migrations" | "plugins"
  >,
>(
  game: G,
  save: Save
): Exit.Exit<Fitted, LoadRefused> => {
  const world = new World();
  return into(world, storesOf(world).events, save, game);
};

/**
 * The game can't be saved as it is. Its message names the cause: a queued
 * action or a waiting event whose payload its schema doesn't take, a field
 * that holds a value that can't be saved, or a command still queued.
 *
 * @category Errors
 */
export class Refused extends Data.TaggedError("SaveRefused")<{
  readonly message: string;
}> {}

/**
 * A save couldn't be loaded. `problem` names the kind of failure:
 *
 * - one of a snapshot's problems that a load meets, such as `"corrupt"`,
 *   `"unknown component"`, or `"component changed"` for a component the load
 *   can't fit to the game's alone, as `App.Options.version` says;
 * - `"not a save"`: the bytes aren't a saved game at all;
 * - `"older format"`: an earlier version of arcadekit wrote the save, in a
 *   format this version doesn't read;
 * - `"newer version"`: a later version of the kit, of a plugin or of the
 *   game wrote the save;
 * - `"no migration"`: an earlier version of the kit, of a plugin or of the
 *   game wrote it, and it has no migration from that version;
 * - `"migration failed"`: a migration threw, or left a value that can't be
 *   saved.
 *
 * The message of the last three names whose version it is: the kit's, a
 * plugin's by its name, or the game's.
 *
 * A load drops an event waiting to be read that the game no longer defines,
 * or one in a form its schema no longer takes, as `App.Options.version`
 * says, and `Save.fit` lists it. The snapshot's `"store changed"` is then a
 * save whose actions queued for the next tick are not in the form an app
 * saves them in.
 *
 * @category Errors
 */
export class LoadRefused extends Data.TaggedError("SaveLoadRefused")<{
  readonly problem:
    | Exclude<SnapshotProblem, "world not empty" | "cannot be saved">
    | "not a save"
    | "older format"
    | "newer version"
    | "no migration"
    | "migration failed";
  readonly message: string;
}> {}

/** "AKSV": arcadekit save. */
const MAGIC = 0x56534b41;
// 2: the game's time, its queued actions and its waiting events are in the
// world, not beside it. 3: so is where each system had read the events to,
// and what its change queries had yet to visit. 4: no length of the log that
// made it, which format 3 held and which a save of 3 is read without. 5: the
// kit's version and each plugin's. 6: the save's id, which no build wrote in
// an earlier format.
const FORMAT = 6;
/** The oldest format this version reads. */
const OLDEST = 3;

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const Header = Schema.fromJsonString(
  Schema.Struct({
    version: Count,
    kit: Schema.optionalKey(Count),
    plugins: Schema.optionalKey(Schema.Record(Schema.String, Count)),
    id: Schema.optionalKey(Schema.String),
  })
);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

/**
 * Encodes a save as bytes, in format 6: a short header, everything but the
 * world as JSON text, its versions and its id `{ version, kit, plugins, id }`,
 * then the world's snapshot unchanged. A copy that `Save.decode` reads back
 * has the save's id, by which `Replay.record(app, save)` finds it as it finds
 * the save. A save with no id writes none.
 *
 * @category Codecs
 */
export const encode = (save: Save): Uint8Array => {
  const { version, kit, plugins, id, world } = save;
  const json = textEncoder.encode(
    JSON.stringify({ version, kit, plugins, id })
  );
  const bytes = new Uint8Array(12 + json.length + world.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, FORMAT, true);
  view.setUint32(8, json.length, true);
  bytes.set(json, 12);
  bytes.set(world, 12 + json.length);
  return bytes;
};

const refuse = (
  problem: LoadRefused["problem"],
  message: string
): Exit.Exit<never, LoadRefused> =>
  Exit.fail(new LoadRefused({ problem, message }));

/**
 * Decodes a save from bytes. It checks the save's own structure. The world
 * inside is checked when the save is loaded. It reads formats 3 to 6. A save
 * read back has the id its header holds, if any: format 6 writes one, and no
 * build wrote one in an earlier format.
 *
 * Fails with `LoadRefused`: `"not a save"`, `"older format"` or
 * `"newer format"` for a save written by an earlier or a later version of
 * arcadekit, `"truncated"` or `"corrupt"`.
 *
 * @category Codecs
 */
export const decode = (bytes: Uint8Array): Exit.Exit<Save, LoadRefused> => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || view.getUint32(0, true) !== MAGIC) {
    return refuse("not a save", "These bytes are not a saved game.");
  }
  const format = view.getUint32(4, true);
  if (format < OLDEST || format > FORMAT) {
    return refuse(
      format < OLDEST ? "older format" : "newer format",
      `The save is in format ${format}, and this version reads formats ${OLDEST} to ${FORMAT}.`
    );
  }
  const length = view.getUint32(8, true);
  if (length > bytes.length - 12) {
    return refuse("truncated", "The save ends short of what it says it holds.");
  }
  let text: string;
  try {
    text = textDecoder.decode(bytes.subarray(12, 12 + length));
  } catch {
    return refuse("corrupt", "The save is damaged: its text is not text.");
  }
  const header = Schema.decodeExit(Header)(text);
  if (Exit.isFailure(header)) {
    const error = Cause.squash(header.cause);
    return refuse(
      "corrupt",
      `The save is damaged: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  return Exit.succeed({ ...header.value, world: bytes.slice(12 + length) });
};

// --- slots: where a program keeps its saves ----------------------------------------

/**
 * Where a program keeps its saves, each as its bytes under the name of its
 * slot. A page keeps them in its local storage, with `Browser.saves(name)`,
 * and a test in memory, with `Save.makeMemory()`.
 *
 * A store of the game's own fails with `Save.StoreFailed` when it can't do
 * what it is asked, as `Browser.saves` does for a page whose storage is full.
 * What it throws is a defect.
 *
 * @category Services
 */
export interface StoreShape {
  /** Returns the bytes a slot holds, or undefined for an empty slot. */
  readonly get: (
    slot: string
  ) => Effect.Effect<Uint8Array | undefined, StoreFailed>;
  /** Keeps bytes in a slot, in place of what it held. */
  readonly set: (
    slot: string,
    bytes: Uint8Array
  ) => Effect.Effect<void, StoreFailed>;
  /** Empties a slot. An empty slot stays empty. */
  readonly remove: (slot: string) => Effect.Effect<void, StoreFailed>;
  /** The slots that hold something, by name. */
  readonly slots: Effect.Effect<readonly string[], StoreFailed>;
}

/**
 * Where a program keeps its saves, which `Save.layer` provides, for
 * `Save.write` and `Save.read`. It is code outside the game that saves to a
 * slot and loads from one, between ticks.
 *
 * @category Services
 */
export class Store extends Context.Service<Store, StoreShape>()(
  "arcadekit/Save.Store"
) {}

/**
 * Returns a layer that provides where saves are kept, such as
 * `Browser.saves(name)` in a page or `Save.makeMemory()` in a test, as
 * `Save.Store`.
 *
 * @category Layers
 */
export const layer = (store: StoreShape): Layer.Layer<Store> =>
  Layer.succeed(Store, store);

/**
 * Makes a store of saves in memory, for a test or a tool. Two layers given
 * one store share its slots, as two visits to a page share its storage.
 *
 * @category Testing
 */
export const makeMemory = (): StoreShape => {
  const slots = new Map<string, Uint8Array>();
  return {
    get: (slot) => Effect.sync(() => slots.get(slot)?.slice()),
    set: (slot, bytes) =>
      Effect.sync(() => {
        slots.set(slot, bytes.slice());
      }),
    remove: (slot) =>
      Effect.sync(() => {
        slots.delete(slot);
      }),
    slots: Effect.sync(() => [...slots.keys()]),
  };
};

/**
 * Where saves are kept couldn't do what it was asked, such as a page whose
 * storage is full or turned off.
 *
 * @category Errors
 */
export class StoreFailed extends Data.TaggedError("SaveStoreFailed")<{
  /** The slot it was asked about, if one. */
  readonly slot: string | undefined;
  readonly message: string;
}> {}

/**
 * Keeps a save in a slot of `Save.Store`, as its bytes, in place of what the
 * slot held.
 *
 *   yield* Save.write("slot2", yield* Save.make(app))
 *
 * It fails with `Save.StoreFailed` when the store can't keep it, as when a
 * page's storage is full.
 *
 * @category Running
 */
export const write = Effect.fn("Save.write")(function* (
  slot: string,
  save: Save
) {
  const store = yield* Store;
  yield* store.set(slot, encode(save));
});

/**
 * Reads the save a slot of `Save.Store` holds, or none for an empty slot.
 *
 *   const saved = yield* Save.read("slot2")
 *   if (Option.isSome(saved)) yield* Save.load(app, saved.value)
 *
 * It fails with `Save.LoadRefused` when what the slot holds isn't a save this
 * version of arcadekit reads, as `Save.decode` does, and with
 * `Save.StoreFailed` when the store can't be read. Whether the game loads the
 * save is checked when it is loaded.
 *
 * @category Running
 */
export const read = Effect.fn("Save.read")(function* (slot: string) {
  const store = yield* Store;
  const bytes = yield* store.get(slot);
  if (bytes === undefined) {
    return Option.none<Save>();
  }
  return Option.some(yield* decode(bytes));
});

// --- a save the game asks for -------------------------------------------------------

/**
 * Asks for a save of the game in a slot, from its rules: the app takes it
 * once the tick that asked for it has run, and keeps it in the slot, when
 * `Save.autosave` keeps the app's saves. It is a signal, which the world
 * never holds: a replay asks again, the save taken holds no ask, and a game
 * whose saves nothing keeps asks for nothing.
 *
 *   const LevelEnd = State.onEnter(Level, "won", "game/LevelEnd", function* () {
 *     (yield* Signal.Emitter(Save.Asked)).emit({ slot: "auto" })
 *   })
 *   const Every = System.tick("game/Autosave", function* () {
 *     (yield* Signal.Emitter(Save.Asked)).emit({ slot: "auto" })
 *   }).pipe(Timer.every(60))
 *
 * @category Events
 */
export const Asked = Signal.define(
  "arcadekit/Save.Asked",
  Schema.Struct({ slot: Schema.String })
);

/**
 * Keeps the saves a game asks for with `Save.Asked`, for as long as the scope
 * it runs in lasts: after each tick and each dispatched action in which the
 * rules asked, it takes the game's save and writes it to each slot they asked
 * for, in `Save.Store`. Nothing outside the game watches its world for the
 * moment: the rules say when.
 *
 *   const run = yield* Driver.start(Game, { hz: 60 })
 *   yield* Save.autosave(run.app)   // with Save.layer(Browser.saves("mygame"))
 *
 * **Details**
 *
 * - The save is taken between two ticks, of the game as the tick that asked
 *   left it, and written before the next tick runs. A tick in which the rules
 *   ask for nothing runs nothing for it.
 * - A save that can't be taken, or a slot the store can't keep, is logged as
 *   an error with what went wrong, and the game goes on. The slot's status,
 *   which `Save.Status` returns, says so to the game's UI until a later ask
 *   keeps it.
 * - A store that throws, or dies, in place of failing with `Save.StoreFailed`
 *   has a bug, and its defect isn't caught: the tick or the dispatch that
 *   asked dies with it, and so does `Driver.run`.
 *
 * **Gotchas**
 *
 * - A steered app, as `App.steer` makes it, has no `tick`, and doesn't
 *   compile here: only its reins run its tick, and `reins.tick` runs nothing
 *   after it, since the code that holds them may run the same tick again.
 *   One reached all the same dies, and its slots' status stays `Off`. That
 *   code keeps the game's saves instead: between two ticks it won't run
 *   again, it takes one with `Save.make(reins.app)` and keeps it with
 *   `Save.write`.
 *
 * @category Running
 */
export const autosave = (
  app: Pick<App.Any, "phase" | "tick">
): Effect.Effect<void, never, Store | Scope.Scope> =>
  Effect.gen(function* () {
    const { after, events, locals, steered } = partsOf(app);
    if (steered) {
      throw new Error(
        "Save.autosave() was called on an app steered with App.steer. Only its reins run a tick, and reins.tick runs nothing after it, since the code that holds them may run the same tick again: no save the game asks for would be kept. Have that code keep them instead: between two ticks it won't run again, take the save with Save.make(reins.app) and keep it with Save.write(slot, save)."
      );
    }
    if (app.phase !== "idle") {
      throw new Error(
        "Save.autosave() was called while the app was running something. The saves of a game are kept from between two ticks."
      );
    }
    const store = yield* Store;
    const asked = events.handle(Asked);
    const autosaves = locals.get(Autosaves);
    const keep = Effect.fnUntraced(function* (slots: readonly string[]) {
      const taken = yield* Effect.result(make(app));
      if (Result.isFailure(taken)) {
        const error = taken.failure;
        for (const slot of slots) {
          autosaves.slots.set(slot, SlotStatus.Failed({ error }));
        }
        return yield* Effect.logError(
          `Save.autosave could not take the save the game asked for in ${slots.map((slot) => `"${slot}"`).join(", ")}: ${said(error)}`
        );
      }
      const bytes = encode(taken.success);
      for (const slot of slots) {
        const kept = yield* Effect.result(store.set(slot, bytes));
        if (Result.isSuccess(kept)) {
          autosaves.slots.set(slot, SAVED);
          continue;
        }
        const error = kept.failure;
        autosaves.slots.set(slot, SlotStatus.Failed({ error }));
        yield* Effect.logError(
          `Save.autosave could not keep the save the game asked for in "${slot}": ${said(error)}`
        );
      }
    });
    const step = (): Effect.Effect<void> | undefined => {
      const asks = asked.read();
      return asks.length === 0
        ? undefined
        : keep([...new Set(asks.map(({ slot }) => slot))]);
    };
    after.add(step);
    autosaves.keeping++;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        after.delete(step);
        if (--autosaves.keeping === 0) {
          autosaves.slots.clear();
        }
      })
    );
  });

/**
 * What `Save.autosave` did with a slot of an app, which `yield*` of
 * `Save.slot(name)` returns in a frame or an input system.
 *
 * @category Models
 */
export type SlotStatus = Data.TaggedEnum<{
  /** No `Save.autosave` keeps the app's saves, so an ask keeps nothing. */
  Off: {};
  /** The game hasn't asked for a save in the slot since `Save.autosave` began. */
  Unasked: {};
  /** The slot holds the save the game last asked for in it. */
  Saved: {};
  /**
   * The slot doesn't hold the save the game last asked for in it: `Save.Refused`
   * when the save couldn't be taken, `Save.StoreFailed` when the store couldn't
   * keep it. It is logged as well.
   */
  Failed: { readonly error: Refused | StoreFailed };
}>;

const SlotStatus = Data.taggedEnum<SlotStatus>();

/**
 * What `Save.match` does with each status of a slot: a function for each
 * `_tag`, given the status of that tag.
 *
 * @category Type-level
 */
export type SlotStatusCases<R> = {
  readonly [K in SlotStatus["_tag"]]: (
    status: Extract<SlotStatus, { readonly _tag: K }>
  ) => R;
};

/**
 * Returns what the case of a slot's status returns, one function for each of
 * the four:
 *
 *   const label = Save.match(yield* Save.Status(Auto), {
 *     Off: () => "",
 *     Unasked: () => "",
 *     Saved: () => "Saved",
 *     Failed: ({ error }) => `Not saved: ${error.message}`,
 *   })
 *
 * A status that a later version adds is a case that doesn't compile until it
 * is given.
 *
 * @category Utilities
 */
export const match: {
  <R>(cases: SlotStatusCases<R>): (status: SlotStatus) => R;
  <R>(status: SlotStatus, cases: SlotStatusCases<R>): R;
} = SlotStatus.$match;

const OFF = SlotStatus.Off();
const UNASKED = SlotStatus.Unasked();
const SAVED = SlotStatus.Saved();

const Autosaves = System.local(() => ({
  keeping: 0,
  slots: new Map<string, SlotStatus>(),
}));

/**
 * A slot of `Save.Store`, by its name, as `Save.slot` makes it. In a frame or
 * an input system, `yield* Save.Status(slot)` returns its status in the app.
 *
 * @category Models
 */
export class Slot {
  constructor(
    /** The slot's name, which `Save.Asked`, `Save.write` and `Save.read` take. */
    readonly name: string
  ) {}
}

const statusOf = (given: Given, slot: Slot): SlotStatus => {
  const autosaves = service(given, System.Locals).get(Autosaves);
  return autosaves.keeping === 0
    ? OFF
    : (autosaves.slots.get(slot.name) ?? UNASKED);
};

/**
 * Asks for a slot's status in the app, which says what `Save.autosave` did
 * with the save the game last asked for in it. A frame or an input system
 * can ask.
 *
 *   const status = yield* Save.Status(Auto)
 *
 * @category Capabilities
 */
export const Status = (
  slot: Slot
): Effect.Effect<SlotStatus, never, System.Locals> => lookup(statusOf, slot);

/**
 * Names a slot of `Save.Store`, whose status a frame or an input system reads
 * to tell the player whether the game is saved:
 *
 *   const Auto = Save.slot("auto")
 *
 *   const Every = System.tick("game/Autosave", function* () {
 *     (yield* Signal.Emitter(Save.Asked)).emit({ slot: Auto.name })
 *   }).pipe(Timer.every(60))
 *
 *   const ShowSaved = View.publish(Saved, function* () {
 *     return Save.match(yield* Save.Status(Auto), {
 *       Off: () => "",
 *       Unasked: () => "",
 *       Saved: () => "Saved",
 *       Failed: ({ error }) => `Not saved: ${error.message}`,
 *     })
 *   })
 *
 * **Details**
 *
 * - The status says what `Save.autosave` did. `Save.write` doesn't change it.
 * - It is outside the world, as a setting is: the game's hash, log and saved
 *   world are the same whatever the store did, and a load or a rewind leaves
 *   it as it is. Each app has its own.
 * - A system of the tick, an action's handler and a plugin's setup that yield
 *   it don't compile, since a replay has no store.
 *
 * @category Constructors
 */
export const slot = (name: string): Slot => new Slot(name);
