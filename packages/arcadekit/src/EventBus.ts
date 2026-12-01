import { Cause, Exit, Schema } from "effect";

import { SnapshotError } from "./Ecs/snapshot.ts";
import type { WithSpawned } from "./Ecs/Spawned.ts";
import { isPlain } from "./Ecs/Store.ts";
import type { Store } from "./Ecs/Store.ts";
import type { World } from "./Ecs/World.ts";
import { Columns, STORE, decode, encode } from "./Event.ts";
import type {
  ColumnFields,
  ColumnsEmitter,
  ColumnsReader,
  Emitter,
  Event,
  Invalid,
  Reader,
  ReadingEvents,
} from "./Event.ts";
import { Rows } from "./EventColumns.ts";
import { Outbox } from "./EventOutbox.ts";
import type { Stage, Told } from "./EventOutbox.ts";

/**
 * A payload as its readers get it: an event is read once the spawns of the
 * code that emitted it are applied, so an id it spawned is an entity by then.
 * The code that emitted it reads it on its next run, and other code once it
 * has ended, when its commands have been applied.
 */
const placedLater = <P>(payload: WithSpawned<P>): P => payload as P;

// Every event this program has defined, by name, so that an app can load a
// save that holds one it hasn't met yet. Of two definitions with one name, as
// a module that is loaded again under hot reload makes, it is the newer. An
// app that meets both refuses the second.
const defined = new Map<string, Event<unknown>>();

/** @internal Notes an event that was just defined, the newest of its name. */
export const defining = (def: Event<unknown>): void => {
  defined.set(def.name, def);
};

/** What an `Event.Invalid` says was wrong. */
const describeFailure = (cause: Cause.Cause<Invalid>): string => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};

const EMPTY: readonly never[] = Object.freeze([]);

/**
 * What one run of the game's code emitted of an event: one event of an event
 * of objects, with its payload, or a copy of every row it pushed of an event
 * kept in columns.
 *
 * @internal
 */
export type Emitted =
  | {
      readonly def: Event<unknown>;
      readonly payload: unknown;
      readonly rows?: undefined;
    }
  | { readonly def: Columns<ColumnFields>; readonly rows: Rows };

// ---------------------------------------------------------------------------
// The tick's side: the events the simulation has yet to read
// ---------------------------------------------------------------------------

/**
 * One event's values waiting in the world, and where each reader of the
 * tick is. `Listed` keeps those of an event of objects, and `Columned` those
 * of an event kept in columns.
 */
abstract class Channel<P> {
  readonly def: Event<P>;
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

  constructor(def: Event<P>) {
    this.def = def;
  }

  /** How many values it keeps. */
  abstract get length(): number;

  /** One past the number of the newest value. */
  get end(): number {
    return this.base + this.length;
  }

  /** Drops the `count` oldest values. */
  abstract drop(count: number): void;
  /** Keeps no more than the `count` oldest values. */
  abstract truncate(count: number): void;
  /** Its values, as payloads: what a save holds and a tool looks at. */
  abstract payloads(): readonly P[];
  /** Keeps a payload a save held, after the values it keeps. */
  abstract add(payload: P): void;
  /**
   * Keeps a payload the game's code emitted, and adds to `told` what the
   * stages between ticks are told of it now.
   */
  abstract emit(payload: P, told: Emitted[]): void;
  /** What the hash covers of its values. */
  abstract hashed(): unknown;
  /** Its values as plain data, to look at. */
  abstract contents(): unknown;
  /** Its values now, for `rewind` to put back. */
  abstract capture(): unknown;
  /** Puts back what `capture` returned. */
  abstract rewind(kept: unknown): void;
  /** Keeps no value. */
  abstract clear(): void;
}

/** The values waiting of an event of objects: each payload, as it was emitted. */
class Listed<P> extends Channel<P> {
  /** What the tick can still read, oldest first. */
  values: P[] = [];

