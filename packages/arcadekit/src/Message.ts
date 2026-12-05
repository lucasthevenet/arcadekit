/**
 * Messages let systems and handlers tell each other that something happened,
 * without knowing about each other.
 *
 *   const Collided = Message.define("physics/Collided", Schema.Struct({ a: EntityId, b: EntityId }))
 *
 *   // in a system of the tick
 *   const collided = yield* Message.Emitter(Collided)
 *   collided.emit({ a, b })                 // plain call, fine inside loops
 *
 *   // in any stage
 *   for (const hit of (yield* Message.Reader(Collided)).read()) ...  // unseen ones, from before this run
 *
 * Every system sees every message exactly once, whatever order the systems
 * run in. A system that runs before the emitter sees the message on the next
 * tick, so a message emitted while systems run is kept until the end of the
 * following tick. The emitter itself reads the message on its next run. A
 * system or a handler reads only what was emitted before its run began, so an
 * entity that a message names is spawned by the time the message is read. A
 * message that a dispatched action's handler emits between ticks is dropped
 * at the end of the next tick.
 *
 * Only the simulation emits. No log holds a message, so code outside the
 * simulation issues an action whose handler emits the message.
 *
 * A system that `System.runIf` has disabled misses the messages of the ticks
 * it skipped. When it runs again, those messages are gone, and so are the
 * changes its change queries would have seen in them.
 *
 * The world holds the messages waiting to be read, with where each system
 * and handler has read to: a save, the hash, a capture and a rewind cover
 * them, and a refused action takes back what its handler emitted and read.
 * The frame stage, the input stage and outside code hear each message too,
 * as they hear an `Event`. What only they hear is an event, which the world
 * never holds.
 *
 * The message's schema gives the payload its type. Emitting is a plain call
 * that validates nothing. The schema converts a payload to JSON only when the
 * message leaves the program: in a save, which holds the messages waiting to
 * be read, or through `Message.encode` and `Message.decode`, for a tool.
 */
import { Cause, Data, Exit, Schema } from "effect";
import type { Effect } from "effect";

import type { WithSpawned } from "./Ecs/Spawned.ts";
import { EventBus, defining } from "./EventBus.ts";
import { Events } from "./Services.ts";
import type { Sim } from "./Services.ts";
import { lookup, service } from "./Util/lookup.ts";
import type { Given } from "./Util/lookup.ts";

/**
 * The handle to one message that `yield* Message.Reader(SomeMessage)` gives
 * the code of any stage, which reads the messages its holder has not seen
 * yet.
 *
 * @category Models
 */
export interface Reader<P> {
  /**
   * Returns the messages not yet seen through this handle, oldest first. In
   * the tick, they are the messages emitted before the code reading them
   * began to run.
   */
  readonly read: () => readonly P[];
}

/**
 * The handle to one message that `yield* Message.Emitter(SomeMessage)` gives
 * the code of the tick: a system of the tick, a handler or a plugin's setup.
 * It emits, and reads nothing: code that reads the message too asks for its
 * `Message.Reader` as well, and the two share where it has read to.
 *
 * @category Models
 */
export interface Emitter<P> {
  /**
   * Queues a message. It is a plain synchronous call, so a query loop can
   * make it. It is a method, so a handle of any payload is an
   * `Emitter<unknown>`. An entity in the payload may be one that
   * `Commands.spawn` returned, since the message is read once that entity is
   * placed.
   */
  emit(payload: WithSpawned<P>): void;
}

/**
 * A message, as `Message.define` makes it. The code of any stage reads it
 * with `yield* Message.Reader(SomeMessage)`, and the code of the tick emits
 * it with `yield* Message.Emitter(SomeMessage)`.
 *
 * @category Models
 */
export class Message<P> {
  /** Which of the two kinds it is: an `Event.Event` has `"event"`. */
  readonly kind = "message";
  readonly name: string;
  /** Converts a payload to and from JSON. Derived from the message's schema. */
  readonly codec: Schema.Codec<P, unknown>;

  constructor(name: string, codec: Schema.Codec<P, unknown>) {
    this.name = name;
    this.codec = codec;
    defining(this as Message<unknown>);
  }
}

/**
 * The payload of a message of type `M`, what its `Reader` reads and its
 * `Emitter` takes:
 *
 *   const Hit = Message.define("game/Hit", Schema.Struct({ amount: Schema.Number }))
 *   const dealt = (hit: Message.PayloadOf<typeof Hit>) => hit.amount
 *
 * @category Type-level
 */
