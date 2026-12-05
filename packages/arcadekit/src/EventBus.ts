import { Cause, Exit, Schema } from "effect";

import { SnapshotError } from "./Ecs/snapshot.ts";
import type { WithSpawned } from "./Ecs/Spawned.ts";
import { isPlain } from "./Ecs/Store.ts";
import type { Encoded, Store } from "./Ecs/Store.ts";
import type { World } from "./Ecs/World.ts";
import type { Emitter, Event, Reader, ReadingEvents } from "./Event.ts";
import { Outbox } from "./EventOutbox.ts";
import type { Stage, Told } from "./EventOutbox.ts";
import { STORE } from "./Message.ts";
import type { Message } from "./Message.ts";

/**
 * A payload as its readers get it: it is read once the spawns of the code
 * that emitted it are applied, so an id it spawned is an entity by then.
 * The code that emitted it reads it on its next run, and other code once it
 * has ended, when its commands have been applied.
 */
const placedLater = <P>(payload: WithSpawned<P>): P => payload as P;

/**
 * An event or a message: what an app's bus carries, told apart by its
 * `kind`.
 *
 * @internal
 */
export type Definition<P> = Event<P> | Message<P>;

// Every event and message this program has defined, by name, so that an app
// can load a save that holds one it hasn't met yet. Of two definitions with
// one name, as a module that is loaded again under hot reload makes, it is
// the newer. An app that meets both refuses the second.
const defined = new Map<string, Definition<unknown>>();

/** @internal Notes a definition that was just made, the newest of its name. */
export const defining = (def: Definition<unknown>): void => {
  defined.set(def.name, def);
};

/** What a schema said was wrong with a payload. */
const describeFailure = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};

const EMPTY: readonly never[] = Object.freeze([]);

/**
 * The message a definition is, or undefined for an event: the world holds
 * the messages that wait to be read, and never an event, which only the
 * stages between ticks and outside code hear.
 *
 * @internal
 */
export const heldAs = <P>(def: Definition<P>): Message<P> | undefined => {
  switch (def.kind) {
    case "message":
      return def;
    case "event":
      return undefined;
    default: {
      const never: never = def;
      throw new Error(`Not an event or a message: ${String(never)}`);
    }
  }
};

/**
 * One event or message as it was emitted, with which one it is.
 *
 * @internal
 */
export interface Emitted {
  readonly def: Definition<unknown>;
  readonly payload: unknown;
}

// ---------------------------------------------------------------------------
// The tick's side: the messages the simulation has yet to read
// ---------------------------------------------------------------------------

/** One definition's values waiting in the world, and where each reader of the tick is. */
class Channel<P> {
  readonly def: Message<P>;
  /** What the tick can still read, oldest first. */
  values: P[] = [];
  /**
   * The number of the oldest value kept. A value's number is its place among
   * all that were emitted, so a reader's place outlives what is dropped.
   */
  base = 0;
  /** For each system and handler that has read, the number of the value it reads next. */
  readonly readers = new Map<string, number>();
  /** Where it ended when the tick's systems began: `close` drops what came before. */
  mark = 0;
  /** Where it ended when the transaction began. */
  txEnd = 0;
  /** The last run that emitted to it, by `Waiting`'s count. */
  emittedIn = -1;
  /** Where it ended when that run first emitted to it: what the run reads up to. */
  endBefore = 0;
  /**
   * The last copy a moment took of it, which the next moment shares until a
   * change to its values, its base or its readers drops it.
   */
  kept: ChannelMoment | undefined = undefined;

  constructor(def: Message<P>) {
    this.def = def;
  }

  /** One past the number of the newest value. */
  get end(): number {
    return this.base + this.values.length;
  }
}

/** What `Waiting` holds of one channel at a moment. */
interface ChannelMoment {
  readonly channel: Channel<unknown>;
  readonly values: readonly unknown[];
  readonly base: number;
  readonly readers: ReadonlyMap<string, number>;
}

/**
 * What `Waiting` holds at a moment: the messages, and what was emitted, by
 * reference, with no schema.
 */
