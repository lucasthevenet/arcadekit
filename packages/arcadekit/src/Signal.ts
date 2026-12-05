/**
 * Signals tell the views of a game what happened in it: the frame stage, the
 * input stage and code outside the simulation, such as sound and a UI.
 *
 *   const Fell = Signal.define("game/Fell", Schema.Struct({ who: Schema.String }))
 *
 *   // in a system of the tick
 *   const fell = yield* Signal.Emitter(Fell)
 *   fell.emit({ who })                      // plain call, fine inside loops
 *
 *   // in a system of the frame stage or the input stage
 *   for (const { who } of (yield* Signal.Reader(Fell)).read()) ...
 *
 * The world never holds a signal. A save, the hash and a capture leave it
 * out, so a tick can emit hundreds at no cost to them. The code of the tick
 * doesn't read one: a system of the tick or a handler that asks for a
 * `Signal.Reader` throws. What a rule of the game reads is an `Event`.
 *
 * Each system of the frame stage and the input stage hears each signal once,
 * once the code that emitted it has run. After a session takes a game back
 * to run the same ticks again, each signal of those ticks is heard once.
 * After a game goes back and plays on, as an undo does, its signals are
 * heard afresh. A signal that an action's handler emitted before it refused
 * the action is never heard. `app.inspect().events` lists those of the last
 * tick.
 *
 * Only the simulation emits. No log holds a signal, so code outside the
 * simulation issues an action whose handler emits the signal.
 *
 * The signal's schema gives the payload its type, and nothing else: a signal
 * is never written down, so no payload is encoded. Emitting is a plain call
 * that validates nothing.
 */
import type { Effect, Schema } from "effect";

import type { WithSpawned } from "./Ecs/Spawned.ts";
import { EventBus, defining } from "./EventBus.ts";
import { Events } from "./Services.ts";
import type { Sim } from "./Services.ts";
import { lookup, service } from "./Util/lookup.ts";
import type { Given } from "./Util/lookup.ts";

declare const Types: unique symbol;

/**
 * The handle to one signal that `yield* Signal.Reader(SomeSignal)` gives a
 * system of the frame stage or the input stage, which reads the signals its
 * holder has not heard yet. To emit, the code of the tick asks for
 * `yield* Signal.Emitter(SomeSignal)`.
 *
 * @category Models
 */
export interface Reader<P> {
  /** Returns the signals not yet heard through this handle, oldest first. */
  readonly read: () => readonly P[];
}

/**
 * The handle to one signal that `yield* Signal.Emitter(SomeSignal)` gives the
 * code of the tick: a system of the tick, a handler or a plugin's setup. It
 * emits, and reads nothing.
 *
 * @category Models
 */
export interface Emitter<P> {
  /**
   * Queues a signal. It is a plain synchronous call, so a query loop can make
   * it. It is a method, so a handle of any payload is an
   * `Emitter<unknown>`. An entity in the payload may be one that
   * `Commands.spawn` returned, since the signal is read once that entity is
   * placed.
   */
  emit(payload: WithSpawned<P>): void;
}

/**
 * A signal, as `Signal.define` makes it. A system of the frame stage or the
 * input stage reads it with `yield* Signal.Reader(SomeSignal)`, and the code
 * of the tick emits it with `yield* Signal.Emitter(SomeSignal)`.
 *
 * @category Models
 */
export class Signal<P> {
  /** Which of the two kinds it is: an `Event.Event` has `"event"`. */
  readonly kind = "signal";
  readonly name: string;
  /** @internal Holds no value. It carries the payload's type. */
  declare readonly [Types]?: { readonly payload: P };

  constructor(name: string) {
    this.name = name;
    defining(this as Signal<unknown>);
  }
}

/**
 * The payload of a signal of type `S`, what its `Reader` reads and its
 * `Emitter` takes:
 *
 *   const Hit = Signal.define("game/Hit", Schema.Struct({ amount: Schema.Number }))
 *   const shown = (hit: Signal.PayloadOf<typeof Hit>) => hit.amount
 *
 * @category Type-level
 */
export type PayloadOf<S> = S extends Signal<infer P> ? P : never;

const readerOf = <P>(given: Given, signal: Signal<P>): Reader<P> => {
  const handle = service(given, Events).handle(signal);
  return { read: () => handle.read() };
};

/**
 * Asks for a signal's `Signal.Reader` in the current app, which reads the
 * signals its holder has not heard yet. A system of the frame stage or the
 * input stage asks, and so can code outside the simulation. The code of the
 * tick that asks throws: the world never holds a signal, and the tick reads
 * an `Event`.
 *
 *   for (const { who } of (yield* Signal.Reader(Fell)).read()) ...
 *
 * @category Capabilities
 */
export const Reader = <P>(
  signal: Signal<P>
): Effect.Effect<Reader<P>, never, Events> => lookup(readerOf, signal);

const emitterOf = <P>(given: Given, signal: Signal<P>): Emitter<P> => {
  const bus = service(given, Events);
  if (!(bus instanceof EventBus)) {
    throw new Error(
      `Signal.Emitter(${signal.name}) was asked for outside the tick. The frame stage and the input stage read signals, and only the tick emits.`
    );
  }
  return bus.emitter(signal);
};

/**
 * Asks for a signal's `Signal.Emitter` in the current app, which emits it.
 * Asking for it adds `Sim` to the system's requirements, and a system of the
 * frame or input stage that requires `Sim` doesn't compile.
 *
 *   const fell = yield* Signal.Emitter(Fell)
 *   fell.emit({ who })
 *
 * @category Capabilities
 */
export const Emitter = <P>(
  signal: Signal<P>
): Effect.Effect<Emitter<P>, never, Events | Sim> => lookup(emitterOf, signal);

/**
 * Defines a signal, with the schema of its payload. The payload type is
 * inferred from the schema:
 * `Signal.define("fx/Sparked", Schema.Struct({ ... }))`. A signal with no
 * payload takes only its name, `Signal.define("game/Started")`, and is
 * emitted with none, `emit()`.
 *
 * **Gotchas**
 *
 * A signal's name identifies it in an app, as an event's does, so prefix
 * each name with its feature. When two different signals or events share a
 * name, the second throws the first time an app uses it.
 *
 * @category Constructors
 */
export function define(name: string): Signal<void>;
export function define<S extends Schema.Codec<unknown, unknown>>(
  name: string,
  payload: S
): Signal<S["Type"]>;
export function define(name: string): Signal<unknown> {
  return new Signal<unknown>(name);
}