export type PayloadOf<M> = M extends Message<infer P> ? P : never;

const readerOf = <P>(given: Given, message: Message<P>): Reader<P> => {
  const handle = service(given, Events).handle(message);
  return { read: () => handle.read() };
};

/**
 * Asks for a message's `Message.Reader` in the current app, which reads the
 * messages its holder has not seen yet. The code of any stage can ask.
 *
 *   for (const hit of (yield* Message.Reader(Collided)).read()) ...
 *
 * @category Capabilities
 */
export const Reader = <P>(
  message: Message<P>
): Effect.Effect<Reader<P>, never, Events> => lookup(readerOf, message);

const emitterOf = <P>(given: Given, message: Message<P>): Emitter<P> => {
  const bus = service(given, Events);
  if (!(bus instanceof EventBus)) {
    throw new Error(
      `Message.Emitter(${message.name}) was asked for outside the tick. The frame stage and the input stage read messages, and only the tick emits.`
    );
  }
  return bus.emitter(message);
};

/**
 * Asks for a message's `Message.Emitter` in the current app, which emits it.
 * Asking for it adds `Sim` to the system's requirements, and a system of the
 * frame or input stage that requires `Sim` doesn't compile.
 *
 *   const collided = yield* Message.Emitter(Collided)
 *   collided.emit({ a, b })
 *
 * @category Capabilities
 */
export const Emitter = <P>(
  message: Message<P>
): Effect.Effect<Emitter<P>, never, Events | Sim> => lookup(emitterOf, message);

/**
 * Defines a message, with the schema of its payload. The payload type is
 * inferred from the schema:
 * `Message.define("physics/Collided", Schema.Struct({ ... }))`. A message
 * with no payload takes only its name, `Message.define("game/Started")`, and
 * is emitted with none, `emit()`.
 *
 * **Gotchas**
 *
 * A message's name identifies it in an app and in a save, so prefix each
 * name with its feature. When two different messages or events share a
 * name, the second throws the first time an app uses it.
 *
 * @category Constructors
 */
export function define(name: string): Message<void>;
export function define<S extends Schema.Codec<unknown, unknown>>(
  name: string,
  payload: S
): Message<S["Type"]>;
export function define(
  name: string,
  payload: Schema.Codec<unknown, unknown> = Schema.Void
): Message<unknown> {
  return new Message<unknown>(name, Schema.toCodecJson(payload));
}

/**
 * A message's payload couldn't be encoded to JSON, or decoded from it.
 *
 * @category Errors
 */
export class Invalid extends Data.TaggedError("MessageInvalid")<{
  /** The name of the message the payload is of. */
  readonly of: string;
  /** What was wrong, as the schema reported it. */
  readonly message: string;
}> {}

const convert = <P, A>(
  def: Message<P>,
  run: (codec: Schema.Codec<P, unknown>) => Exit.Exit<A, unknown>
): Exit.Exit<A, Invalid> => {
  const exit = run(def.codec);
  if (Exit.isSuccess(exit)) {
    return Exit.succeed(exit.value);
  }
  const error = Cause.squash(exit.cause);
  return Exit.fail(
    new Invalid({
      of: def.name,
      message: error instanceof Error ? error.message : String(error),
    })
  );
};

/**
 * Encodes a message's payload to the JSON form a save holds it in, for a
 * tool or for another program. Fails with `Message.Invalid` when the
 * message's schema rejects the payload.
 *
 * @category Codecs
 */
export const encode = <P>(
  def: Message<P>,
  payload: P
): Exit.Exit<unknown, Invalid> =>
  convert(def, (codec) => Schema.encodeUnknownExit(codec)(payload));

/**
 * Decodes a message's payload from its JSON form, and validates it against
 * the message's schema. Fails with `Message.Invalid` when the data doesn't
 * match the schema.
 *
 * @category Codecs
 */
export const decode = <P>(
  def: Message<P>,
  data: unknown
): Exit.Exit<P, Invalid> =>
  convert(def, (codec) => Schema.decodeUnknownExit(codec)(data));

/**
 * The name of the store that holds an app's waiting messages, as a snapshot
 * lists it in `readSnapshot(save.world).stores`. The store holds one
 * `{ name, waiting, read }` for each message that has any waiting, in order
 * of name: the message's name, the waiting messages in JSON form with the
 * oldest first, and how many of them each system and handler has read.
 *
 * @category Constants
 */
export const STORE = "arcadekit/messages";