  get length(): number {
    return this.values.length;
  }

  drop(count: number): void {
    this.values.splice(0, count);
  }

  truncate(count: number): void {
    this.values.length = Math.min(this.values.length, count);
  }

  payloads(): readonly P[] {
    return this.values;
  }

  add(payload: P): void {
    this.values.push(payload);
  }

  emit(payload: P, told: Emitted[]): void {
    this.values.push(payload);
    told.push({ def: this.def as Event<unknown>, payload });
  }

  hashed(): unknown {
    const { def } = this;
    return this.values.map((payload) => {
      // A payload its schema refuses counts as null, on every machine
      // alike: nothing checks what is emitted, and a hash doesn't fail.
      const data = encode(def, payload);
      return Exit.isFailure(data) ? null : data.value;
    });
  }

  contents(): unknown {
    return this.hashed();
  }

  capture(): readonly P[] {
    return this.values.slice();
  }

  rewind(kept: readonly P[]): void {
    this.values = kept.slice();
  }

  clear(): void {
    this.values = [];
  }
}

/** The rows waiting of an event kept in columns. */
class Columned extends Channel<unknown> {
  declare readonly def: Columns<ColumnFields>;
  /** What the tick can still read, oldest first. */
  readonly rows: Rows;
  /** One past the number of the newest row told to the stages between ticks. */
  toldEnd = 0;

  constructor(def: Columns<ColumnFields>) {
    super(def);
    this.rows = new Rows(def);
  }

  get length(): number {
    return this.rows.count;
  }

  drop(count: number): void {
    this.rows.drop(count);
  }

  truncate(count: number): void {
    this.rows.truncate(count);
  }

  payloads(): readonly unknown[] {
    return this.rows.objects();
  }

  add(payload: unknown): void {
    this.rows.add(payload as Record<string, number>);
  }

  // The stages are told of the rows with the rest of the run's, by `take`.
  emit(payload: unknown): void {
    this.rows.add(payload as Record<string, number>);
  }

  hashed(): unknown {
    // The columns, as the world's own are hashed, folded to one number.
    return [this.rows.count, this.rows.hash(0)];
  }

  contents(): unknown {
    return this.rows.objects();
  }

  capture(): { readonly rows: Rows; readonly toldEnd: number } {
    return { rows: this.rows.slice(0, this.rows.count), toldEnd: this.toldEnd };
  }

  rewind(kept: unknown): void {
    const { rows, toldEnd } = kept as ReturnType<Columned["capture"]>;
    this.rows.count = 0;
    this.rows.append(rows, 0, rows.count);
    this.toldEnd = toldEnd;
  }

  clear(): void {
    this.rows.count = 0;
    this.toldEnd = 0;
  }
}

/** What `Waiting` holds of one channel at a moment. */
interface ChannelMoment {
  readonly channel: Channel<unknown>;
  readonly kept: unknown;
  readonly base: number;
  readonly readers: ReadonlyMap<string, number>;
}

/** What `Waiting` holds at a moment: the events by reference, with no schema. */
interface WaitingMoment {
  readonly channels: readonly ChannelMoment[];
  readonly emitted: readonly Emitted[];
}

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
/** What a snapshot holds of the waiting events: `Waiting.save`. */
const SavedWaiting = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    waiting: Schema.Array(Schema.Unknown),
    read: Schema.Record(Schema.String, Count),
  })
);

/** What goes before a message about the events of one type that are waiting. */
const labelOf = (name: string): string =>
  `the "${name}" events waiting to be read`;

/**
 * The events the simulation has yet to read, and where each system and
 * handler has read to: the game's, so the world holds them. It saves, hashes,
 * captures and rewinds them with the rest of the game, and takes back what a
 * refused action emitted and read.
 */
