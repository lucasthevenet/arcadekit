import * as Effect from "effect/Effect"
import * as Semaphore from "effect/Semaphore"
import type * as Scene from "../Scene.js"
import type * as Scope from "effect/Scope"
import type * as Input from "../Input.js"
import { capacity } from "../internal/runtime.js"
import type * as Multiplayer from "../multiplayer/Multiplayer.js"
import { protocol } from "../multiplayer/wire.js"
import type * as Transport from "../transport/Transport.js"
import { simulation } from "../internal/kernel/contract.js"
import { Failure, type Command, type Contract, type View, type Definition, type Projection, type Authority, type Received } from "./model.js"
import { project, type Source } from "./publisher.js"
import { Shows } from "./peer.js"
import { receiver, type ReceiverOptions } from "./receiver.js"
import { projector, type SessionProjection } from "./session.js"

export * from "./model.js"
export { receiver, type Receiver, type ReceiverOptions } from "./receiver.js"
export { type Projector, type SessionProjection } from "./session.js"

/** What the encoder needs of an old scene's authority: the seat labels it was bound to, and who holds each one. */
function sceneSource<D extends Scene.Spec, P extends string>(rules: Authority<D, P>): Source<Scene.State<D>> {
  const players = rules.players as readonly string[]
  return {
    signature: rules.signature,
    messages: rules.scene.spec.messages?.filter(message => message.source === "player") ?? [],
    knows: player => players.includes(player),
    tick: state => state.tick,
    seated(state, player) {
      const slot = players.indexOf(player)
      const status = state.players[slot]
      return status?.present ? { slot, member: status.member } : undefined
    }
  }
}

/** A client needs only the output codecs, interpolation rule and (for players) input metadata. */
export function define<S, V = never, O = never, const M extends readonly Command[] = readonly []>(
  contract: Contract<S, V, O> & { readonly messages?: M }
): Definition<S, V, O, M> {
  if (!contract.name.trim() || contract.name.length > 256) throw new TypeError("Invalid replication name")
  capacity(contract.version)
  if (contract.messages?.some(message => message.source !== "player")) throw new TypeError("Expected player messages")
  const view = Object.freeze({ ...contract, ...(contract.messages && { messages: Object.freeze([...contract.messages]) }) })
  function make<D extends Scene.Spec, P extends string, X>(options: Projection<Scene.State<D>, P, X, S, V, O> & {
    readonly game?: Authority<D, P>
    readonly scene?: Scene.Scene<D>
  }) {
    function bind(authority: Authority<D, P>) {
      if (options.scene && authority.scene.step !== options.scene.step) throw new TypeError("Projection belongs to another scene")
      return project<Scene.State<D>, P, S, V, O, X>(sceneSource(authority), view, options)
    }
    return options.game ? bind(options.game) : Object.freeze({ bind })
  }
  /** Built once and kept, because a view and a replicated child have to name the very same scene. */
  let shown: Received<S, V, O, M> | undefined
  return Object.freeze({
    ...view,
    make: make as Definition<S, V, O>["make"],
    project: ((logic: Scene.AnyLogic, options: SessionProjection<unknown, never, S, V, O>) =>
      projector(logic, view, options)) as unknown as Definition<S, V, O>["project"],
    get scene() {
      // A node nothing here runs: its model is the newest view, and the link is what puts it there. It names the
      // messages its views may raise, and its handlers never run, because the authority's scenes answer them.
      const contracted = simulation({
        name: contract.name, messages: [...view.messages ?? []], shares: ({ model }) => model
      }) as unknown as { readonly logic: (program: {}) => Scene.AnyLogic }
      const logic = contracted.logic({
        update: Object.fromEntries((view.messages ?? []).map(({ tag }) => [tag, ($: unknown) => $]))
      })
      return shown ??= Object.freeze({ ...logic, [Shows]: view }) as unknown as Received<S, V, O, M>
    }
  })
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
