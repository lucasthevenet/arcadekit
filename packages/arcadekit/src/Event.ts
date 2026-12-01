/**
 * Events let systems and handlers signal that something happened,
 * without knowing about each other.
 *
 *   const Collided = Event.define("physics/Collided", Schema.Struct({ a: EntityId, b: EntityId }))
 *
 *   // in a system of the tick
 *   const collided = yield* Event.Emitter(Collided)
 *   collided.emit({ a, b })                 // plain call, fine inside loops
 *   for (const hit of collided.read()) ...  // unseen ones, from before this run
 *
 *   // in any stage
 *   for (const hit of (yield* Event.Reader(Collided)).read()) ...
 *
 * Every system sees every event exactly once, whatever order the systems run
 * in. A system that runs before the emitter sees the event on the next tick,
 * so an event emitted while systems run is kept until the end of the
 * following tick. The emitter itself reads the event on its next run. A
 * system or a handler reads only what was emitted before its run began, so
 * an entity that an event names is spawned by the time the event is read. An
 * event that a dispatched action's handler emits between ticks is dropped at
 * the end of the next tick.
 *
 * Only the simulation emits. No log holds an event, so code outside the
 * simulation issues an action whose handler emits the event.
 *
 * A system that `System.runIf` has disabled misses the events of the ticks it
 * skipped. When it runs again, those events are gone, and so are the changes
 * its change queries would have seen in them.
 *
 * The event's schema gives the payload its type. Emitting is a plain call
 * that validates nothing. The schema converts a payload to JSON only when the
 * event leaves the program: in a save, which holds the events waiting to be
 * read, or through `Event.encode` and `Event.decode`, for a tool.
 *
 * An event of numbers that happens hundreds of times a tick, as a hit in a
 * horde does, is kept in columns, with `Event.columns`. It is pushed with no
 * object, read a batch at a time, and hashed as columns:
 *
 *   const Damaged = Event.columns("combat/Damaged", { x: Field.f64, amount: Field.f64, kind: Field.u8 })
 *
 *   (yield* Event.Emitter(Damaged)).push(x, amount, kind)
 *   const { count, columns } = (yield* Event.Reader(Damaged)).read()
 */
import { Cause, Data, Exit, Schema } from "effect";
import type { Effect } from "effect";

import type { FieldDef, ReadonlyColumn } from "./Ecs/component.ts";
import type { WithSpawned } from "./Ecs/Spawned.ts";
import { EventBus, defining } from "./EventBus.ts";
import { MOST_FIELDS } from "./EventColumns.ts";
import { Events } from "./Services.ts";
import type { Sim } from "./Services.ts";
import { lookup, service } from "./Util/lookup.ts";
import type { Given } from "./Util/lookup.ts";

/**
 * The handle to one event type that `yield* Event.Reader(SomeEvent)` gives
 * the code of any stage, which reads the events its holder has not seen yet.
 * To emit, the code of the tick asks for `yield* Event.Emitter(SomeEvent)`.
 *
 * @category Models
 */
export interface Reader<P> {
  /**
   * Returns the events not yet seen through this handle, oldest first. In the
   * tick, they are the events emitted before the code reading them began to
   * run.
   */
  readonly read: () => readonly P[];
}

/**
 * The handle to one event type that `yield* Event.Emitter(SomeEvent)` gives
 * the code of the tick: a system of the tick, a handler or a plugin's setup. It emits
 * events and reads the ones its holder hasn't seen yet. The holder reads its
 * own events on its next run.
 *
 * @category Models
 */
export interface Emitter<P> extends Reader<P> {
  /**
   * Queues an event. It is a plain synchronous call, so a query loop can make
   * it. It is a method, so a handle of any payload is an
   * `Emitter<unknown>`. An entity in the payload may be one that
   * `Commands.spawn` returned, since the event is read once that entity is
   * placed.
   */
  emit(payload: WithSpawned<P>): void;
}

/**
 * An event type, as `Event.define` makes it. The code of any stage reads it
 * with `yield* Event.Reader(SomeEvent)`, and the code of the tick emits it
 * with `yield* Event.Emitter(SomeEvent)`.
 *
 * @category Models
 */
export class Event<P> {
  readonly name: string;
  /** Converts a payload to and from JSON. Derived from the event's schema. */
  readonly codec: Schema.Codec<P, unknown>;

