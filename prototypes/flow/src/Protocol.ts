/**
 * A published slice of one world: the views, events and actions one kind of
 * client may reach. An action in no protocol is internal. A spectator or a
 * debug tool gets its own protocol over the same world, and the world does
 * not change.
 *
 *   const Play = Protocol.define("game/Play", { Hud, Invite })
 *   const Watch = Protocol.define("game/Watch", { Hud })
 */
import type * as Action from "arcadekit/Action";
import type * as Event from "arcadekit/Event";
import type * as Signal from "arcadekit/Signal";
import type * as View from "arcadekit/View";

/** One entry a protocol may list. */
export type Entry =
  | View.View<unknown>
  | Event.Event<unknown>
  | Signal.Signal<unknown>
  | Action.Any;

/**
 * The published slice named `Name`.
 *
 * @category Models
 */
export interface Protocol<
  Name extends string,
  Entries extends Record<string, Entry>,
> {
  readonly name: Name;
  readonly entries: Entries;
}

/** The actions a protocol lists. Anything else is internal to that client. */
export type Sends<P> =
  P extends Protocol<string, infer Entries>
    ? Extract<Entries[keyof Entries], Action.Any>
    : never;

/** The views a protocol lists. */
export type Views<P> =
  P extends Protocol<string, infer Entries>
    ? Extract<Entries[keyof Entries], View.View<unknown>>
    : never;

/** The events a protocol lists. */
export type Events<P> =
  P extends Protocol<string, infer Entries>
    ? Extract<Entries[keyof Entries], Event.Event<unknown>>
    : never;

/**
 * Declares the slice one kind of client may reach. Listing an entry does
 * not give it a behaviour: the world already has that.
 *
 * @category Constructors
 */
export const define = <
  const Name extends string,
  const Entries extends Record<string, Entry>,
>(
  name: Name,
  entries: Entries
): Protocol<Name, Entries> => ({ name, entries });

/** The actions listed by any of `protocols`, by name. */
export const actionNames = (
  protocols: readonly Protocol<string, Record<string, Entry>>[]
): ReadonlySet<string> => {
  const names = new Set<string>();
  for (const protocol of protocols) {
    for (const entry of Object.values(protocol.entries)) {
      if (isAction(entry)) {
        names.add(entry.name);
      }
    }
  }
  return names;
};

/** The views listed by any of `protocols`. */
export const viewsOf = (
  protocols: readonly Protocol<string, Record<string, Entry>>[]
): readonly View.View<unknown>[] => {
  const views: View.View<unknown>[] = [];
  for (const protocol of protocols) {
    for (const entry of Object.values(protocol.entries)) {
      if (isView(entry)) {
        views.push(entry);
      }
    }
  }
  return views;
};

const isAction = (entry: Entry): entry is Action.Any =>
  "codec" in entry && !("kind" in entry) && !("initial" in entry);

const isView = (entry: Entry): entry is View.View<unknown> =>
  "initial" in entry;