interface WaitingMoment {
  readonly channels: readonly ChannelMoment[];
  readonly emitted: readonly Emitted[];
}

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
/** What a snapshot holds of the waiting messages: what `Waiting.encode` saves. */
const SavedWaiting = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    waiting: Schema.Array(Schema.Unknown),
    read: Schema.Record(Schema.String, Count),
  })
);

/**
 * What a snapshot holds of one message's payloads waiting to be read: an entry
 * of what `Waiting.encode` saves.
 *
 * @internal
 */
export type SavedChannel = (typeof SavedWaiting.Type)[number];

/**
 * What a snapshot holds of the messages waiting to be read, or undefined for
 * data that is not each `{ name, waiting, read }`.
 *
 * @internal
 */
export const savedChannels = (
  data: unknown
): readonly SavedChannel[] | undefined => {
  const saved = Schema.decodeUnknownExit(SavedWaiting)(data);
  return Exit.isSuccess(saved) ? saved.value : undefined;
};

/**
 * One message's payloads waiting in a snapshot, each as its schema decodes
 * it.
 *
 * @internal
 */
export const decodedPayloads = (
  waiting: readonly unknown[],
  message: Message<unknown>
): readonly Exit.Exit<unknown, unknown>[] =>
  waiting.map((one) => Schema.decodeUnknownExit(message.codec)(one));

/** What goes before an error about the messages of one name that are waiting. */
const labelOf = (name: string): string =>
  `the "${name}" messages waiting to be read`;

/**
 * The messages the simulation has yet to read, and where each system and
 * handler has read to: the game's, so the world holds them. It saves, hashes,
 * captures and rewinds them with the rest of the game, and takes back what a
 * refused action emitted and read. It lists all that was emitted, events
 * among it, for the stages between ticks, which a moment holds and a refused
 * action takes back too.
 */
class Waiting implements Store<WaitingMoment> {
  readonly name = STORE;
  readonly betweenTicks = false;
  readonly hashed = true;
  // Keyed by message. The value is the `Channel<P>` of that message's own
  // `P`, which a Map's type cannot say, so `held` below is the one place
  // that restores it.
  private readonly channels = new Map<object, Channel<unknown>>();
  private readonly names = new Map<string, Definition<unknown>>();
  private readonly order: Channel<unknown>[] = [];
  /**
   * Everything emitted since `take`, in order: what the stages between ticks
   * are told of once the code that emitted them has ended.
   */
  private emitted: Emitted[] = [];
  /**
   * The last moment captured of it, which the next one is until a change to
   * a channel or to what was emitted drops it.
   */
  private kept: WaitingMoment | undefined = undefined;
  private recording = false;
  private emittedMark = 0;
  /**
   * Counts the runs of the game's code: each system, handler and setup that
   * runs begins one. What a run emits, it reads on its next: until it has
   * ended, the spawns of its commands are not applied, and an id a payload
   * holds is no entity yet.
   */
  private run = 0;
  /** In a transaction, the readers that moved, and where each was. */
  private readonly moved: {
    readonly channel: Channel<unknown>;
    readonly reader: string;
    readonly at: number | undefined;
  }[] = [];
  private readonly world: World;

  constructor(world: World) {
    this.world = world;
  }

  /**
   * The channel a definition's values wait in: a message's, or undefined
   * for an event, which the world doesn't hold.
   */
  held<P>(def: Message<P>): Channel<P>;
  held<P>(def: Definition<P>): Channel<P> | undefined;
  held<P>(def: Definition<P>): Channel<P> | undefined {
    const message = heldAs(def);
    if (message === undefined) {
      this.meet(def);
      return undefined;
    }
    const existing = this.channels.get(message);
    if (existing !== undefined) {
      return existing as Channel<P>;
    }
    this.meet(message);
    const channel = new Channel<P>(message);
    this.channels.set(message, channel as Channel<unknown>);
    this.order.push(channel as Channel<unknown>);
    this.kept = undefined;
    return channel;
  }

