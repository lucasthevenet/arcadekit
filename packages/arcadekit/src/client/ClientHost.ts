import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Exit from "effect/Exit"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import * as Session from "../Session.js"
import type * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import type * as Tick from "../Tick.js"
import { drive } from "../internal/drive.js"
import { capacity } from "../internal/runtime.js"
import { Trace } from "../internal/trace.js"
import * as Multiplayer from "../multiplayer/Multiplayer.js"
import type * as Transport from "../transport/Transport.js"

/** A transferable reservation. Acquire the authenticated connection only in the join scope. */
export interface Assignment<P extends string, E = never, R = never> {
  readonly match: string
  readonly players: readonly P[]
  readonly player: NoInfer<P>
  readonly connect: Effect.Effect<Transport.Connection, E, R | Scope.Scope>
}

export interface Options<L extends Input.Layout, F = never, R = never> extends Multiplayer.Options {
  /** Sampled once for every predicted tick. Defaults to neutral controls. */
  readonly input?: Effect.Effect<Partial<Input.State<L>>, F, R>
}

export type Error = Transport.Failure | Multiplayer.InputError | Multiplayer.Desync
export type JoinError = Multiplayer.InvalidPacket | Session.InvalidCheckpoint | Transport.Failure

export interface Handle<D extends Scene.Spec, P extends string, F = never>
  extends Omit<Multiplayer.Session<D, P>, "awaitExit" | "read" | "changes">,
    Pick<Session.Session<D>, "read" | "changes"> {
  readonly players: readonly P[]
  /** Network observations include predicted state, corrections and missing samples. */
  readonly prediction: Pick<Multiplayer.Session<D, P>, "read" | "changes">
  readonly player: Multiplayer.RemotePlayer<D, P>
  /** The measured lead `advance` holds between the predicted and the confirmed tick. */
  readonly lead: Effect.Effect<number, Session.Closed>
  readonly awaitExit: Effect.Effect<void, Error | F>
}

export interface Manual<D extends Scene.Spec, P extends string, F = never> extends Handle<D, P, F> {
  /** Drive one fixed tick: predict zero, one or two ticks to hold the lead and send their packets. */
  readonly advance: Effect.Effect<void, Error | F | Session.Closed>
}

function make<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R, C, A, F, S>(
  definition: Multiplayer.Bound<D, P, L, E, R>, player: P,
  connect: Effect.Effect<Transport.Connection, C, A>, options: Options<L, F, S>,
  driver?: { readonly match: string; readonly timing: Tick.Options }
) {
  return Effect.gen(function*() {
    const lifetime = yield* Scope.fork(yield* Effect.scope)
    // Release a failed handshake immediately, even when the caller keeps the enclosing scope.
    const acquire = Effect.gen(function*() {
      const connection = yield* Effect.acquireRelease(connect, link => link.close, { interruptible: true })
      const snapshot = yield* connection.receive
      const client = yield* Multiplayer.client(definition, player, snapshot, options)
      if (driver && client.match !== driver.match) {
        return yield* Effect.fail(new Multiplayer.InvalidPacket({ cause: "Assignment belongs to another match" }))
      }
      return { client, connection }
    })
    const { client, connection } = yield* acquire.pipe(
      Scope.provide(lifetime), Effect.onError(cause => Scope.close(lifetime, Exit.failCause(cause)))
    )
    const limit = capacity(options.maxPrediction ?? 12)
    const sample = options.input ? Effect.provideContext(options.input, yield* Effect.context<S>()) : Effect.succeed({})
    const failure = Deferred.makeUnsafe<never, Error | F>()

    // A skipped tick samples nothing and a doubled tick samples twice, so edge-triggered buttons are kept once.
    const advance = Effect.gen(function*() {
      const ahead = yield* client.read(s => s.predicted.tick - s.confirmed.tick)
      const lead = yield* client.lead
      // A one-tick deadband keeps the local cadence steady when confirmations arrive in bunches.
      const steps = Math.min(limit - ahead, ahead < lead - 2 ? 2 : ahead > lead ? 0 : 1)
      for (let i = 0; i < steps; i++) {
        const { packet } = yield* client.step(yield* sample)
        yield* connection.send(packet)
      }
    }).pipe(Effect.tapError(error => Deferred.fail(failure, error)))

    const read = Effect.forever(Effect.flatMap(connection.receive, client.receive))
    const tasks = [read, Deferred.await(failure), client.awaitExit]
    const running = Effect.raceAllFirst(driver === undefined ? tasks :
      [...tasks, drive(definition.simulation.scene.spec.clock, driver.timing, Effect.as(advance, true))])
    const loop = yield* Effect.forkScoped(running.pipe(
      Effect.catch((error): Effect.Effect<void, Error | F> => {
        if (!(error instanceof Session.Closed)) return Effect.fail(error)
        // A sampler can report Closed independently of the simulation (e.g. a disposed input reader).
        return Effect.matchEffect(client.read(() => undefined), {
          onFailure: () => client.awaitExit,
          onSuccess: () => Effect.fail(error)
        })
      }),
      Effect.onExit(exit => Scope.close(lifetime, exit))
    ), { startImmediately: true })
    const handle: Handle<D, P, F> = {
      match: client.match, players: definition.players, [Trace]: client[Trace],
      read: select => client.read(state => select(state.confirmed)),
      changes: select => client.changes(state => state.confirmed).pipe(Stream.map(select), Stream.changes),
      prediction: { read: client.read, changes: client.changes },
      frames: client.frames, events: client.events, checkpoint: client.checkpoint,
      player: client.player, lead: client.lead,
      stop: Effect.andThen(client.stop, Effect.asVoid(Fiber.await(loop))),
      awaitExit: Fiber.join(loop)
    }
    yield* Effect.addFinalizer(() => handle.stop)
    return { handle, advance }
  })
}

/** Join over a connection and drive predictions manually, for tests or a shared render clock. Owns the connection. */
export function open<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R, F = never, S = never>(
  definition: Multiplayer.Bound<D, P, L, E, R>, player: NoInfer<P>, connection: Transport.Connection,
  options: Options<NoInfer<L>, F, S> = {}
): Effect.Effect<Manual<D, P, F>, JoinError, S | Scope.Scope> {
  return Effect.map(make(definition, player, Effect.succeed(connection), options), ({ handle, advance }) => ({ ...handle, advance }))
}

/** Validate the reservation and first snapshot before publishing a ready, automatically driven session. */
export function join<D extends Scene.Spec, const P extends string, L extends Input.Layout, E, R,
  C, A, F = never, S = never>(
  definition: Multiplayer.Definition<D, L, E, R>, assignment: Assignment<P, C, A>,
  options: Options<NoInfer<L>, F, S> & Tick.Options = {}
): Effect.Effect<Handle<D, P, F>, JoinError | C, Scope.Scope | A | S> {
  return Effect.gen(function*() {
    const { match, players, player, connect } = assignment
    const rules = yield* Effect.try({
      try() {
        const bound = Multiplayer.bind(definition, players)
        if (!match.trim() || !bound.players.includes(player)) throw new TypeError("Invalid assignment")
        return bound
      },
      catch: cause => new Multiplayer.InvalidPacket({ cause })
    })
    const { handle } = yield* make(rules, player, connect, options, { match, timing: options })
    return handle
  })
}
