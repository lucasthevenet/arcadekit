import { Cause, Exit, Schema } from "effect";

import { Intake } from "./ActionIntake.ts";
import { READER } from "./App/stage.ts";
import type { CommandBuffer } from "./Ecs/commands.ts";
import type { Entity } from "./Ecs/component.ts";
import { readSingleton, readSnapshot, writeSnapshot } from "./Ecs/contents.ts";
import { SnapshotError } from "./Ecs/snapshot.ts";
import type { Spawned } from "./Ecs/Spawned.ts";
import type { Store } from "./Ecs/Store.ts";
import type { World } from "./Ecs/World.ts";
import { EventBus } from "./EventBus.ts";
import { Contents } from "./Migrate.ts";
import type { Migration } from "./Migrate.ts";
import { LoadRefused, Refused } from "./Save.ts";
import type { Fitted, Save } from "./Save.ts";
import { conform } from "./SaveConform.ts";
import { refuseRemovedScopes } from "./StateWorld.ts";

/**
 * The name of the store that holds what an app's change queries have yet to
 * visit, as a snapshot has it: what `world.saveChanges()` returns for the
 * systems of the tick and the handlers, one entry per component and kind of
 * change, `{ component, kind, entries, readers }`.
 *
 * @internal
 */
export const VISITS = "arcadekit/changes";

/** Says what a failed decoding found wrong. */
const describeCause = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};

/**
 * Takes a world as it is, with `take`, to `save` or to `capture`: refused
 * while commands are queued and not applied, and when the world holds what
 * has no saved form.
 *
 * @internal
 */
export const taking = <A>(
  commands: CommandBuffer<Entity | Spawned>,
  to: "save" | "capture",
  take: () => A
): Exit.Exit<A, Refused> => {
  if (commands.size > 0) {
    return Exit.fail(
      new Refused({
        message: `${commands.size} commands are queued and not applied. They are applied at the end of a tick: ${to} after one.`,
      })
    );
  }
  try {
    return Exit.succeed(take());
  } catch (error) {
    if (error instanceof SnapshotError) {
      return Exit.fail(new Refused({ message: error.message }));
    }
    throw error;
  }
};

/**
 * `Save.make(app)`: a save of a world, for a game of a version whose log has a
 * length.
 *
 * @internal
 */
export const takeSave = (
  world: World,
  commands: CommandBuffer<Entity | Spawned>,
  version: number
): Exit.Exit<Save, Refused> =>
  Exit.map(
    taking(commands, "save", () => world.snapshot()),
    (bytes) => ({ version, world: bytes })
  );

/**
 * The version a game is made with: a whole number from 0 up, and 0 when it
 * gives none.
 *
 * @internal
 */
export const versionOf = (given: number | undefined): number => {
  const version = given ?? 0;
  if (!Number.isSafeInteger(version) || version < 0) {
    throw new Error(
      `A game's version must be a whole number from 0 up, and this one is ${version}.`
    );
  }
  return version;
};

const refuse = (
  problem: LoadRefused["problem"],
  message: string
): Exit.Exit<never, LoadRefused> =>
  Exit.fail(new LoadRefused({ problem, message }));

/**
 * `Migrate.migrate`, for a load that runs no Effect: a save brought up to a
 * version of the game, one step at a time.
 *
 * @internal
 */