  constructor(name: string, codec: Schema.Codec<P, unknown>) {
    this.name = name;
    this.codec = codec;
    defining(this as Event<unknown>);
  }
}

/**
 * A field of an event kept in columns: a number, as `Field.f64`, `Field.f32`,
 * `Field.i32`, `Field.u32`, `Field.u16` and `Field.u8` hold one.
 *
 * @category Models
 */
export type ColumnField = FieldDef<
  number,
  | Float32Array
  | Float64Array
  | Int32Array
  | Uint32Array
  | Uint16Array
  | Uint8Array
>;

/**
 * The fields of an event kept in columns, by name, as `Event.columns` takes
 * them.
 *
 * @category Models
 */
export type ColumnFields = { readonly [name: string]: ColumnField };

/**
 * One event of an event kept in columns, as an object of its fields: what
 * `Sound.on`, `ui.events`, a save and `Event.encode` take it as.
 *
 * @category Type-level
 */
export type Row<F extends ColumnFields> = { readonly [K in keyof F]: number };

/** The last member of a union, in whatever order the compiler keeps it. */
type LastOf<U> = (U extends unknown ? (last: () => U) => void : never) extends (
  last: infer I
) => void
  ? I extends () => infer L
    ? L
    : never
  : never;

/** One `number` for each member of a union. */
type NumbersFor<U, L = LastOf<U>> = [U] extends [never]
  ? []
  : [...NumbersFor<Exclude<U, L>>, number];

/**
 * What `push` takes: one number for each field of an event kept in columns,
 * in the order the event defines its fields.
 *
 * @category Type-level
 */
export type Values<F extends ColumnFields> = NumbersFor<keyof F>;

/**
 * Events of an event kept in columns, as a reader is handed them: `count`
 * events, the first `count` rows of each column.
 *
 *   const { count, columns } = (yield* Event.Reader(Damaged)).read()
 *   for (let i = 0; i < count; i++) show(columns.x[i]!, columns.amount[i]!)
 *
 * It is the reader's own, and its next read fills it again: read it before
 * then, and keep a number, not a column.
 *
 * @category Models
 */
export interface Batch<F extends ColumnFields> {
  /** How many events it holds. */
  readonly count: number;
  /** A column for each field, by name, of the field's kind. */
  readonly columns: { readonly [K in keyof F]: ReadonlyColumn<number> };
}

/**
 * The handle to an event kept in columns that `yield* Event.Reader(SomeEvent)`
 * gives the code of any stage, which reads the events its holder has not seen
 * yet, as `Event.Reader` does those of any event.
 *
 * @category Models
 */
export interface ColumnsReader<F extends ColumnFields> {
  /**
   * Returns the events not yet seen through this handle, oldest first, as
   * one batch. It makes nothing: the batch is the handle's own, filled
   * again by each read.
   */
  readonly read: () => Batch<F>;
}

/**
 * The handle to an event kept in columns that `yield* Event.Emitter(SomeEvent)`
 * gives the code of the tick, which pushes events and reads the ones its
 * holder hasn't seen yet. The holder reads its own events on its next run.
 *
 * @category Models
 */
export interface ColumnsEmitter<
  F extends ColumnFields,
> extends ColumnsReader<F> {
  /**
   * Queues an event: one number for each field, in the order the event
   * defines its fields. It makes no object, so a loop can push hundreds a
   * tick. A field keeps what its kind holds, as a component's does: a `u8`
   * keeps 300 as 44, and an `f32` rounds.
   */
  push(...values: Values<F>): void;
}

/**
 * An event kept in columns, as `Event.columns` makes it. It is an event whose
 * payload is a row of numbers, so anything that takes an event takes it, and
 * hands it a `Row`. In the tick it is pushed, and in any stage it is read a
 * batch at a time.
 *
 * @category Models
 */
export class Columns<F extends ColumnFields> extends Event<Row<F>> {
  /** The fields, by name, in the order `push` takes them. */
  readonly fields: F;

  constructor(name: string, fields: F) {
    super(name, rowCodec(name, fields));
    this.fields = fields;
  }
}

const NUMBER_KINDS = new Set(["f32", "f64", "i32", "u32", "u16", "u8"]);