class Waiting implements Store<WaitingMoment> {
  readonly name = STORE;
  readonly betweenTicks = false;
  // Keyed by event definition. The value is the `Channel<P>` of that
  // definition's own `P`, which a Map's type cannot say, so `channel` below
  // is the one place that restores it.
  private readonly channels = new Map<object, Channel<unknown>>();
  private readonly names = new Map<string, Event<unknown>>();
  private readonly order: Channel<unknown>[] = [];
  /** The channels of events kept in columns, whose rows `take` copies. */
  private readonly columned: Columned[] = [];
  /**
   * Every event emitted since `take`, in order: what the stages between ticks
   * are told of once the code that emitted them has ended.
   */
  private emitted: Emitted[] = [];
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

  channel(def: Columns<ColumnFields>): Columned;
  channel<P>(def: Event<P>): Channel<P>;
  channel<P>(def: Event<P>): Channel<P> {
    const existing = this.channels.get(def);
    if (existing !== undefined) {
      return existing as Channel<P>;
    }
    // The name is how a save, a tool and another machine know the event.
    const known = this.names.get(def.name);
    if (known !== undefined && known !== def) {
      throw new Error(
        `Two different events are both named "${def.name}". An event's name identifies it in an app and in a save, so give each its own, prefixed with the feature it belongs to.`
      );
    }
    this.names.set(def.name, def);
    let channel: Channel<unknown>;
    if (def instanceof Columns) {
      const columned = new Columned(def);
      this.columned.push(columned);
      channel = columned;
    } else {
      channel = new Listed<P>(def) as Channel<unknown>;
    }
    this.channels.set(def, channel);
    this.order.push(channel);
    return channel as Channel<P>;
  }

  /** Refuses an event from the stages between ticks, which must not change the game. */
  private between(def: Event<unknown>): void {
    if (this.world.frozen) {
      throw new Error(
        `The event "${def.name}" was emitted in the frame stage or the input stage. They run between ticks and must not change the game: an event from there would be one no replay could repeat. Emit from a system that runs in the tick, or issue an action with Actions.enqueue.`
      );
    }
  }

  /** Notes that the run that is going on emits to `channel`. */
  private emitting(channel: Channel<unknown>): void {
    if (channel.emittedIn !== this.run) {
      channel.emittedIn = this.run;
      channel.endBefore = channel.end;
    }
  }

  emit<P>(channel: Channel<P>, payload: P): void {
    this.between(channel.def as Event<unknown>);
    this.emitting(channel as Channel<unknown>);
    channel.emit(payload, this.emitted);
  }

  /**
   * Adds a row to an event kept in columns, one number for each field. The
   * stages are told of it with the rest of the run's rows, by `take`.
   */
  push(
    channel: Columned,
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
    g: number,
    h: number
  ): void {
    this.between(channel.def);
    this.emitting(channel);
    channel.rows.push(a, b, c, d, e, f, g, h);
  }

  /** Starts a run of the game's code: a system's, a handler's or a setup's. */
  startRun(): void {
    this.run += 1;
  }

  /**
   * One past the number of the last value of `channel` the running code
   * reads: what was emitted before its run began.
   */
  private readable(channel: Channel<unknown>): number {
    return channel.emittedIn === this.run ? channel.endBefore : channel.end;
  }

  /**
   * Moves `reader` to `end`, past what it has yet to read of `channel`, and
   * returns the number of the first value of that: `end` when there is none.
   */
  private advance(
    channel: Channel<unknown>,
    reader: string,
    end: number
  ): number {
    const { base, readers } = channel;
    const at = readers.get(reader);
    if (at === end) {
      return end;
    }
    // In an action's handler, a read is one a refusal takes back: the
    // events are unread again, as they are in a replay that never ran it.
    if (this.recording) {
      this.moved.push({ channel, reader, at });
    }
    readers.set(reader, end);
    // No further back than what is kept: what was dropped since it last read
    // is gone, and so is what a refused action emitted.
    return at === undefined || at < base ? base : Math.min(at, end);
  }

