/**
 * Events tell the views of a game what happened in it: the frame stage, the
 * input stage and code outside the simulation, such as sound and a UI.
 *
 *   const Fell = Event.define("game/Fell", Schema.Struct({ who: Schema.String }))
 *
 *   // in a system of the tick
 *   const fell = yield* Event.Emitter(Fell)
 *   fell.emit({ who })                      // plain call, fine inside loops
 *
 *   // in a system of the frame stage or the input stage
 *   for (const { who } of (yield* Event.Reader(Fell)).read()) ...
 *
 * The world never holds an event. A save, the hash and a capture leave it
 * out, so a tick can emit hundreds at no cost to them. The code of the tick
 * doesn't read one: a system of the tick or a handler that asks for an
 * `Event.Reader` throws. What a rule of the game reads is a `Message`.
 *
 * Each system of the frame stage and the input stage hears each event once,
 * once the code that emitted it has run. After a session takes a game back
 * to run the same ticks again, each event of those ticks is heard once.
 * After a game goes back and plays on, as an undo does, its events are heard
 * afresh. An event that an action's handler emitted before it refused the
 * action is never heard. `app.inspect().events` lists those of the last tick.
 *
 * Only the simulation emits. No log holds an event, so code outside the
 * simulation issues an action whose handler emits the event.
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
 * a system of the frame stage or the input stage, which reads the events its
 * holder has not heard yet. To emit, the code of the tick asks for
 * `yield* Event.Emitter(SomeEvent)`.
 *
 * @category Models
 */
export interface Reader<P> {
  /** Returns the events not yet heard through this handle, oldest first. */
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
 * An event type, as `Event.define` makes it. A system of the frame stage or
 * the input stage reads it with `yield* Event.Reader(SomeEvent)`, and the
 * code of the tick emits it with `yield* Event.Emitter(SomeEvent)`.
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
 * events its holder has not heard yet. A system of the frame stage or the
 * input stage asks, and so can code outside the simulation. The code of the
 * tick that asks throws: the world never holds an event, and the tick reads
 * a `Message`.
 *
 *   for (const { who } of (yield* Event.Reader(Fell)).read()) ...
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
 *   const fell = yield* Event.Emitter(Fell)
 *   fell.emit({ who })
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
 * An event's name identifies it in an app, as a message's does, so prefix
 * each name with its feature. When two different events or messages share a
 * name, the second throws the first time an app uses it.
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
  /**
   * Returns a handle to an event or a message, which reads it. Asked by the
   * code of the tick for an event, it throws.
   */
  handle<P>(def: Event<P> | Message<P>): Reader<P>;
}