  /**
   * Notes a definition the app has met. The name is how a save, a tool and
   * another machine know it, so it refuses a second one of the same name, of
   * either kind.
   */
  private meet(def: Definition<unknown>): void {
    const known = this.names.get(def.name);
    if (known === def) {
      return;
    }
    if (known !== undefined) {
      const both =
        known.kind === def.kind
          ? `Two different ${def.kind}s are`
          : "An event and a message are";
      throw new Error(
        `${both} both named "${def.name}". The name identifies one in an app and in a save, so give each its own, prefixed with the feature it belongs to.`
      );
    }
    this.names.set(def.name, def);
  }

  /** Notes a change to a channel, which no moment captured before holds. */
  private changed<P>(channel: Channel<P>): void {
    channel.kept = undefined;
    this.kept = undefined;
  }

  /** Emits a payload of `def`, into `channel` when it has one. */
  emit<P>(
    def: Definition<P>,
    channel: Channel<P> | undefined,
    payload: P
  ): void {
    if (this.world.frozen) {
      throw new Error(
        `The ${def.kind} "${def.name}" was emitted in the frame stage or the input stage. They run between ticks and must not change the game: one emitted from there would be one no replay could repeat. Emit from a system that runs in the tick, or issue an action with Actions.enqueue.`
      );
    }
    if (channel !== undefined) {
      if (channel.emittedIn !== this.run) {
        channel.emittedIn = this.run;
        channel.endBefore = channel.end;
      }
      channel.values.push(payload);
      channel.kept = undefined;
    }
    this.emitted.push({ def, payload });
    this.kept = undefined;
  }

  /** Starts a run of the game's code: a system's, a handler's or a setup's. */
  startRun(): void {
    this.run += 1;
  }

  /**
   * What `reader` has yet to read, oldest first, which it has then read: what
   * was emitted before its run began.
   */
  read<P>(channel: Channel<P>, reader: string): readonly P[] {
    const { base, readers } = channel;
    const end =
      channel.emittedIn === this.run ? channel.endBefore : channel.end;
    const at = readers.get(reader);
    if (at === end) {
      return EMPTY;
    }
    // In an action's handler, a read is one a refusal takes back: the
    // messages are unread again, as they are in a replay that never ran it.
    if (this.recording) {
      this.moved.push({ channel: channel as Channel<unknown>, reader, at });
    }
    readers.set(reader, end);
    this.changed(channel);
    // No further back than what is kept: what was dropped since it last read
    // is gone, and so is what a refused action emitted.
    const from = at === undefined || at < base ? base : Math.min(at, end);
    return from === end ? EMPTY : channel.values.slice(from - base, end - base);
  }

  /**
   * Before a tick's systems run. Events that already exist will be seen by
   * every system this tick; those emitted from here on may not be, so they
   * are kept for one more tick.
   */
  open(): void {
    for (const channel of this.order) {
      channel.mark = channel.end;
    }
  }

  /**
   * After a tick's systems have run: drops the messages that existed before
   * they started, which every system has had its chance to read.
   */
  close(): void {
    for (const channel of this.order) {
      const count = channel.mark - channel.base;
      if (count > 0) {
        channel.values.splice(0, count);
        channel.base = channel.mark;
        this.changed(channel);
      }
    }
  }

  /** Whether a message is kept that some system of the tick has not had its chance at. */
  waiting(): boolean {
    for (const channel of this.order) {
      if (channel.values.length > 0) {
        return true;
      }
    }
    return false;
  }

  /** What was emitted since it was last called, in order. */
  take(): readonly Emitted[] {
    const { emitted } = this;
    if (emitted.length === 0) {
      return EMPTY;
    }
    this.emitted = [];
    this.kept = undefined;
    return emitted;
  }

  definitionNamed(name: string): Definition<unknown> | undefined {
    return this.names.get(name) ?? defined.get(name);
  }

  // --- what the world asks of a store ----------------------------------------

