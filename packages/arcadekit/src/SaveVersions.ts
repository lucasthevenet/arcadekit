import type { Migration, Move, WorldMove } from "./Migrate.ts";

/**
 * What brings its own part of a save up to date: the kit, a plugin or a game,
 * with the version of what it saves and its steps from each version before.
 * The kit's and a plugin's steps rename no plugin.
 *
 * @internal
 */
export interface Owner<M extends Move = Move> {
  readonly version: number;
  readonly migrations: readonly Migration<M>[];
}

/**
 * The kit as an owner of what a save holds: the components, singletons,
 * states and events it defines, those of its own plugins among them, which
 * declare no version. Its version counts the changes to them that a load
 * can't fit alone, and is not the package's. Increment it when a save the kit
 * wrote before needs a step to load as the kit means it, and add that step.
 *
 * @internal
 */
export const KIT: Owner<WorldMove> = { version: 0, migrations: [] };

/**
 * The version a game or a plugin is made with: a whole number from 0 up, and
 * 0 when it gives none.
 *
 * @internal
 */
export const versionOf = (given: number | undefined, owner: string): number => {
  const version = given ?? 0;
  if (!Number.isSafeInteger(version) || version < 0) {
    throw new Error(
      `${owner}'s version must be a whole number from 0 up, and this one is ${version}.`
    );
  }
  return version;
};
