import { Cause, Exit, Schema } from "effect";

import { Intake } from "./ActionIntake.ts";
import type * as App from "./App.ts";
import { READER } from "./App/stage.ts";
import { placesOf } from "./Ecs/changes.ts";
import type { SavedChanges } from "./Ecs/changes.ts";
import type { CommandBuffer } from "./Ecs/commands.ts";
import type { Entity } from "./Ecs/component.ts";
import { readSingleton, readSnapshot, writeSnapshot } from "./Ecs/contents.ts";
import type { SnapshotContents } from "./Ecs/contents.ts";
import { SnapshotError } from "./Ecs/snapshot.ts";
import type { Spawned } from "./Ecs/Spawned.ts";
import type { Encoded, Store } from "./Ecs/Store.ts";
import type { World, Moment as WorldMoment } from "./Ecs/World.ts";
import { EventBus } from "./EventBus.ts";
import type { Migration } from "./Migrate.ts";
import { Names, makeMoves, refuseTwoNames } from "./MigrateMoves.ts";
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
 * What a save holds beside its world and its id: the game's version, the
 * kit's, and each plugin's by name.
 *
 * @internal
 */
export type Versions = Omit<Required<Save>, "world" | "id">;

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
 * A save of a world, with the versions of the game that took it and no id:
 * `Save.make(app)` takes it here, then the app's log gives it its id.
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

/** A step, with the names the save holds just after it. */
interface Run {
  readonly step: Step;
  readonly names: Names;
}

/**
 * The runs of steps, with the names of the steps `pending` after them, which
 * a later migration runs.
 */
const runsOf = (
  steps: readonly Step[],
  pending: readonly Step[]
): Exit.Exit<Run[], LoadRefused> => {
  const runs: Run[] = [];
  let names = Names.now;
  for (const step of [...steps, ...pending].toReversed()) {
    try {
      refuseTwoNames(step.migration.moves);
      names.refuseRenamesOfAddedAfterLaterStep(step.migration.moves);
    } catch (error) {
      return failed(step, error);
    }
    runs.unshift({ step, names });
    names = names.undo(step.migration);
  }
  return Exit.succeed(runs.slice(0, steps.length));
};

/**
 * The tracks of a load, in the order it runs them: the kit's, each plugin's
 * that the save lists, under the name it had in the save's version of the
 * game, and the game's. A save that the game's steps can't bring up to date
 * has no plugin's track, so the load refuses it for the game, after the kit.
 * A plugin that a step renames and that a later step finds added after it is
 * read as added since, and the load is refused only when the save is old
 * enough to run the step that renames it.
 */
const tracksOf = (save: Save, game: Owners, kit: Owner): Track[] => {
  const ofKit: Track = {
    owner: "the kit",
    from: save.kit ?? 0,
    to: kit.version,
    migrations: kit.migrations,
  };
  const ofGame: Track = {
    owner: "the game",
    from: save.version,
    to: game.version,
    migrations: game.migrations,
  };
  const gameSteps = stepsOf(ofGame);
  if (Exit.isFailure(gameSteps)) {
    return [ofKit, ofGame];
  }
  const names = gameSteps.value.reduceRight(
    (after, { migration }) => after.undo(migration),
    Names.now
  );
  const listed = save.plugins;
  return [
    ofKit,
    ...flatten(game.plugins).flatMap(
      ({ name, version, migrations }): Track[] => {
        const owner = `the plugin "${name}"`;
        if (listed === undefined) {
          return [{ owner, from: 0, to: version, migrations }];
        }
        const as = names.pluginUnlessAddedAfterLaterStep(name);
        if (as === undefined || !Object.hasOwn(listed, as)) {
          return [];
        }
        return [
          {
            owner: as === name ? owner : `${owner} listed as "${as}"`,
            from: listed[as]!,
            to: version,
            migrations,
          },
        ];
      }
    ),
    ofGame,
  ];
};

/** The steps of a track, or the refusal of a load that is missing one. */
const stepsOf = ({
  owner,
  from,
  to,
  migrations,
}: Track): Exit.Exit<Step[], LoadRefused> => {
  if (from > to) {
    return refuse(
      "newer version",
      `The save was written by version ${from} of ${owner}, and this is version ${to}. An earlier version cannot read what a later one wrote.`
    );
  }
  const steps: Step[] = [];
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
  return Exit.succeed(steps);
};

