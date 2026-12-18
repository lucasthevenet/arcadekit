import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import type * as Scope from "effect/Scope"
import type * as Game from "../Game.js"
import type * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import type * as Tick from "../Tick.js"
import { drive } from "../internal/drive.js"
import { capacity } from "../internal/runtime.js"
import { Trace } from "../internal/trace.js"
import * as Multiplayer from "../multiplayer/Multiplayer.js"
import type * as Transport from "../transport/Transport.js"

export interface Options<L extends Input.Layout> extends Multiplayer.Options {
  /** Sampled once for every predicted tick. Defaults to neutral controls. */
  readonly input?: Effect.Effect<Partial<Input.State<L>>>
}

export type Error = Transport.Failure | Multiplayer.InputError | Multiplayer.Desync
export type JoinError = Multiplayer.InvalidPacket | Game.InvalidCheckpoint | Transport.Failure

export interface Handle<D extends Scene.Spec, P extends string, L extends Input.Layout, C>
  extends Omit<Multiplayer.Session<D, P>, "awaitExit"> {
  readonly player: P
  readonly send: Multiplayer.Client<D, P, L, C>["send"]
  /** The measured lead `advance` holds between the predicted and the confirmed tick. */
  readonly lead: Effect.Effect<number, Game.Closed>
  readonly awaitExit: Effect.Effect<void, Error>
}

export interface Manual<D extends Scene.Spec, P extends string, L extends Input.Layout, C> extends Handle<D, P, L, C> {
  /** Drive one fixed tick: predict zero, one or two ticks to hold the lead and send their packets. */
  readonly advance: Effect.Effect<void, Error | Game.Closed>
}

function make<D extends Scene.Spec, P extends string, L extends Input.Layout, C, E, R>(
  definition: Multiplayer.Definition<D, P, L, C, E, R>, player: P, connection: Transport.Connection,
  options: Options<L>, driver?: Tick.Options
) {
  return Effect.gen(function*() {
    // The first packet is the host snapshot. Once joined, the loop below closes the connection when it ends.
    const client = yield* Effect.flatMap(connection.receive, snapshot =>
      Multiplayer.client(definition, player, snapshot, options)).pipe(Effect.onError(() => connection.close))
    const limit = capacity(options.maxPrediction ?? 12)
    const sample = options.input ?? Effect.succeed({})
    const failure = Deferred.makeUnsafe<never, Error>()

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
    }).pipe(Effect.tapError(error => error._tag === "Closed" ? Effect.void : Deferred.fail(failure, error)))

    const read = Effect.forever(Effect.flatMap(connection.receive, client.receive))
    const tasks = [read, Deferred.await(failure), client.awaitExit]
    const running = Effect.raceAllFirst(driver === undefined ? tasks :
      [...tasks, drive(definition.game.scene.spec.clock, driver, Effect.as(advance, true))])
    const loop = yield* Effect.forkScoped(running.pipe(
      Effect.catchTag("Closed", () => client.awaitExit),
      Effect.ensuring(Effect.andThen(client.stop, connection.close))
    ), { startImmediately: true })
    const handle: Handle<D, P, L, C> = {
      match: client.match, [Trace]: client[Trace], read: client.read, changes: client.changes,
      frames: client.frames, events: client.events, checkpoint: client.checkpoint,
      player, send: client.send, lead: client.lead,
      stop: Effect.andThen(client.stop, Effect.asVoid(Fiber.await(loop))),
      awaitExit: Fiber.join(loop)
    }
    return { handle, advance }
  })
}

/** Join over a connection and drive predictions manually, for tests or a shared render clock. Owns the connection. */
export function open<D extends Scene.Spec, P extends string, L extends Input.Layout, C, E, R>(
  definition: Multiplayer.Definition<D, P, L, C, E, R>, player: NoInfer<P>, connection: Transport.Connection,
  options: Options<NoInfer<L>> = {}
): Effect.Effect<Manual<D, P, L, C>, JoinError, Scope.Scope> {
  return Effect.map(make(definition, player, connection, options), ({ handle, advance }) => ({ ...handle, advance }))
}

/** Join and predict at the scene's fixed rate until stopped or its scope closes. Owns the connection. */
export function start<D extends Scene.Spec, P extends string, L extends Input.Layout, C, E, R>(
  definition: Multiplayer.Definition<D, P, L, C, E, R>, player: NoInfer<P>, connection: Transport.Connection,
  options: Options<NoInfer<L>> & Tick.Options = {}
): Effect.Effect<Handle<D, P, L, C>, JoinError, Scope.Scope> {
  return Effect.map(make(definition, player, connection, options, options), ({ handle }) => handle)
}
