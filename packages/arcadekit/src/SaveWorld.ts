import { Cause, Exit, Schema } from "effect";

import { Intake } from "./ActionIntake.ts";
import type * as App from "./App.ts";
import { READER } from "./App/stage.ts";
import type { CommandBuffer } from "./Ecs/commands.ts";
import type { Entity } from "./Ecs/component.ts";
import { readSingleton, readSnapshot, writeSnapshot } from "./Ecs/contents.ts";
import type { SnapshotContents } from "./Ecs/contents.ts";
import { SnapshotError } from "./Ecs/snapshot.ts";
import type { Spawned } from "./Ecs/Spawned.ts";
import type { Store } from "./Ecs/Store.ts";
import type { World } from "./Ecs/World.ts";
import { EventBus } from "./EventBus.ts";
import type { Migration } from "./Migrate.ts";
import { Names, makeMoves } from "./MigrateMoves.ts";
import { flatten } from "./PluginOrder.ts";
import { LoadRefused, Refused } from "./Save.ts";
import type { Fitted, Save } from "./Save.ts";
import { conform } from "./SaveConform.ts";
import { KIT } from "./SaveVersions.ts";
import type { Owner } from "./SaveVersions.ts";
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
 * What a save holds beside its world: the game's version, the kit's, and
 * each plugin's by name.
 *
 * @internal
 */
export type Versions = Omit<Required<Save>, "world">;

/**
 * A game as the owners of what its saves hold: its own version and steps,
 * and its plugins with theirs.
 *
 * @internal
 */
export type Owners = Pick<
  App.Game<App.Systems, App.Handlers, App.Plugins>,
  "version" | "migrations" | "plugins"
>;

/**
 * The versions a game's saves hold: its own, the kit's, and that of every
 * plugin it reaches.
 *
 * @internal
 */
export const versionsOf = (game: Owners, kit: Owner = KIT): Versions => ({
  version: game.version,
  kit: kit.version,
  plugins: Object.fromEntries(
    flatten(game.plugins).map(({ name, version }) => [name, version])
  ),
});

/**
 * `Save.make(app)`: a save of a world, with the versions of the game that
 * took it.
 *
 * @internal
 */
export const takeSave = (
  world: World,
  commands: CommandBuffer<Entity | Spawned>,
  versions: Versions
): Exit.Exit<Save, Refused> =>
  Exit.map(
    taking(commands, "save", () => world.snapshot()),
    (bytes) => ({ ...versions, world: bytes })
  );

const refuse = (
  problem: LoadRefused["problem"],
  message: string
): Exit.Exit<never, LoadRefused> =>
  Exit.fail(new LoadRefused({ problem, message }));

interface Track {
  readonly owner: string;
  readonly from: number;
  readonly to: number;
  readonly migrations: readonly Migration[];
}

/** A step of an owner's migrations, from a version to the next. */
interface Step {
  readonly owner: string;
  readonly from: number;
  readonly migration: Migration;
}

const failed = ({ owner, from }: Step, error: unknown) =>
  refuse(
    "migration failed",
    `The migration of ${owner} from version ${from} to version ${from + 1} failed: ${error instanceof Error ? error.message : String(error)}`
  );

/**
 * What each of a sequence of steps is told: the name the save holds each
 * definition, field and state's value under just after the step, its name
 * now undone by the renames of every step after it, from the last. It
 * refuses the save for a step whose renames `Names.before` refuses.
 */
const namesOf = (steps: readonly Step[]): Exit.Exit<Names[], LoadRefused> => {
  const told: Names[] = [];
  let names = Names.now;
  for (const step of steps.toReversed()) {
    told.unshift(names);
    try {
      names = names.before(step.migration.moves);
    } catch (error) {
      return failed(step, error);
    }
  }
  return Exit.succeed(told);
};

const tracksOf = (save: Save, game: Owners, kit: Owner): Track[] => {
  const listed = save.plugins;
  return [
    {
      owner: "the kit",
      from: save.kit ?? 0,
      to: kit.version,
      migrations: kit.migrations,
    },
    ...flatten(game.plugins)
      .filter(({ name }) => listed === undefined || Object.hasOwn(listed, name))
      .map(({ name, version, migrations }) => ({
        owner: `the plugin "${name}"`,
        from: listed?.[name] ?? 0,
        to: version,
        migrations,
      })),
    {
      owner: "the game",
      from: save.version,
      to: game.version,
      migrations: game.migrations,
    },
  ];
};

