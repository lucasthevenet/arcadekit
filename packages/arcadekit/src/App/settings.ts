/**
 * The settings of a run, as `App.make` was given them, held by the app's
 * world: a save, a rewind and the world's hash cover them as they cover the
 * rest of the game, and a recording made from a seed holds them beside it.
 * `App.Settings` reads them.
 */
import { Cause, Context, Exit, Schema } from "effect";

import { said } from "../ActionIntake.ts";
import { SnapshotError } from "../Ecs/snapshot.ts";
import type { Store } from "../Ecs/Store.ts";
import { freeze } from "../Resource.ts";

/**
 * The name of the store, in a world and in its snapshot.
 *
 * @internal
 */
export const SETTINGS = "arcadekit/settings";

/** The settings: their JSON form, its text, and the value a game reads. */
interface Kept {
  readonly json: unknown;
  readonly text: string;
  readonly value: unknown;
}

/**
 * The store of a run's settings. An app attaches it to its world only for a
 * game with settings, so a game without hashes, saves and runs as it would
 * without it, and holds one with no schema, which refuses settings, for
 * `App.Settings` and a recording to find. The settings never change in a run,
 * so a transaction has nothing to take back.
 *
 * @internal
 */
export class SettingsStore implements Store<Kept | undefined> {
  readonly name = SETTINGS;
  readonly betweenTicks = false;
  /** The game's schema, to and from JSON, or undefined for no settings. */
  private readonly codec: Schema.Codec<unknown, unknown> | undefined;
  private held: Kept | undefined;

  constructor(schema: Schema.Codec<unknown, unknown> | undefined) {
    this.codec = schema === undefined ? undefined : Schema.toCodecJson(schema);
  }

  /** The settings as the game reads them, or undefined when it has none. */
  get value(): unknown {
    return this.held?.value;
  }

  /** The settings' JSON form, or undefined when the game has none. */
  get json(): unknown {
    return this.held?.json;
  }

  /** The text of their JSON form, which two peers compare. */
  get text(): string | undefined {
    return this.held?.text;
  }

  /**
   * Takes the settings `App.make` was given, as the game's type has them, and
   * throws when the game has no settings or its schema doesn't take them.
   */
  give(value: unknown): void {
    const { codec } = this;
    if (codec === undefined) {
      throw new Error(
        "App.make was given settings, and the game is defined with none. Give App.define the schema of its settings."
      );
    }
    const json = Schema.encodeUnknownExit(codec)(value);
    if (Exit.isFailure(json)) {
      throw new Error(
        `App.make was given settings that the game's schema doesn't take: ${said(Cause.squash(json.cause))}`
      );
    }
    this.keep(json.value, value);
  }

  /**
   * Why a run whose settings came from outside can't be played by this game,
   * once they have been loaded, or undefined when it can.
   */
  missing(): string | undefined {
    return this.codec !== undefined && this.held === undefined
      ? "The run was played with no settings, and the game is defined with settings."
      : undefined;
  }

  private keep(json: unknown, value: unknown): void {
    this.held = {
      json: freeze(json),
      text: JSON.stringify(json),
      value: freeze(value),
    };
  }

  // --- what the world asks of a store -----------------------------------------

  save(): unknown {
    return this.held?.json;
  }

  /** Takes settings in their JSON form, from a save or a recording. */
  load(data: unknown): void {
    const { codec } = this;
    if (codec === undefined) {
      throw new SnapshotError(
        "store changed",
        "The run was played with settings, and the game is defined with none.",
        SETTINGS
      );
    }
    const value = Schema.decodeUnknownExit(codec)(data);
    // In the form the game's schema writes them, whatever form they came in.
    const json = Exit.isSuccess(value)
      ? Schema.encodeUnknownExit(codec)(value.value)
      : value;
    if (Exit.isFailure(json)) {
      throw new SnapshotError(
        "store changed",
        `The run's settings are not ones the game's schema takes: ${said(Cause.squash(json.cause))}`,
        SETTINGS
      );
    }
    this.keep(json.value, Exit.isSuccess(value) ? value.value : undefined);
  }

  hashed(): unknown {
    return this.held?.text;
  }

  capture(): Kept | undefined {
    return this.held;
  }

  rewind(moment: Kept | undefined): void {
    this.held = moment;
  }

  clear(): void {
    this.held = undefined;
  }

  begin(): void {}

  rollback(): void {}

  commit(): void {}

  contents(): unknown {
    return this.held?.json;
  }
}

/**
 * Where the code of a game finds its run's settings: what `App.Settings`
 * reads. Every stage of an app has it.
 *
 * @internal
 */
export class Held extends Context.Service<Held, SettingsStore>()(
  "arcadekit/App.Settings"
) {}