const stepped = (
  save: Save,
  steps: readonly Step[],
  pending: readonly Step[],
  reached: Partial<Versions>
): Exit.Exit<Save, LoadRefused> => {
  if (steps.length === 0) {
    return Exit.succeed(save);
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
  const runs = runsOf(steps, pending);
  if (Exit.isFailure(runs)) {
    return Exit.failCause(runs.cause);
  }
  const plugins = save.plugins === undefined ? undefined : { ...save.plugins };
  for (const { step, names } of runs.value) {
    try {
      makeMoves(contents, step.migration.moves, names, plugins);
    } catch (error) {
      return failed(step, error);
    }
  }
  try {
    return Exit.succeed({
      ...save,
      ...(plugins === undefined ? {} : { plugins }),
      ...reached,
      world: writeSnapshot(contents),
    });
  } catch (error) {
    if (!(error instanceof SnapshotError)) {
      throw error;
    }
    const ran = [...new Set(steps.map(({ owner }) => owner))].map((owner) => {
      const its = steps.filter((step) => step.owner === owner);
      return `${owner} from version ${its[0]!.from} to version ${its.at(-1)!.from + 1}`;
    });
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
 * by the game's steps alone, with the names of that version, its plugins'
 * among them.
 *
 * @internal
 */
export const migrated = (
  save: Save,
  version: number,
  migrations: readonly Migration[]
): Exit.Exit<Save, LoadRefused> => {
  const game = { owner: "the game", from: save.version, migrations };
  const steps = stepsOf({ ...game, to: version });
  if (Exit.isFailure(steps)) {
    return Exit.failCause(steps.cause);
  }
  if (steps.value.length === 0) {
    return Exit.succeed(save);
  }
  const last = Math.max(version, ...migrations.map(({ from }) => from + 1));
  const through = stepsOf({ ...game, to: last });
  if (Exit.isFailure(through)) {
    return Exit.failCause(through.cause);
  }
  return stepped(save, steps.value, through.value.slice(steps.value.length), {
    version,
  });
};

/**
 * Fills an empty world, with the app's stores attached to it, from a save,
 * brought up to the game's versions and fitted to its components and messages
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
  const steps: Step[] = [];
  for (const track of tracksOf(save, game, kit)) {
    const its = stepsOf(track);
    if (Exit.isFailure(its)) {
      return Exit.failCause(its.cause);
    }
    steps.push(...its.value);
  }
  const current = stepped(save, steps, [], versionsOf(game, kit));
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
 * did. Its moment holds every reader's place, the frame and input stages'
 * among them, and a snapshot holds the places of the readers `saved`
 * accepts: the frame and input stages' own places are not the game's, and a
 * loaded game has everything still to draw.
 *
 * @internal
 */
export class Visits implements Store<readonly SavedChanges[]> {
  readonly name = VISITS;
  // The world's own logs refuse what a frozen world refuses.
  readonly betweenTicks = true;
  readonly hashed = false;
  private readonly world: World;
  private readonly saved: (reader: string) => boolean;

  /** `saved` says whose place a snapshot holds, by reader. */
  constructor(world: World, saved: (reader: string) => boolean) {
    this.world = world;
    this.saved = saved;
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

  /** Every reader's place now: what `world.saveChanges()` gives. */
  capture(): readonly SavedChanges[] {
    return this.world.saveChanges();
  }

  /** The places a snapshot holds of a moment: those of the readers `saved` accepts. */
  encode(moment: readonly SavedChanges[]): Encoded | undefined {
    const saved = placesOf(moment, this.saved);
    return saved.length === 0 ? undefined : { saved, hashed: undefined };
  }

  // The world puts back its own logs, from the places its rewind is given.
  rewind(): void {}

  // The world empties its own logs.
  clear(): void {}

  begin(): void {}

  rollback(): void {}

  commit(): void {}
}

/**
 * What a moment of an app's world holds of where every reader had got to:
 * what `Visits` captured.
 *
 * @internal
 */
export const visitsIn = (moment: WorldMoment): readonly SavedChanges[] => {
  for (const [store, held] of moment.stores) {
    if (store instanceof Visits) {
      return held as readonly SavedChanges[];
    }
  }
  throw new Error(
    "A moment of a world with no store of where its readers had got to was read as one of an app's."
  );
};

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
