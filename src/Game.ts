import * as Data from "effect/Data"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as Pipeable from "effect/Pipeable"
import * as Queue from "effect/Queue"
import type * as Scope from "effect/Scope"
import type * as Stream from "effect/Stream"
import type * as Policy from "./Policy.js"
import type * as Scene from "./Scene.js"
import { freeze } from "./internal/data.js"
import { Closed, Lagged } from "./internal/errors.js"
import { observations, type Confirmed } from "./internal/observations.js"

export { Closed, Lagged, type Confirmed }

export class Game<D extends Scene.Spec, E = never, R = never> extends Pipeable.Class {
  constructor(
    readonly scene: Scene.Scene<D>,
    readonly policies: readonly Policy.Policy<D, E, R>[]
  ) {
    super()
  }
}

export function fromScene<D extends Scene.Spec>(scene: Scene.Scene<D>): Game<D> {
  return new Game(scene, [])
}

export function withPolicy<D extends Scene.Spec, E, R>(policy: Policy.Policy<D, E, R>) {
  return <E0, R0>(game: Game<D, E0, R0>): Game<D, E0 | E, R0 | R> => {
    if (game.scene !== policy.scene) throw new TypeError("Policy belongs to a different scene")
    return new Game<D, E0 | E, R0 | R>(game.scene, [...game.policies, policy])
  }
}

export class InputFull extends Data.TaggedError("InputFull") {}
export class PolicyBusy extends Data.TaggedError("PolicyBusy") {}
export class TickFailed extends Data.TaggedError("TickFailed")<{
  readonly tick: number
  readonly cause: unknown
}> {}

export interface Options {
  readonly seed?: number
  readonly inputCapacity?: number
  readonly policyCapacity?: number
  readonly eventCapacity?: number
}

type Outcome<D extends Scene.Spec> = Scene.Receipt<Scene.Actions<D>>
type For<D extends Scene.Spec, A extends Scene.Intent<D>> =
  Scene.Receipt<Extract<Scene.Actions<D>, { readonly tag: A["_tag"] }>>

export interface Ticket<A> {
  readonly awaitConfirmed: Effect.Effect<A, Closed>
}

export interface Session<D extends Scene.Spec, E = never> {
  readonly send: <A extends Scene.Intent<D>>(action: A) => Effect.Effect<Ticket<For<D, A>>, Closed | InputFull>
  readonly step: (input?: Partial<Scene.Controls<D>>) => Effect.Effect<Scene.Frame<D>, Closed | PolicyBusy | TickFailed>
  readonly read: <A>(select: (state: Scene.State<D>) => A) => Effect.Effect<A, Closed>
  readonly changes: <A>(select: (state: Scene.State<D>) => A) => Stream.Stream<A, Closed>
  readonly events: Stream.Stream<Confirmed<D>, Closed | Lagged>
  /** The last committed state remains available for diagnostics after a failure. */
  readonly checkpoint: Effect.Effect<string>
  readonly awaitExit: Effect.Effect<void, E | TickFailed>
  readonly stop: Effect.Effect<void>
}

function capacity(n: number) {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError("Capacity must be a positive integer")
  return n
}

/** Open a locally authoritative session. The caller drives ticks and owns the scope. */
export function open<D extends Scene.Spec, E, R>(
  game: Game<D, E, R>,
  props: Scene.Props<D>,
  options: Options = {}
): Effect.Effect<Session<D, E>, never, R | Scope.Scope> {
  return Effect.gen(function*() {
    const { scene, policies } = game
    let state = scene.initial(props, options)
    const actions: Scene.Intent<D>[] = []
    const tickets: Deferred.Deferred<Outcome<D>, Closed>[] = []
    const inputLimit = capacity(options.inputCapacity ?? 256)
    const observers = observations<D>(() => state, capacity(options.eventCapacity ?? 256))
    const queue = yield* Queue.dropping<Scene.Frame<D>>(capacity(options.policyCapacity ?? 64))
    const exit = yield* Deferred.make<void, E | TickFailed>()
    let closed = false

    function close() {
      closed = true
      observers.close()
      for (const ticket of tickets) Deferred.doneUnsafe(ticket, Effect.fail(new Closed()))
      actions.length = tickets.length = 0
      Queue.shutdownUnsafe(queue)
    }

    // One consumer respects both event order and policy installation order.
    const tags = new Set(policies.map(p => p.tag))
    const consume = Effect.gen(function*() {
      const frame = yield* Queue.take(queue)
      for (const event of frame.events) {
        for (const policy of policies) {
          if (policy.tag === event._tag) yield* policy.run(frame.state, event)
        }
      }
    })
    const worker = yield* Effect.forkScoped(
      Effect.scoped(Effect.forever(consume)).pipe(Effect.onExit(result => Effect.sync(() => {
        if (!closed && Exit.isFailure(result)) {
          close()
          Deferred.doneUnsafe(exit, Effect.failCause(result.cause))
        }
      })))
    )

    const stop = Effect.uninterruptible(Effect.gen(function*() {
      if (!closed) close()
      yield* Fiber.interrupt(worker)
      Deferred.doneUnsafe(exit, Effect.void)
    }))
    yield* Effect.addFinalizer(() => stop)

    function send<A extends Scene.Intent<D>>(action: A) {
      return Effect.suspend<Ticket<For<D, A>>, Closed | InputFull, never>(() => {
        if (closed) return Effect.fail(new Closed())
        if (actions.length === inputLimit) return Effect.fail(new InputFull())
        const ticket = Deferred.makeUnsafe<Outcome<D>, Closed>()
        actions.push(freeze(action))
        tickets.push(ticket)
        // A committed frame has exactly one receipt per intent, in enqueue order.
        const awaitConfirmed = Deferred.await(ticket) as Effect.Effect<For<D, A>, Closed>
        return Effect.succeed({ awaitConfirmed })
      })
    }

    const step: Session<D, E>["step"] = (input = {}) =>
      Effect.suspend<Scene.Frame<D>, Closed | PolicyBusy | TickFailed, never>(() => {
        if (closed) return Effect.fail(new Closed())
        // Reserve room before evaluating rules. Busy leaves the tick and all tickets untouched.
        if (Queue.isFullUnsafe(queue)) return Effect.fail(new PolicyBusy())
        let frame: Scene.Frame<D>
        try {
          frame = scene.step(state, { actions, input })
        } catch (cause) {
          const error = new TickFailed({ tick: state.tick + 1, cause })
          Deferred.doneUnsafe(exit, Effect.fail(error))
          close()
          return Effect.andThen(stop, Effect.fail(error))
        }
        state = frame.state
        observers.publish(frame)
        if (frame.events.some(event => tags.has(event._tag))) Queue.offerUnsafe(queue, frame)
        frame.receipts.forEach((receipt, i) => Deferred.doneUnsafe(tickets[i]!, Effect.succeed(receipt)))
        actions.length = tickets.length = 0
        return Effect.succeed(frame)
      })

    return {
      send,
      step,
      changes: observers.changes,
      events: observers.events,
      read: <A>(select: (state: Scene.State<D>) => A) =>
        Effect.suspend(() => closed ? Effect.fail(new Closed()) : Effect.succeed(select(state))),
      checkpoint: Effect.sync(() => scene.checkpoint(state)),
      awaitExit: Deferred.await(exit),
      stop
    }
  })
}