/** The codec of a row of `fields`, which it checks are numbers, and few enough. */
const rowCodec = <F extends ColumnFields>(
  name: string,
  fields: F
): Schema.Codec<Row<F>, unknown> => {
  const names = Object.keys(fields);
  if (names.length > MOST_FIELDS) {
    throw new Error(
      `The event "${name}" has ${names.length} fields. An event kept in columns has at most ${MOST_FIELDS}: make it two events, or an event of objects with Event.define.`
    );
  }
  for (const field of names) {
    const def = fields[field]!;
    if (!NUMBER_KINDS.has(def.kind) || def.bool === true) {
      throw new Error(
        `The field "${field}" of the event "${name}" is not a number. An event kept in columns holds numbers: Field.f64, f32, i32, u32, u16 or u8.`
      );
    }
  }
  return Schema.toCodecJson(
    Schema.Struct(
      Object.fromEntries(names.map((field) => [field, Schema.Number]))
    )
  ) as unknown as Schema.Codec<Row<F>, unknown>;
};

/**
 * Defines an event kept in columns: an event of up to eight numbers, which a
 * system pushes with no object and a reader reads a batch at a time. For a
 * fact that happens hundreds of times a tick, such as a hit, a burst or a
 * sound to play.
 *
 *   const Damaged = Event.columns("combat/Damaged", {
 *     x: Field.f64,
 *     y: Field.f64,
 *     amount: Field.f64,
 *     kind: Field.u8,
 *   })
 *
 *   // in a system of the tick
 *   const damaged = yield* Event.Emitter(Damaged)
 *   damaged.push(x, y, dealt, kind)       // in the order of the fields
 *
 *   // in any stage
 *   const { count, columns } = (yield* Event.Reader(Damaged)).read()
 *   for (let i = 0; i < count; i++) show(columns.x[i]!, columns.amount[i]!)
 *
 * Its events are read as any event's are: each once by each system, in the
 * tick, in the frame and input stages, and through a rewind. Its waiting
 * events are hashed as columns, and a save holds each as an object of its
 * fields. `Sound.on`, `ui.events`, `Event.encode` and `Event.decode` take it
 * as an event whose payload is that object, a `Row`.
 *
 * **Gotchas**
 *
 * - A field is a number of one of the kinds `Field.f64`, `f32`, `i32`,
 *   `u32`, `u16` and `u8` give, and an event has at most eight. Any other
 *   field, or more, throws here.
 * - `push` takes the numbers in the order the fields are written in. The
 *   compiler checks how many it is given, and not which is which.
 * - The batch a read returns is its handle's own, and the handle's next read
 *   fills it again.
 *
 * @category Constructors
 */
export const columns = <const F extends ColumnFields>(
  name: string,
  fields: F
): Columns<F> => new Columns(name, fields);

/**
 * The payload of an event of type `E`, what its `Reader` reads and its
 * `Emitter` takes:
 *
 *   const Hit = Event.define("game/Hit", Schema.Struct({ amount: Schema.Number }))
 *   const shown = (hit: Event.PayloadOf<typeof Hit>) => hit.amount
 *
 * @category Type-level
 */
export type PayloadOf<E> = E extends Event<infer P> ? P : never;

const readerOf = <P>(given: Given, event: Event<P>): Reader<P> => {
  const handle = service(given, Events).handle(event);
  return { read: () => handle.read() };
};

/**
 * Asks for an event's `Event.Reader` in the current app, which reads the
 * events its holder has not seen yet. The code of any stage can ask.
 *
 *   for (const hit of (yield* Event.Reader(Collided)).read()) ...
 *
 * For an event kept in columns, it is an `Event.ColumnsReader`, which reads
 * a batch: `(yield* Event.Reader(Damaged)).read()`.
 *
 * @category Capabilities
 */
export function Reader<F extends ColumnFields>(
  event: Columns<F>
): Effect.Effect<ColumnsReader<F>, never, Events>;
export function Reader<P>(
  event: Event<P>
): Effect.Effect<Reader<P>, never, Events>;
export function Reader(
  event: Event<unknown>
): Effect.Effect<Reader<unknown> | ColumnsReader<ColumnFields>, never, Events> {
  return lookup(readerOf, event);
}

const emitterOf = <P>(given: Given, event: Event<P>): Emitter<P> => {
  const bus = service(given, Events);
  if (!(bus instanceof EventBus)) {
    throw new Error(
      `Event.Emitter(${event.name}) was asked for outside the tick. The frame stage and the input stage read events, and only the tick emits.`
    );
  }
  return bus.handle(event);
};