  load(data: unknown): void {
    const saved = savedChannels(data);
    if (saved === undefined) {
      throw new SnapshotError(
        "corrupt",
        `The snapshot is damaged: the messages waiting to be read are not each { name, waiting, read }.`
      );
    }
    for (const { name, read, waiting } of saved) {
      const def = this.definitionNamed(name);
      if (def === undefined) {
        throw new SnapshotError(
          "store changed",
          `The snapshot holds ${waiting.length === 1 ? "a message" : `${waiting.length} messages`} named "${name}" waiting to be read, which this program doesn't define: it was renamed or removed since.`
        );
      }
      // The program defines it as an event now, which no world holds.
      const message = heldAs(def);
      if (message === undefined) {
        continue;
      }
      const channel = this.held(message);
      for (const payload of decodedPayloads(waiting, message)) {
        if (Exit.isFailure(payload)) {
          throw new SnapshotError(
            "store changed",
            `Can't load ${labelOf(name)}: one is in a form that is no longer taken: ${describeFailure(payload.cause)}`
          );
        }
        channel.values.push(payload.value);
      }
      // Whoever had read some of them goes on from where it was.
      for (const [reader, count] of Object.entries(read)) {
        channel.readers.set(
          reader,
          channel.base + Math.min(count, channel.values.length)
        );
      }
      this.changed(channel);
    }
  }

  capture(): WaitingMoment {
    return (this.kept ??= {
      channels: this.order.map(
        (channel) =>
          (channel.kept ??= {
            channel,
            values: channel.values.slice(),
            base: channel.base,
            readers: new Map(channel.readers),
          })
      ),
      emitted: this.emitted.slice(),
    });
  }

  /**
   * The hash covers the payloads alone. A payload that has no saved form
   * refuses the save, and `saved` holds null in its place, for
   * `World.contents` to show: one its message's schema refuses, which the hash
   * covers as null too, since nothing checks what is emitted and the hash
   * must not fail for it, and one whose JSON form is not plain data, which
   * the hash covers as `JSON.stringify` writes it, throwing when JSON can't
   * write it.
   */
  encode({ channels }: WaitingMoment): Encoded | undefined {
    const held = channels.filter(({ values }) => values.length > 0);
    if (held.length === 0) {
      return undefined;
    }
    held.sort(({ channel: a }, { channel: b }) =>
      a.def.name < b.def.name ? -1 : a.def.name > b.def.name ? 1 : 0
    );
    let refused: string | undefined;
    const saved: SavedChannel[] = [];
    const hashed: [string, unknown[]][] = [];
    for (const { base, channel, readers, values } of held) {
      const { def } = channel;
      const waiting: unknown[] = [];
      const covered: unknown[] = [];
      for (const payload of values) {
        const data = Schema.encodeUnknownExit(def.codec)(payload);
        let json: unknown = null;
        let problem: string | undefined;
        if (Exit.isSuccess(data)) {
          json = data.value;
          if (!isPlain(json)) {
            problem = "its schema did not turn one into plain data.";
          }
        } else {
          problem = describeFailure(data.cause);
        }
        if (problem !== undefined) {
          refused ??= `Can't save ${labelOf(def.name)}: ${problem}`;
        }
        waiting.push(problem === undefined ? json : null);
        covered.push(json);
      }
      const read: Record<string, number> = {};
      for (const [reader, at] of readers) {
        if (at > base) {
          read[reader] = Math.min(at - base, values.length);
        }
      }
      saved.push({ name: def.name, waiting, read });
      hashed.push([def.name, covered]);
    }
    return { saved, hashed, ...(refused === undefined ? {} : { refused }) };
  }

  rewind(moment: WaitingMoment): void {
    for (const { base, channel, readers, values } of moment.channels) {
      channel.values = values.slice();
      channel.base = base;
      for (const [reader, at] of readers) {
        channel.readers.set(reader, at);
      }
      this.changed(channel);
    }
    this.emitted = moment.emitted.slice();
    this.kept = undefined;
  }

  clear(): void {
    for (const channel of this.order) {
      channel.values = [];
      channel.base = 0;
      channel.readers.clear();
      this.changed(channel);
    }
    this.emitted = [];
    this.kept = undefined;
  }