  /**
   * What `reader` has yet to read, oldest first, which it has then read: what
   * was emitted before its run began.
   */
  read<P>(channel: Listed<P>, reader: string): readonly P[] {
    const all = channel as Channel<unknown>;
    const end = this.readable(all);
    const from = this.advance(all, reader, end);
    const { base } = channel;
    return from === end ? EMPTY : channel.values.slice(from - base, end - base);
  }

  /** `read` for an event kept in columns: fills `into` with the rows, and returns it. */
  readRows(channel: Columned, reader: string, into: Rows): Rows {
    const end = this.readable(channel);
    const from = this.advance(channel, reader, end);
    into.count = 0;
    into.append(channel.rows, from - channel.base, end - channel.base);
    return into;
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
   * After a tick's systems have run: drops the events that existed before
   * they started, which every system has had its chance to read.
   */
  close(): void {
    for (const channel of this.order) {
      const count = channel.mark - channel.base;
      if (count > 0) {
        channel.drop(count);
        channel.base = channel.mark;
      }
    }
  }

  /** Whether an event is kept that some system of the tick has not had its chance at. */
  waiting(): boolean {
    for (const channel of this.order) {
      if (channel.length > 0) {
        return true;
      }
    }
    return false;
  }

  /**
   * The events emitted since it was last called, in order, with a copy of
   * the rows pushed since of each event kept in columns after them.
   */
  take(): readonly Emitted[] {
    for (const channel of this.columned) {
      const { base, end, toldEnd } = channel;
      if (toldEnd < end) {
        this.emitted.push({
          def: channel.def,
          rows: channel.rows.slice(toldEnd - base, end - base),
        });
        channel.toldEnd = end;
      }
    }
    const { emitted } = this;
    if (emitted.length === 0) {
      return EMPTY;
    }
    this.emitted = [];
    return emitted;
  }

  // --- what the world asks of a store ----------------------------------------

  /** The channels that hold anything, in order of name. */
  private held(): Channel<unknown>[] {
    return this.order
      .filter((channel) => channel.length > 0)
      .toSorted((a, b) =>
        a.def.name < b.def.name ? -1 : a.def.name > b.def.name ? 1 : 0
      );
  }

  save(): unknown {
    const out: (typeof SavedWaiting.Type)[number][] = [];
    for (const channel of this.held()) {
      const { base, def, readers } = channel;
      const values = channel.payloads();
      const waiting = values.map((payload) => {
        const data = encode(def, payload);
        if (Exit.isFailure(data)) {
          throw new SnapshotError(
            "cannot be saved",
            `Can't save ${labelOf(def.name)}: ${describeFailure(data.cause)}`
          );
        }
        if (!isPlain(data.value)) {
          throw new SnapshotError(
            "cannot be saved",
            `Can't save ${labelOf(def.name)}: its schema did not turn one into plain data.`
          );
        }
        return data.value;
      });
      const read: Record<string, number> = {};
      for (const [reader, at] of readers) {
        if (at > base) {
          read[reader] = Math.min(at - base, values.length);
        }
      }
      out.push({ name: def.name, waiting, read });
    }
    return out.length === 0 ? undefined : out;
  }

  load(data: unknown): void {
    const saved = Schema.decodeUnknownExit(SavedWaiting)(data);
    if (Exit.isFailure(saved)) {
      throw new SnapshotError(
        "corrupt",
        `The snapshot is damaged: the events waiting to be read are not each { name, waiting, read }.`
      );
    }
    for (const { name, read, waiting } of saved.value) {
      const def = this.names.get(name) ?? defined.get(name);
      if (def === undefined) {
        throw new SnapshotError(
          "store changed",
          `The snapshot holds ${waiting.length === 1 ? "an event" : `${waiting.length} events`} named "${name}" waiting to be read, which this program doesn't define: it was renamed or removed since.`
        );
      }
      const channel = this.channel(def);
      for (const one of waiting) {
        const payload = decode(def, one);
        if (Exit.isFailure(payload)) {
          throw new SnapshotError(
            "store changed",
            `Can't load ${labelOf(name)}: one is in a form that is no longer taken: ${describeFailure(payload.cause)}`
          );
        }
        channel.add(payload.value);
      }
      // Whoever had read some of them goes on from where it was.
      for (const [reader, count] of Object.entries(read)) {
        channel.readers.set(
          reader,
          channel.base + Math.min(count, channel.length)
        );
      }
    }
    // What a save held was told by the game that saved it, not this one.
    for (const channel of this.columned) {
      channel.toldEnd = channel.end;
    }
  }

  hashed(): unknown {
    const held = this.held();
    if (held.length === 0) {
      return undefined;
    }
    return held.map((channel) => [channel.def.name, channel.hashed()]);
  }

  capture(): WaitingMoment {
    return {
      channels: this.order.map((channel) => ({
        channel,
        kept: channel.capture(),
        base: channel.base,
        readers: new Map(channel.readers),
      })),
      emitted: this.emitted.slice(),
    };
  }

  rewind(moment: WaitingMoment): void {
    for (const { base, channel, kept, readers } of moment.channels) {
      channel.rewind(kept);
      channel.base = base;
      for (const [reader, at] of readers) {
        channel.readers.set(reader, at);
      }
    }
    this.emitted = moment.emitted.slice();
  }

  clear(): void {
    for (const channel of this.order) {
      channel.clear();
      channel.base = 0;
      channel.readers.clear();
    }
    this.emitted = [];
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
      channel.truncate(Math.max(0, channel.txEnd - channel.base));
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
    }
    this.emitted.length = this.emittedMark;
    this.commit();
  }

