/**
 * Stores: state a world holds for someone else, beside its components. An
 * app keeps the messages waiting to be read in one, the actions queued for the
 * next tick in another, where its change queries had got to in a third, and
 * its log in a fourth.
 *
 * A store is the one place that knows how its state is kept. The world knows
 * only that it has stores, and asks each of them the same things: what it
 * holds at this moment and how to go back to that, what a snapshot holds of
 * it and what the hash covers, how to take what a snapshot held, how to empty
 * it, and how to take back what an action's handler did. Each asks afresh: a
 * snapshot and `World.contents` ask every store for its encoding, the hash
 * asks the stores it covers, and a difference asks each store whose moment
 * its two moments do not share. One walk makes every part of an encoding.
 * State that is added to a game is added in one place, its store, and
 * `snapshot`, `load`, `restore`, `hash`, `contents`, a capture, a rewind, a
 * difference and a transaction cover it without being told.
 *
 * No Effect dependency.
 */

/**
 * What `Store.encode` gives: what a snapshot holds of a store, what the hash
 * covers of it, and, when no snapshot can hold it, why.
 *
 * @internal
 */
export interface Encoded {
  /**
   * What a snapshot holds of it, as plain data, or undefined when it saves
   * nothing: a store that saves nothing saves as one that was never attached.
   * `World.contents` shows a copy of it, `refused` or not.
   */
  readonly saved: unknown;
  /**
   * What `World.hash` covers of it, or undefined when it holds nothing a
   * simulation can tell apart: a store that holds nothing hashes as one that
   * was never attached.
   */
  readonly hashed: unknown;
  /**
   * Why no snapshot can hold it, when it holds what has no saved form: the
   * message of the `SnapshotError` whose problem is `"cannot be saved"`, which
   * `World.snapshot` throws. `saved` and `hashed` stand all the same, each
   * with what the store gives for what has no saved form.
   */
  readonly refused?: string;
}

/**
 * State a world holds beside its components, attached with `World._attach`.
 * `M` is what it captures of itself, in memory.
 *
 * @internal
 */
export interface Store<M = unknown> {
  /** Its identity in a world and in a snapshot. Unique among a world's stores. */
  readonly name: string;
  /**
   * Whether the stages between ticks may change it, as they issue the actions
   * for the next tick. `World._frameHash`, which those stages must leave as
   * it was, leaves such a store out. Any other store refuses a change while
   * `world.frozen` is true.
   */
  readonly betweenTicks: boolean;
  /**
   * Whether the hash covers it. `betweenTicks` leaves a store out of
   * `World._frameHash` alone, and this leaves it out of every hash, which
   * then asks it nothing: neither `capture` nor `encode`. Nor does
   * `World.load`, to which a world is empty whatever such a store holds.
   */
  readonly hashed: boolean;
  /**
   * Takes what `encode` gave a snapshot to hold, in a store that holds
   * nothing. It trusts nothing of it: what it can't take is a `SnapshotError`.
   */
  load(data: unknown): void;
  /**
   * What it holds now, in memory, for `rewind` to put back and `encode` to
   * read. A store of what the world keeps itself, such as where an app's
   * change queries have got to, captures a copy of it, and leaves putting it
   * back to the world.
   */
  capture(): M;
  /**
   * What a snapshot holds of the store at `moment`, which `capture` returned,
   * as plain data, and what the hash covers of it, or undefined when there is
   * neither. One walk of the moment makes every part, so each payload goes
   * through its codec once. It reads the moment alone, so a moment captured
   * before encodes as it was then, unless a payload it holds was written to
   * since: a moment holds payloads by reference. It doesn't throw.
   */
  encode(moment: M): Encoded | undefined;
  /** Puts back what `capture` returned, in a store that holds nothing. */
  rewind(moment: M): void;
  /** Empties it, as it was when it was attached. */
  clear(): void;
  /** A transaction begins: `rollback` takes back what is done from here. */
  begin(): void;
  /** Takes back what was done since `begin`. */
  rollback(): void;
  /** Keeps what was done since `begin`. */
  commit(): void;
}

/**
 * Whether a value is plain data that a snapshot may hold of a store: null, a
 * boolean, a number, a string, or an array or an object that JSON can write.
 * A function, a symbol and a big integer are not.
 *
 * @internal
 */
export const isPlain = (value: unknown): boolean => {
  switch (typeof value) {
    case "function":
    case "symbol":
    case "bigint": {
      return false;
    }
    case "object": {
      if (value === null) {
        return true;
      }
      try {
        return JSON.stringify(value) !== undefined;
      } catch {
        return false;
      }
    }
    default: {
      return true;
    }
  }
};

/**
 * Summarizes a value that is not plain data in a few words, for a message.
 *
 * @internal
 */
export const describeValue = (value: unknown): string =>
  typeof value === "function"
    ? "a function"
    : typeof value === "symbol"
      ? "a symbol"
      : Array.isArray(value)
        ? "an array"
        : "an object";