  begin(): void {
    this.recording = true;
    this.emittedMark = this.emitted.length;
    for (const channel of this.order) {
      channel.txEnd = channel.end;
    }
  }

  rollback(): void {
    for (const channel of this.order) {
      // A channel first used in the transaction held nothing before it.
      const length = Math.max(0, channel.txEnd - channel.base);
      if (channel.values.length !== length) {
        channel.values.length = length;
        this.changed(channel);
      }
    }
    // Newest first, so that a reader that read twice ends where it began.
    const { moved } = this;
    for (let i = moved.length - 1; i >= 0; i--) {
      const { at, channel, reader } = moved[i]!;
      if (at === undefined) {
        channel.readers.delete(reader);
      } else {
        channel.readers.set(reader, at);
      }
      this.changed(channel);
    }
    if (this.emitted.length !== this.emittedMark) {
      this.emitted.length = this.emittedMark;
      this.kept = undefined;
    }
    this.commit();
  }

  commit(): void {
    this.recording = false;
    this.moved.length = 0;
  }
}

/** The refusal of what code that is not the simulation's emitted. */
const outside = (def: Definition<unknown>): Error =>
  new Error(
    `The ${def.kind} "${def.name}" was emitted from outside the simulation. No log holds it, so a replay of the game would not have it, and neither would another peer. Issue an action whose handler emits it, with app.enqueue or app.dispatch.`
  );

/** The refusal of a reader of an event, asked for by the code of the tick. */
const unheld = (def: Definition<unknown>): Error =>
  new Error(
    `The code of the tick asked to read the event "${def.name}". The tick reads messages, which the world holds, and never an event, which only the frame stage, the input stage and outside code hear. Define it with Message.define and read it with Message.Reader, or read it in a system of the frame stage or the input stage.`
  );

/**
 * Where an app's events and messages are emitted and read. Each app holds
 * one, which the `Events` service provides. A game's code reads and emits
 * through the handles that `Event.Reader`, `Event.Emitter`, `Message.Reader`
 * and `Message.Emitter` give.
 *
 * @internal
 */
export class EventBus implements ReadingEvents {
  /**
   * The stage between ticks that is running, if one is. Its systems read
   * what was told and can't emit.
   * @internal
   */
  stage: Stage | undefined;

  private running: string | undefined;
  private readonly waiting: Waiting;
  private readonly outbox = new Outbox();

  /** Keeps what the simulation has yet to read in `world`, as a store. */
  constructor(world: World) {
    this.waiting = new Waiting(world);
    world._attach(this.waiting);
  }

  /**
   * The system or handler that is asking for handles, or undefined for code
   * outside the simulation. The app sets it before each one runs, and
   * setting it starts a run.
   * @internal
   */
  get reader(): string | undefined {
    return this.running;
  }

  set reader(reader: string | undefined) {
    this.running = reader;
    this.waiting.startRun();
  }

  /**
   * Returns a handle that reads an event or a message for the code that is
   * running. A system of the tick and a handler read from the oldest one
   * still kept. A system of the frame or input stage reads what the ticks
   * emitted since its stage last ran. Any other caller reads each one
   * emitted from now on, once the code that emitted it has ended.
   */
  handle<P>(def: Definition<P>): Reader<P> {
    const channel = this.waiting.held(def);
    const { reader, stage, waiting } = this;
    if (reader === undefined) {
      return this.outbox.outside(def);
    }
    if (stage !== undefined) {
      return this.outbox.listener(reader, def, stage);
    }
    if (channel === undefined) {
      throw unheld(def);
    }
    return { read: () => waiting.read(channel, reader) };
  }

  /**
   * Returns a handle that emits an event or a message. It emits for the
   * simulation alone: used by any other code, it throws.
   */
  emitter<P>(def: Definition<P>): Emitter<P> {
    const channel = this.waiting.held(def);
    const { waiting } = this;
    return {
      emit: (payload) => {
        // A handle kept and used once its system has run is outside code.
        if (this.reader === undefined) {
          throw outside(def);
        }
        waiting.emit(def, channel, placedLater(payload));
      },
    };
  }

