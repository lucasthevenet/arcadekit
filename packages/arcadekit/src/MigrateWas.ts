import type { Any } from "./Action.ts";
import type { Event } from "./Event.ts";
import type { State } from "./State.ts";

/** What `Migrate.was` gives former names to beside components and fields, by kind. */
interface Kinds {
  readonly event: Event<unknown>;
  readonly action: Any;
  readonly state: State<string>;
}

/** A definition with its name and the names `Migrate.was` gives it. */
interface Named {
  readonly name: string;
  readonly was: readonly string[];
}

// Every event, action and state this program gave a name it had, with
// `Migrate.was`, by that name: the last given it.
const renamed: { readonly [K in keyof Kinds]: Map<string, Kinds[K]> } = {
  event: new Map(),
  action: new Map(),
  state: new Map(),
};

/**
 * @internal Records the names `Migrate.was` gives a definition, beside those it
 * gave it before.
 */
export const giveNames = <K extends keyof Kinds>(
  kind: K,
  definition: Kinds[K],
  names: readonly string[]
): void => {
  (definition as { was: readonly string[] }).was = [
    ...definition.was,
    ...names,
  ];
  for (const name of names) {
    renamed[kind].set(name, definition);
  }
};

/**
 * @internal Returns the definition of a kind this program gave this name last
 * as a name it had, with `Migrate.was`, or undefined if it gave none the name.
 */
export const renamedTo = <K extends keyof Kinds>(
  kind: K,
  name: string
): Kinds[K] | undefined => renamed[kind].get(name);

/**
 * @internal Throws for a definition met beside others of its kind, which
 * `named` and `formerly` find by their names and by those `Migrate.was` gives
 * them: when one of the names it gives is another's name, or one another
 * gives, and when another gives its name.
 */
export const meetFormerNames = (
  kind: "event" | "action",
  definition: Named,
  named: (name: string) => Named | undefined,
  formerly: (name: string) => Named | undefined
): void => {
  const wasAnother = (name: string, former: string): Error =>
    new Error(
      `Migrate.was says "${name}" was "${former}", another ${kind}'s name now: a save's "${former}" is that ${kind}.`
    );
  const claimed = formerly(definition.name);
  if (claimed !== undefined && claimed !== definition) {
    throw wasAnother(claimed.name, definition.name);
  }
  for (const former of definition.was) {
    if (named(former) !== undefined) {
      throw wasAnother(definition.name, former);
    }
    const other = formerly(former);
    if (other !== undefined && other !== definition) {
      throw new Error(
        `Migrate.was says both "${other.name}" and "${definition.name}" were "${former}": a save's "${former}" loads as one ${kind}.`
      );
    }
  }
};