export const migrated = (
  save: Save,
  version: number,
  migrations: readonly Migration[]
): Exit.Exit<Save, LoadRefused> => {
  if (save.version === version) {
    return Exit.succeed(save);
  }
  if (save.version > version) {
    return refuse(
      "newer version",
      `The save was written by version ${save.version} of the game, and this is version ${version}. A game cannot read what a later version of itself wrote.`
    );
  }
  let contents: Contents;
  try {
    contents = new Contents(readSnapshot(save.world));
  } catch (error) {
    if (error instanceof SnapshotError) {
      return refuse(loading(error), error.message);
    }
    throw error;
  }
  for (let from = save.version; from < version; from++) {
    const one = migrations.find((migration) => migration.from === from);
    if (one === undefined) {
      return refuse(
        "no migration",
        `The save was written by version ${save.version} of the game, and this is version ${version}. There is no migration from version ${from} to version ${from + 1}.`
      );
    }
    try {
      one.migrate(contents);
    } catch (error) {
      return refuse(
        "migration failed",
        `The migration from version ${from} to version ${from + 1} failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  try {
    return Exit.succeed({ version, world: writeSnapshot(contents.world) });
  } catch (error) {
    if (!(error instanceof SnapshotError)) {
      throw error;
    }
    return error.problem === "cannot be saved"
      ? refuse(
          "migration failed",
          `The migrations from version ${save.version} to version ${version} left a world that can't be written back: ${error.message}`
        )
      : refuse(loading(error), error.message);
  }
};

/**
 * Fills an empty world, with the app's stores attached to it, from a save,
 * brought up to a version of the game and fitted to the game's components
 * and events first, and returns the save as it was loaded, with what fitting
 * it changed. It refuses a save whose world holds the tag of a state's value
 * the state no longer has. `App.make`, `Save.load` and `Save.fit` each decide
 * here whether a save loads, and how.
 *
 * @internal
 */
export const into = (
  world: World,
  events: EventBus,
  save: Save,
  version: number,
  migrations: readonly Migration[]
): Exit.Exit<Fitted, LoadRefused> => {
  const current = migrated(save, version, migrations);
  if (Exit.isFailure(current)) {
    return Exit.failCause(current.cause);
  }
  try {
    const fitted = conform(
      current.value.world,
      (name) => world._defined(name),
      (name) => events._defined(name)
    );
    world.load(fitted.bytes);
    return Exit.map(refuseRemovedScopes(world), () => ({
      save:
        fitted.bytes === current.value.world
          ? current.value
          : { ...current.value, world: fitted.bytes },
      changes: fitted.changes,
    }));
  } catch (error) {
    if (!(error instanceof SnapshotError)) {
      throw error;
    }
    return Exit.fail(
      new LoadRefused({
        problem: loading(error),
        message:
          error.problem === "unknown component"
            ? `${error.message} A step of \`Migrate.step\` renames it to its definition with \`renameComponent\`, or removes it with \`removeComponent\`.`
            : error.problem === "unknown store"
              ? `${error.message} A step of \`Migrate.step\` renames them with \`renameEvent\` and \`renameAction\`, and changes their payloads with \`mapPayloads\`.`
              : error.message,
      })
    );
  }
};

/**
 * The first value a save's world holds of a singleton's field, or undefined
 * when it holds none. It reads none of the save's entities.
 *
 * @internal
 */
export const singleton = (
  save: Save,
  component: string,
  field: string
): unknown => readSingleton(save.world, component)?.columns[field]?.[0];

/**
 * What a snapshot holds of the visits: `world.saveChanges()`.
 * @internal
 */
export const VisitsData = Schema.Array(
  Schema.Struct({
    component: Schema.String,
    kind: Schema.Literals(["changed", "added", "removed"]),
    entries: Schema.Array(Schema.Number),
    readers: Schema.Record(Schema.String, Schema.Number),
  })
);

/**
 * Where each system of the tick and each handler has got to in what changed:
 * what its change queries have yet to visit. The world keeps the logs; this
 * puts them in its snapshot, so that a loaded game goes on as the saved one
 * did. The frame and input stages' own places are not the game's: a loaded
 * game has everything still to draw.
 *
 * @internal
 */
export class Visits implements Store<undefined> {
  readonly name = VISITS;
  // Not hashed, and the world's own logs refuse what a frozen world refuses.
  readonly betweenTicks = true;
  private readonly world: World;
  private readonly saved: (reader: string) => boolean;

  /** `saved` says whose place a snapshot holds, by reader. */
  constructor(world: World, saved: (reader: string) => boolean) {
    this.world = world;
    this.saved = saved;
  }

  save(): unknown {
    const saved = this.world.saveChanges(this.saved);
    return saved.length === 0 ? undefined : saved;
  }

  load(data: unknown): void {
    const saved = Schema.decodeUnknownExit(VisitsData)(data);
    if (Exit.isFailure(saved)) {
      throw new SnapshotError(
        "corrupt",
        `The snapshot is damaged: what its change queries had yet to visit is not as a world saves it: ${describeCause(saved.cause)}`
      );
    }
    this.world.restoreChanges(saved.value);
  }

  hashed(): unknown {
    return undefined;
  }

  // A moment's are kept by whoever captures it, who says whose it holds.
  capture(): undefined {
    return undefined;
  }

  rewind(): void {}

  // The world empties its own logs.
  clear(): void {}

  begin(): void {}

  rollback(): void {}

  commit(): void {}

  contents(): unknown {
    return undefined;
  }
}

/**
 * Attaches to a world the stores an app keeps in its world, before the world
 * loads a save, which may hold some of each. The app's log is attached later,
 * since it saves nothing.
 *
 * @internal
 */
export const storesOf = (world: World) => {
  const events = new EventBus(world);
  const intake = new Intake();
  world._attach(intake);
  world._attach(new Visits(world, (reader) => !reader.startsWith(READER)));
  return { events, intake };
};

/**
 * @internal A snapshot's problem as a load meets it. A load reads a snapshot
 * into an empty world, so it never meets the other two, and one that does is
 * a defect.
 */
export const loading = (error: SnapshotError): LoadRefused["problem"] => {
  if (
    error.problem === "world not empty" ||
    error.problem === "cannot be saved"
  ) {
    throw error;
  }
  return error.problem;
};