  /**
   * Returns a handle for outside code, whatever is running, which reads each
   * one the ticks emitted since the frame stage last ran: a UI's bridge
   * reads through it once each frame is drawn.
   * @internal
   */
  sinceFrame<P>(def: Definition<P>): Reader<P> {
    this.waiting.held(def);
    return this.outbox.outside(def, "frame");
  }

  /**
   * Emits an event or a message without a handle, from the code of the
   * simulation: a system, a handler or a plugin's setup. It throws when
   * called from anywhere else, since no log holds what it emits, and no
   * replay or other peer would have it. Code outside the simulation issues
   * an action whose handler emits it.
   */
  emit<P>(def: Definition<P>, payload: P): void {
    const channel = this.waiting.held(def);
    if (this.reader === undefined) {
      throw outside(def);
    }
    this.waiting.emit(def, channel, payload);
  }

  /**
   * Emits one of the app's own, in a tick, where no system or handler is
   * running: that a queued action was refused.
   * @internal
   */
  _emit<P>(def: Definition<P>, payload: P): void {
    this.waiting.emit(def, this.waiting.held(def), payload);
  }

  /**
   * The definition a load finds for a name a snapshot's waiting messages
   * hold: the one this app has met with that name, or else the one the
   * program defined last with it.
   * @internal
   */
  _defined(name: string): Definition<unknown> | undefined {
    return this.waiting.definitionNamed(name);
  }

  /**
   * Returns how many of a message the tick can still read, for tests and
   * tools.
   */
  pending<P>(def: Message<P>): number {
    return this.waiting.held(def).values.length;
  }

  /**
   * Whether a message is kept that some system of the tick has not had its
   * chance at: one emitted by a system, which the systems before it hear
   * in the tick that follows, or one emitted between ticks.
   * @internal
   */
  settled(): boolean {
    return !this.waiting.waiting();
  }

  /**
   * The events and messages emitted in the last tick, and between it and the
   * one before, by name, in the order they were emitted: for `app.inspect`.
   * @internal
   */
  lastTick(): Record<string, readonly unknown[]> {
    return this.outbox.lastTick();
  }

  /**
   * Told once, by the app, that it has systems in a stage between ticks:
   * events are kept for them from the first tick on.
   * @internal
   */
  expect(stage: Stage, tick: number): void {
    this.outbox.expect(stage, tick);
  }

  /**
   * Called just before a tick's systems run: what is emitted from here on is
   * kept until the end of the tick after this one.
   * @internal
   */
  open(): void {
    this.waiting.open();
  }

  /**
   * Called when tick `tick` has run: drops the messages every system has had
   * its chance to read, and tells the stages between ticks what it emitted.
   * @internal
   */
  close(tick: number): void {
    this.waiting.close();
    this.told(tick);
    this.outbox.ticked(tick);
  }

  /**
   * Called when the game's code has run between two ticks, an action's
   * handler or a plugin's setup: tells the stages what it emitted, as of the
   * tick to come, `tick`.
   * @internal
   */
  told(tick: number): void {
    this.outbox.tell(tick, this.waiting.take());
  }

  /**
   * Called when a stage between ticks has run, after tick `tick`: its
   * systems have had their chance at every event there is.
   * @internal
   */
  ended(stage: Stage, tick: number): void {
    this.outbox.ended(stage, tick);
  }

  /**
   * Where the game is in what the stages between ticks were told, for a
   * moment of it to hold.
   * @internal
   */
  mark(): Told {
    return this.outbox.mark();
  }

  /**
   * Called when the app has loaded a save in place, at tick `tick`: the
   * stages between ticks and outside code hear the loaded game from here on,
   * and nothing the game it replaced told them.
   * @internal
   */
  restarted(tick: number): void {
    this.outbox.restart(tick);
  }

  /**
   * Called when the game has gone back to a moment, with what `mark` gave
   * for it. With `again`, it went back to run the same ticks again, and the
   * stages don't hear twice what they heard of them.
   * @internal
   */
  rewound(to: Told, again: boolean): void {
    this.outbox.rewound(to, again);
  }
}