  commit(): void {
    this.recording = false;
    this.moved.length = 0;
  }

  contents(): unknown {
    const held = this.held();
    return held.length === 0
      ? undefined
      : Object.fromEntries(
          held.map((channel) => [channel.def.name, channel.contents()])
        );
  }
}

/** The refusal of an event emitted by code that is not the simulation's. */
const outside = (def: Event<unknown>): Error =>
  new Error(
    `The event "${def.name}" was emitted from outside the simulation. No log holds an event, so a replay of the game would not have it, and neither would another peer. Issue an action whose handler emits it, with app.enqueue or app.dispatch.`
  );

/**
 * Where an app's events are emitted and read. Each app holds one, which the
 * `Events` service provides. A game's code reads and emits through the
 * handles that `yield* Event.Reader(SomeEvent)` and `Event.Emitter(SomeEvent)` give.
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
  /** The handles of the tick's systems and of handlers, by reader and event. */
  private readonly handles = new Map<
    string,
    Map<object, Emitter<unknown> | ColumnsEmitter<ColumnFields>>
  >();

  /** Keeps the events the simulation has yet to read in `world`, as a store. */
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
   * Returns a handle to an event type for the code that is running. A system
   * and a handler get the same handle every time. A system of the tick and a
   * handler read from the oldest event still kept. A system of the frame or
   * input stage reads what the ticks emitted since its stage last ran, and
   * can't emit. Any other caller gets a new handle, which reads each event
   * emitted from now on, once the code that emitted it has ended.
   */
  handle<F extends ColumnFields>(def: Columns<F>): ColumnsEmitter<F>;
  handle<P>(def: Event<P>): Emitter<P>;
  handle<P>(def: Event<P>): Emitter<P> | ColumnsEmitter<ColumnFields> {
    const channel = this.waiting.channel(def);
    const { reader, stage } = this;
    if (reader === undefined) {
      const listener = this.outbox.outside(def);
      return {
        emit: (payload: WithSpawned<P>) => {
          this.emit(def, placedLater(payload));
        },
        push: () => {
          throw outside(def);
        },
        read: listener.read,
      } as never;
    }
    if (stage !== undefined) {
      return this.outbox.listener(reader, def, stage) as never;
    }
    let mine = this.handles.get(reader);
    if (mine === undefined) {
      mine = new Map();
      this.handles.set(reader, mine);
    }
    let handle = mine.get(def);
    if (handle === undefined) {
      handle =
        channel instanceof Columned
          ? this.pushing(channel, reader)
          : this.emitting(channel as Listed<P>, reader);
      mine.set(def, handle);
    }
    return handle as never;
  }

  /** The handle of a system of the tick or a handler to an event of objects. */
  private emitting<P>(channel: Listed<P>, reader: string): Emitter<P> {
    const { def } = channel;
    const { waiting } = this;
    return {
      emit: (payload) => {
        // A handle kept and used once its system has run is outside code.
        if (this.reader === undefined) {
          throw outside(def as Event<unknown>);
        }
        waiting.emit(channel, placedLater(payload));
      },
      read: () => waiting.read(channel, reader),
    };
  }

  /** The handle of a system of the tick or a handler to an event kept in columns. */
  private pushing(
    channel: Columned,
    reader: string
  ): ColumnsEmitter<ColumnFields> {
    const { def } = channel;
    const { waiting } = this;
    const batch = new Rows(def);
    return {
      // Named arguments, not an array of them: a push makes nothing.
      push: ((
        a: number,
        b: number,
        c: number,
        d: number,
        e: number,
        f: number,
        g: number,
        h: number
      ) => {
        // A handle kept and used once its system has run is outside code.
        if (this.reader === undefined) {
          throw outside(def);
        }
        waiting.push(channel, a, b, c, d, e, f, g, h);
      }) as never,
      read: () => waiting.readRows(channel, reader, batch),
    };
  }

  /**
   * Returns a handle for outside code, whatever is running, which reads each
   * event the ticks emitted since the frame stage last ran: a UI's bridge
   * reads through it once each frame is drawn.
   * @internal
   */
  sinceFrame<F extends ColumnFields>(def: Columns<F>): ColumnsReader<F>;
  sinceFrame<P>(def: Event<P>): Reader<P>;
  sinceFrame<P>(def: Event<P>): Reader<P> | ColumnsReader<ColumnFields> {
    this.waiting.channel(def);
    return this.outbox.outside(def, "frame") as never;
  }

  /**
   * Emits an event without a handle, from the code of the simulation: a
   * system, a handler or a plugin's setup. It throws when called from
   * anywhere else, since no log holds an event, and no replay or other peer
   * would have it. Code outside the simulation issues an action whose
   * handler emits the event.
   */
  emit<P>(def: Event<P>, payload: P): void {
    const channel = this.waiting.channel(def);
    if (this.reader === undefined) {
      throw outside(def);
    }
    this.waiting.emit(channel, payload);
  }

  /**
   * Emits an event of the app's own, in a tick, where no system or handler
   * is running: that a queued action was refused.
   * @internal
   */
  _emit<P>(def: Event<P>, payload: P): void {
    this.waiting.emit(this.waiting.channel(def), payload);
  }

  /**
   * Returns how many events of a type the tick can still read, for tests and
   * tools.
   */
  pending<P>(def: Event<P>): number {
    return this.waiting.channel(def).length;
  }

  /**
   * Whether an event is kept that some system of the tick has not had its
   * chance at: one emitted by a system, which the systems before it hear
   * in the tick that follows, or one emitted between ticks.
   * @internal
   */
  settled(): boolean {
    return !this.waiting.waiting();
  }

  /**
   * The events emitted in the last tick, and between it and the one before,
   * by event name, in the order they were emitted: for `app.inspect`.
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
   * Called when tick `tick` has run: drops the events every system has had
   * its chance to read, and tells the stages between ticks what it emitted.
   * @internal
   */
  close(tick: number): void {
    // Told first: the rows an action pushed as the tick began are among
    // those dropped, and are copied for the stages before they go.
    this.told(tick);
    this.waiting.close();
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
