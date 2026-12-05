/**
 * Events let systems and handlers signal that something happened,
 * without knowing about each other.
 *
 *   const Collided = Event.define("physics/Collided", Schema.Struct({ a: EntityId, b: EntityId }))
 *
 *   // in a system of the tick
 *   const collided = yield* Event.Emitter(Collided)
 *   collided.emit({ a, b })                 // plain call, fine inside loops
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
 * that validates nothing.
 */
import { Schema } from "effect";
import type { Effect } from "effect";

import type { WithSpawned } from "./Ecs/Spawned.ts";
import { EventBus, defining } from "./EventBus.ts";
import type { Message } from "./Message.ts";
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
 * the code of the tick: a system of the tick, a handler or a plugin's setup.
 * It emits, and reads nothing.
 *
 * @category Models
 */
export interface Emitter<P> {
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
  /** Which of the two kinds it is: a `Message.Message` has `"message"`. */
  readonly kind = "event";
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
 * @category Capabilities
 */
export const Reader = <P>(
  event: Event<P>
): Effect.Effect<Reader<P>, never, Events> => lookup(readerOf, event);

const emitterOf = <P>(given: Given, event: Event<P>): Emitter<P> => {
  const bus = service(given, Events);
  if (!(bus instanceof EventBus)) {
    throw new Error(
      `Event.Emitter(${event.name}) was asked for outside the tick. The frame stage and the input stage read events, and only the tick emits.`
    );
  }
  return bus.emitter(event);
};

/**
 * Asks for an event's `Event.Emitter` in the current app, which emits it.
 * Asking for it adds `Sim` to the system's requirements, and a
 * system of the frame or input stage that requires `Sim` doesn't compile.
 *
 *   const collided = yield* Event.Emitter(Collided)
 *   collided.emit({ a, b })
 *
 * @category Capabilities
 */
export const Emitter = <P>(
  event: Event<P>
): Effect.Effect<Emitter<P>, never, Events | Sim> => lookup(emitterOf, event);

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
 * The app's events and messages as `yield* Events` hands them, which read
 * and have no `emit`. A system of the tick emits through `Event.Emitter` and
 * `Message.Emitter`.
 *
 * @category Models
 */
export interface ReadingEvents {
  /** Returns a handle to an event or a message, which reads it. */
  handle<P>(def: Event<P> | Message<P>): Reader<P>;
}