/**
 * Runs the steps of each track on a save, in turn. `after` are steps that
 * follow them and don't run, whose renames still name what the save holds.
 */
const stepped = (
  save: Save,
  tracks: readonly Track[],
  reached: Partial<Versions>,
  after: readonly Step[]
): Exit.Exit<Save, LoadRefused> => {
  const steps: Step[] = [];
  for (const { owner, from, to, migrations } of tracks) {
    if (from > to) {
      return refuse(
        "newer version",
        `The save was written by version ${from} of ${owner}, and this is version ${to}. An earlier version cannot read what a later one wrote.`
      );
    }
    for (let at = from; at < to; at++) {
      const migration = migrations.find((one) => one.from === at);
      if (migration === undefined) {
        return refuse(
          "no migration",
          `The save was written by version ${from} of ${owner}, and this is version ${to}. There is no migration from version ${at} to version ${at + 1}.`
        );
      }
      steps.push({ owner, from: at, migration });
    }
  }
  if (steps.length === 0) {
    return Exit.succeed(save);
  }
  const told = namesOf([...steps, ...after]);
  if (Exit.isFailure(told)) {
    return Exit.failCause(told.cause);
  }
  let contents: SnapshotContents;
  try {
    contents = readSnapshot(save.world);
  } catch (error) {
    if (error instanceof SnapshotError) {
      return refuse(loading(error), error.message);
    }
    throw error;
  }
  for (const [at, step] of steps.entries()) {
    try {
      makeMoves(contents, step.migration.moves, told.value[at]!);
    } catch (error) {
      return failed(step, error);
    }
  }
  try {
    return Exit.succeed({
      ...save,
      ...reached,
      world: writeSnapshot(contents),
    });
  } catch (error) {
    if (!(error instanceof SnapshotError)) {
      throw error;
    }
    const ran = tracks
      .filter(({ from, to }) => from < to)
      .map(
        ({ owner, from, to }) =>
          `${owner} from version ${from} to version ${to}`
      );
    return error.problem === "cannot be saved"
      ? refuse(
          "migration failed",
          `The migrations of ${ran.join(", ")} left a world that can't be written back: ${error.message}`
        )
      : refuse(loading(error), error.message);
  }
};

/**
 * `Migrate.migrate` as an `Exit`: a save brought up to a version of the game
 * by the game's steps alone, with the names of that version.
 *
 * @internal
 */
export const migrated = (
  save: Save,
  version: number,
  migrations: readonly Migration[]
): Exit.Exit<Save, LoadRefused> => {
  // The steps from that version on, as a load finds them, up to the first
  // version with none.
  const after: Step[] = [];
  for (let from = version; ; from++) {
    const migration = migrations.find((one) => one.from === from);
    if (migration === undefined) {
      break;
    }
    after.push({ owner: "the game", from, migration });
  }
  return stepped(
    save,
    [{ owner: "the game", from: save.version, to: version, migrations }],
    { version },
    after
  );
};

/**
 * Fills an empty world, with the app's stores attached to it, from a save,
 * brought up to the game's versions and fitted to its components and events
 * first, and returns the save as it was loaded, with what fitting it changed.
 *
 * @internal
 */
export const into = (
  world: World,
  events: EventBus,
  save: Save,
  game: Owners,
  kit: Owner = KIT
): Exit.Exit<Fitted, LoadRefused> => {
  const current = stepped(
    save,
    tracksOf(save, game, kit),
    versionsOf(game, kit),
    []
  );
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
            ? `${error.message} A step of \`Migrate.step\` renames it to its definition with \`Migrate.rename\`, or drops it with \`Migrate.drop\`.`
            : error.problem === "unknown store"
              ? `${error.message} A step of \`Migrate.step\` takes it out of \`world.stores\` with \`Migrate.edit\`.`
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
 * loads a save, which may hold some of each.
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
