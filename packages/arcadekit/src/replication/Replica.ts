import * as Effect from "effect/Effect"
import * as Semaphore from "effect/Semaphore"
import type * as Scene from "../Scene.js"
import type * as Scope from "effect/Scope"
import type * as Input from "../Input.js"
import { capacity } from "../internal/runtime.js"
import type * as Multiplayer from "../multiplayer/Multiplayer.js"
import { protocol } from "../multiplayer/wire.js"
import type * as Transport from "../transport/Transport.js"
import { Failure, type Contract, type View, type Definition, type Projection, type Authority } from "./model.js"
import { project } from "./publisher.js"
import { receiver, type ReceiverOptions } from "./receiver.js"

export * from "./model.js"
export { receiver, type Receiver, type ReceiverOptions } from "./receiver.js"

/** A client needs only the output codecs, interpolation rule and (for players) input metadata. */
export function define<S, V = never, O = never>(contract: Contract<S, V, O>): Definition<S, V, O> {
  if (!contract.name.trim() || contract.name.length > 256) throw new TypeError("Invalid replication name")
  capacity(contract.version)
  if (contract.messages?.some(message => message.source !== "player")) throw new TypeError("Expected player messages")
  const view = Object.freeze({ ...contract, ...(contract.messages && { messages: Object.freeze([...contract.messages]) }) })
  function make<D extends Scene.Spec, P extends string, X>(options: Projection<D, P, X, S, V, O> & {
    readonly game?: Authority<D, P>
    readonly scene?: Scene.Scene<D>
  }) {
    function bind(authority: Authority<D, P>) {
      if (options.scene && authority.scene.step !== options.scene.step) throw new TypeError("Projection belongs to another scene")
      return project(authority, view, options)
    }
    return options.game ? bind(options.game) : Object.freeze({ bind })
  }
  return Object.freeze({ ...view, make: make as Definition<S, V, O>["make"] })
}

export interface Stats {
  readonly full: number
  readonly delta: number
  readonly resync: number
  readonly bytes: number
}

export type Error = Failure | Transport.Failure
export type Options = Omit<ReceiverOptions, "player" | "signature">

export interface Client<S, V, O> {
  readonly latest: View<S, V, O>
  readonly stats: Stats
  /** Read until a newer view is available, acknowledging updates and requesting recovery when needed. */
  readonly next: Effect.Effect<View<S, V, O>, Error>
  readonly sample: (tick: number) => View<S, V, O>
  readonly close: Effect.Effect<void>
}

export type Spectator<S, V> = Client<S, V, never>

export interface Player<S, V, O, L extends Input.Layout, C> extends Client<S, V, O> {
  /**
   * Send the controls for a tick. Each command is sent once and applies at that tick, or at the earliest tick
   * still open if the packet is late. Replicated views carry no receipts, so read the outcome from the view.
   */
  readonly send: (tick: number, input?: Partial<Input.State<L>>, commands?: readonly C[]) => Effect.Effect<void, Error>
}

function connect<S, V, O>(contract: Contract<S, V, O>, link: Transport.Connection, options: ReceiverOptions) {
  return Effect.gen(function*() {
    yield* Effect.addFinalizer(() => link.close)
    const decoder = receiver(contract, options)
    const encoder = new TextEncoder()
    const reader = Semaphore.makeUnsafe(1), writer = Semaphore.makeUnsafe(1)
    const send = (packet: string) => writer.withPermit(link.send(packet))
    let full = 0, delta = 0, resync = 0, bytes = 0
    const next = reader.withPermit(Effect.gen(function*() {
      while (true) {
        const packet = yield* link.receive
        const update = yield* Effect.try({
          try: () => decoder.receive(packet),
          catch: cause => cause instanceof Failure ? cause : new Failure({ reason: "malformed", cause })
        })
        bytes += encoder.encode(packet).byteLength
        yield* send(update.reply)
        if (update._tag === "Full") full++
        else if (update._tag === "Delta") delta++
        else {
          if (update._tag === "Resync") resync++
          continue
        }
        return decoder.latest!
      }
    })).pipe(Effect.onError(() => link.close))
    yield* next
    const client: Client<S, V, O> = {
      get latest() { return decoder.latest! },
      get stats() { return { full, delta, resync, bytes } },
      next, sample: tick => decoder.sample(tick)!, close: link.close
    }
    return { client, send, accepted: decoder.accepted, generation: decoder.generation }
  })
}

/** Open a read-only connection. Spectators acknowledge deliveries but cannot send game inputs. */
export function spectator<S, V, O>(contract: Contract<S, V, O>, link: Transport.Connection, options: Options = {}):
  Effect.Effect<Spectator<S, V>, Error, Scope.Scope> {
  const { owner: _, ...visible } = contract
  return Effect.map(connect<S, V, never>(visible, link, { ...options, player: null }), session => session.client)
}

/** Pass a bound roster or its public input metadata. Projections contain no authoritative receipts, so sending returns no ticket. */
export function player<S, V, O, P extends string, L extends Input.Layout, C = never>(
  contract: Contract<S, V, O>,
  rules: Multiplayer.Protocol<P, L, C>,
  player: NoInfer<P>, link: Transport.Connection, options: Options = {}
): Effect.Effect<Player<S, V, O, L, C>, Error, Scope.Scope> {
  return Effect.gen(function*() {
    if (!rules.players.includes(player)) return yield* Effect.fail(new Failure({ reason: "protocol" }))
    const wire = protocol(rules)
    const opened = yield* connect(contract, link, { ...options, player, signature: rules.signature })
    const { client } = opened
    // Number above the host's floor so a reconnect never reuses an id the host already accepted.
    let cursor = opened.accepted
    const encode = (tick: number, input: Partial<Input.State<L>>, commands: readonly C[]) => Effect.try({
      try() {
        const queue = commands.map((value, i) => ({ ...wire.command(opened.generation, cursor + i + 1, value), until: undefined }))
        const { packet } = wire.submit(client.latest.match, player, opened.generation, tick, input, queue)
        cursor += queue.length
        return packet
      },
      catch: cause => new Failure({ reason: "malformed", cause })
    })
    return Object.assign(client, {
      send: (tick: number, input: Partial<Input.State<L>> = {}, commands: readonly C[] = []) =>
        Effect.flatMap(encode(tick, input, commands), opened.send)
    })
  })
}