/**
 * Asks for an event's `Event.Emitter` in the current app: the same events,
 * with `emit`. Asking for it adds `Sim` to the system's requirements, and a
 * system of the frame or input stage that requires `Sim` doesn't compile.
 *
 *   const collided = yield* Event.Emitter(Collided)
 *   collided.emit({ a, b })
 *
 * For an event kept in columns, it is an `Event.ColumnsEmitter`, which
 * pushes: `(yield* Event.Emitter(Damaged)).push(x, y, amount, kind)`.
 *
 * @category Capabilities
 */
export function Emitter<F extends ColumnFields>(
  event: Columns<F>
): Effect.Effect<ColumnsEmitter<F>, never, Events | Sim>;
export function Emitter<P>(
  event: Event<P>
): Effect.Effect<Emitter<P>, never, Events | Sim>;
export function Emitter(
  event: Event<unknown>
): Effect.Effect<
  Emitter<unknown> | ColumnsEmitter<ColumnFields>,
  never,
  Events | Sim
> {
  return lookup(emitterOf, event);
}

/**
 * Defines an event type, with the schema of its payload. The payload type is
 * inferred from the schema:
 * `Event.define("physics/Collided", Schema.Struct({ ... }))`. An event with no
 * payload takes only its name, `Event.define("game/Started")`, and is emitted
 * with none, `emit()`.
 *
 * **Gotchas**
 *
 * An event's name identifies it in an app and in a save, so prefix each name
 * with its feature. When two different events share a name, the second throws
 * the first time an app uses it.
 *
 * @category Constructors
 */
export function define(name: string): Event<void>;
export function define<S extends Schema.Codec<unknown, unknown>>(
  name: string,
  payload: S
): Event<S["Type"]>;
export function define(
  name: string,
  payload: Schema.Codec<unknown, unknown> = Schema.Void
): Event<unknown> {
  return new Event<unknown>(name, Schema.toCodecJson(payload));
}

/**
 * An event's payload couldn't be encoded to JSON, or decoded from it.
 *
 * @category Errors
 */
export class Invalid extends Data.TaggedError("EventInvalid")<{
  readonly event: string;
  /** What was wrong, as the schema reported it. */
  readonly message: string;
}> {}

const convert = <P, A>(
  def: Event<P>,
  run: (codec: Schema.Codec<P, unknown>) => Exit.Exit<A, unknown>
): Exit.Exit<A, Invalid> => {
  const exit = run(def.codec);
  if (Exit.isSuccess(exit)) {
    return Exit.succeed(exit.value);
  }
  const error = Cause.squash(exit.cause);
  return Exit.fail(
    new Invalid({
      event: def.name,
      message: error instanceof Error ? error.message : String(error),
    })
  );
};

/**
 * Encodes an event's payload to the JSON form a save holds it in, for a tool
 * or a message to another program. Fails with `Event.Invalid` when the event's
 * schema rejects the payload.
 *
 * @category Codecs
 */
export const encode = <P>(
  def: Event<P>,
  payload: P
): Exit.Exit<unknown, Invalid> =>
  convert(def, (codec) => Schema.encodeUnknownExit(codec)(payload));

/**
 * Decodes an event's payload from its JSON form, and validates it against the
 * event's schema. Fails with `Event.Invalid` when the data doesn't match the
 * schema.
 *
 * @category Codecs
 */
export const decode = <P>(
  def: Event<P>,
  data: unknown
): Exit.Exit<P, Invalid> =>
  convert(def, (codec) => Schema.decodeUnknownExit(codec)(data));

/**
 * The name of the store that holds an app's waiting events, as a snapshot
 * lists it in `readSnapshot(save.world).stores`. Each entry of the store is
 * `{ name, waiting, read }`: the event's name, the waiting events in JSON form
 * with the oldest first, and how many of them each system and handler has
 * read.
 *
 * @category Constants
 */
export const STORE = "arcadekit/events";

/**
 * The app's events as `yield* Events` hands them, which read and have no
 * `emit`. A system of the tick emits through `Event.Emitter`.
 *
 * @category Models
 */
export interface ReadingEvents {
  /** Returns a handle to an event type, which reads it. */
  handle<F extends ColumnFields>(def: Columns<F>): ColumnsReader<F>;
  handle<P>(def: Event<P>): Reader<P>;
}
