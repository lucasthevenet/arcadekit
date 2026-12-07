import { Context, Effect } from "effect";

import type { CommandBuffer } from "../Ecs/commands.ts";
import type { Spawned } from "../Ecs/Spawned.ts";
import type { World } from "../Ecs/World.ts";
import type { EventBus } from "../EventBus.ts";
import type { Undrawn } from "../InputControls.ts";
import type { Recording } from "../Replay.ts";
import type { Log } from "../ReplayLog.ts";
import type { LoadRefused, Refused, Save } from "../Save.ts";
import type { LocalStore } from "./stage.ts";
import type { TickDispatcher } from "./TickScheduler.ts";

/**
 * What an app changes the game with. The package's own modules reach it
 * through the app, and nothing outside them can, since an app's type has none
 * of it.
 *
 * @internal
 */
export interface Parts {
  readonly world: World;
  readonly commands: CommandBuffer<Spawned>;
  readonly events: EventBus;
  readonly dispatcher: TickDispatcher;
  readonly log: Log;
  /**
   * What code outside the game has the app do once the game has moved: after
   * a tick, a dispatched action that was applied, a load and a rewind, between
   * ticks, in the order they were added. Each does at once what it can, and
   * returns what it has left to run, if anything, which runs before the next.
   * `Timeline.keep` keeps the game's turns there, and `Save.autosave` the
   * saves the game asks for.
   */
  readonly after: Set<() => Effect.Effect<void> | undefined>;
  /**
   * What code outside the game has the app do before something from outside
   * enters it: an action enqueued or dispatched from outside, before it is
   * queued or applied, between ticks or in the frame or input stage.
   * `Timeline.keep` captures the game there, as it stood before the turn.
   */
  readonly before: Set<() => void>;
  /** Takes the game's save between ticks: `Save.make`. */
  readonly save: () => Effect.Effect<Save, Refused>;
  /** Loads a save in place of the game, between ticks: `Save.load`. */
  readonly load: (save: Save) => Effect.Effect<void, LoadRefused>;
  /** The game as it was played, or since a save it made: `Replay.record`. */
  readonly record: (since: Save | undefined) => Effect.Effect<Recording>;
  /** Records the world's hash in the log now: `Replay.hashCheck`. */
  readonly hashCheck: () => Effect.Effect<number>;
  /** Which ticks the frame stage has drawn, which a rewind or a load tells. */
  readonly undrawn: Undrawn;
  /** What the app's frame and input systems keep, its settings among them. */
  readonly locals: LocalStore;
  /**
   * Tells the app whether its run is set aside, as `Driver.start` does, which
   * runs none of its stages meanwhile. Its input stage runs nothing then,
   * whoever asks for it, as a `rebind` of `Input.settingsOf` does. Brought
   * back, the app drops what its devices said meanwhile. Each of `Asides`
   * does its part.
   */
  readonly aside: (aside: boolean) => void;
}

/**
 * What an app's plugins do when its run is set aside and brought back, each
 * told whether it is aside. The app gives it to the plugins' layers as they
 * are built, and a layer adds what its plugin does: `Sound.plugin`'s player
 * and `Input.plugin`'s input stage. Nothing outside an app's build has one.
 *
 * @internal
 */
export const Asides: Context.Reference<
  Set<(aside: boolean) => void> | undefined
> = Context.Reference<Set<(aside: boolean) => void> | undefined>(
  "arcadekit/App.Asides",
  { defaultValue: () => undefined }
);

/**
 * Runs what code outside the game has the app do once the game has moved, and
 * returns what it left to run, or undefined when it left nothing.
 *
 * @internal
 */
export const moved = (parts: Parts): Effect.Effect<void> | undefined =>
  parts.after.size === 0 ? undefined : from(parts.after.values());

/** Runs the steps still to come, each once the one before has run all of it. */
const from = (
  steps: Iterator<() => Effect.Effect<void> | undefined>
): Effect.Effect<void> | undefined => {
  for (let step = steps.next(); step.done !== true; step = steps.next()) {
    const left = step.value();
    if (left !== undefined) {
      return Effect.flatMap(left, () => from(steps) ?? Effect.void);
    }
  }
  return undefined;
};

const held = new WeakMap<object, Parts>();

/**
 * Keeps the parts of an app that `App.make` made, for `partsOf` to find.
 *
 * @internal
 */
export const hold = (app: object, parts: Parts): void => {
  held.set(app, parts);
};

/**
 * Returns the parts of an app, and throws for an app `App.make` didn't make.
 *
 * @internal
 */
export const partsOf = (app: object): Parts => {
  const parts = held.get(app);
  if (parts === undefined) {
    throw new Error(
      "An app was given that App.make did not make. Make the app with App.make, and pass it as it was returned."
    );
  }
  return parts;
};

/** What is told the world's hash, by where in a tick it was taken. */
type Watcher = (system: string | undefined, hash: number) => void;

/**
 * What a steered app's tick tells as it runs, as `Timeline.rerun` provides
 * it around the reins' `tick`: the world's hash before the first system, with
 * undefined, and after each system, with its name, once that system has run
 * and its commands are applied. Nothing provides it to any other tick, which
 * then works out no hash.
 *
 * @internal
 */
export const Watching: Context.Reference<Watcher | undefined> =
  Context.Reference<Watcher | undefined>("arcadekit/App.Watching", {
    defaultValue: () => undefined,
  });
