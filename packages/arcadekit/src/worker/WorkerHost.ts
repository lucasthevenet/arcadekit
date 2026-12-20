import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Input from "../Input.js"
import { tagOf } from "../internal/protocol.js"
import type * as Scene from "../Scene.js"

export const protocol = "arcadekit/worker/3"
export interface Port {
  postMessage(message: unknown, transfer: Transferable[]): void
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void
  removeEventListener(type: "message", listener: (event: MessageEvent) => void): void
  start?(): void
}
export interface ClientPort extends Port {
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void
  addEventListener(type: "error" | "messageerror", listener: (event: Event) => void): void
  removeEventListener(type: "message", listener: (event: MessageEvent) => void): void
  removeEventListener(type: "error" | "messageerror", listener: (event: Event) => void): void
  terminate?(): void
  close?(): void
}
export interface Frame<D extends Scene.Spec> {
  readonly tick: number
  readonly events: readonly Scene.Fact<D>[]
  readonly playerEvents?: NonNullable<Scene.Frame<D>["playerEvents"]>
  readonly buffer: ArrayBuffer | undefined
}
export class Failure extends Data.TaggedError("WorkerFailure")<{
  readonly reason: "busy" | "closed" | "invalid" | "transport" | "timeout" | "remote"
  readonly detail: string
}> {}
export interface Handle<D extends Scene.Spec> {
  readonly initial: Frame<D>
  readonly step: (batch?: Scene.Batch<D>, reuse?: ArrayBuffer) => Effect.Effect<Frame<D>, Failure>
  readonly checkpoint: Effect.Effect<string, Failure>
  readonly stop: Effect.Effect<void>
}
export interface Server<D extends Scene.Spec> {
  readonly build?: string
  /** Return ownership of a render buffer to the host with each frame. */
  readonly project?: (state: Scene.State<D>, reuse: ArrayBuffer | undefined) => ArrayBuffer
  readonly draw?: (canvas: OffscreenCanvas, state: Scene.State<D>) => void
}
export interface Options {
  readonly build?: string
  readonly timeoutMs?: number
  readonly canvas?: OffscreenCanvas
}
export type Start<D extends Scene.Spec> = { readonly checkpoint: string } |
  ({ readonly props: Scene.Props<D> } & NonNullable<Scene.InitialArgs<D>[0]>)

const strict = { onExcessProperty: "error" } as const
function codecs(spec: Scene.Spec, build = "") {
  const messages = new Map(spec.messages?.filter(m => m.source !== "engine").map(a => [a.tag, Schema.encodeUnknownSync(a, strict)]))
  const facts = (events: NonNullable<Scene.Spec["events"]> = []) => new Map(events.map(e => [e.tag, {
    encode: Schema.encodeUnknownSync(e, strict), decode: Schema.decodeUnknownSync(e, strict)
  }]))
  const player = spec.players?.spec
  const props = spec.props ?? Schema.Record(Schema.String, Schema.Never)
  const prepared = spec.prepared
  return {
    identity: JSON.stringify([spec.name, spec.version ?? 1, spec.clock, build, player && [player.name, player.version ?? 1]]),
    encodeProps: Schema.encodeUnknownSync(props, strict),
    decodeProps: Schema.decodeUnknownSync(props, strict),
    encodePrepared: prepared && Schema.encodeUnknownSync(prepared, strict),
    decodePrepared: prepared && Schema.decodeUnknownSync(prepared, strict),
    messages, facts: facts(spec.events), playerFacts: facts(player?.events)
  }
}
function describe(error: unknown) { return error instanceof Error ? error.message : String(error) }

/** Install on a dedicated worker or MessagePort. Requests are committed in sequence. */
export function serve<D extends Scene.Spec>(scene: Scene.Scene<D>, port: Port, options: Server<NoInfer<D>> = {}) {
  const codec = codecs(scene.spec, options.build)
  let state: Scene.State<D> | undefined, canvas: OffscreenCanvas | undefined, sequence = 0
  function receive({ data }: MessageEvent) {
    if (!data || typeof data !== "object" || !Number.isSafeInteger(data.id)) return
    const reply = (body: object, transfer: Transferable[] = []) =>
      port.postMessage({ protocol, id: data.id, ...body }, transfer)
    try {
      if (data.protocol !== protocol || data.identity !== codec.identity) throw new TypeError("Incompatible worker protocol or scene build")
      if (data.id !== sequence + 1) throw new TypeError("Out of order worker request")
      sequence++
      let next: Scene.State<D>
      let events: readonly Scene.Fact<D>[] = []
      let players: Scene.Frame<D>["playerEvents"]
      if (data.kind === "start" && !state) {
        if (data.canvas && !options.draw) throw new TypeError("Missing offscreen renderer")
        canvas = data.canvas
        next = data.checkpoint !== undefined
          ? Effect.runSync(scene.restore(data.checkpoint))
          : scene.initial(codec.decodeProps(data.props) as Scene.Props<D>,
            ...[{ seed: data.seed, players: data.players, prepared: codec.decodePrepared?.(data.prepared) }] as Scene.InitialArgs<D>)
      } else if (data.kind === "step" && state) {
        if (!Array.isArray(data.messages)) throw new TypeError("Invalid messages")
        const messages = data.messages.map(({ message, player }: { message: unknown; player?: { slot: number } }) => {
          const decoded = Effect.runSync(scene.decodeMessage(message))
          return player ? { message: decoded, player } : decoded
        })
        const inputs = data.players?.map((frame: { input: unknown; commands: unknown[] } | undefined) =>
          frame && { input: frame.input, commands: frame.commands.map(value => Effect.runSync(scene.decodeMessage(value))) })
        const frame = scene.step(state, { messages, input: data.input, players: inputs, roster: data.roster })
        next = frame.state
        events = frame.events
        players = frame.playerEvents
      } else if (data.kind === "checkpoint" && state) {
        reply({ checkpoint: scene.checkpoint(state) })
        return
      } else throw new TypeError("Invalid worker request")
      const facts = events.map(e => codec.facts.get(e._tag)!.encode(e))
      const playerEvents = players?.map(list => list.map(e => codec.playerFacts.get(tagOf(e))!.encode(e)))
      const buffer = options.project?.(next, data.buffer)
      if (buffer !== undefined && !(buffer instanceof ArrayBuffer)) throw new TypeError("Expected a render buffer")
      if (canvas) options.draw!(canvas, next)
      reply({ tick: next.tick, events: facts, playerEvents, buffer }, buffer ? [buffer] : [])
      state = next
    } catch (cause) {
      reply({ error: describe(cause) })
    }
  }
  port.addEventListener("message", receive)
  port.start?.()
  return () => {
    port.removeEventListener("message", receive)
    canvas = undefined
    state = undefined
  }
}

type Pending = {
  readonly id: number
  readonly finish: (effect: Effect.Effect<unknown, Failure>) => void
  readonly timer: ReturnType<typeof setTimeout>
}
function connect(port: ClientPort, identity: string, timeout: number) {
  let closed = false, sequence = 0, pending: Pending | undefined
  function settle(result: Effect.Effect<unknown, Failure>) {
    const current = pending
    if (!current) return
    pending = undefined
    clearTimeout(current.timer)
    current.finish(result)
  }
  function receive({ data }: MessageEvent) {
    if (!pending || data?.id !== pending.id) return
    if (data.protocol !== protocol) return close(new Failure({ reason: "invalid", detail: "Worker protocol mismatch" }))
    if (typeof data.error === "string") settle(Effect.fail(new Failure({ reason: "remote", detail: data.error })))
    else settle(Effect.succeed(data))
  }
  function error(event: Event) { close(new Failure({ reason: "transport", detail: event.type })) }
  function close(cause = new Failure({ reason: "closed", detail: "Worker closed" })) {
    if (closed) return
    closed = true
    port.removeEventListener("message", receive)
    port.removeEventListener("error", error)
    port.removeEventListener("messageerror", error)
    port.terminate?.()
    port.close?.()
    settle(Effect.fail(cause))
  }
  port.addEventListener("message", receive)
  port.addEventListener("error", error)
  port.addEventListener("messageerror", error)
  port.start?.()
  function request(body: () => object, transfer: Transferable[] = []) {
    return Effect.callback<unknown, Failure>(resume => {
      if (closed || pending) return resume(Effect.fail(new Failure({
        reason: closed ? "closed" : "busy", detail: closed ? "Worker closed" : "Wait for the previous response"
      })))
      let message
      try { message = body() } catch (cause) {
        return resume(Effect.fail(new Failure({ reason: "invalid", detail: describe(cause) })))
      }
      const id = ++sequence
      const timer = setTimeout(() => close(new Failure({ reason: "timeout", detail: "Worker timed out" })), timeout)
      pending = { id, finish: resume, timer }
      try { port.postMessage({ protocol, identity, id, ...message }, transfer) }
      catch (cause) { close(new Failure({ reason: "transport", detail: describe(cause) })) }
      // An interrupted reply leaves commit status unknown. Retire the endpoint.
      return Effect.sync(() => { if (pending?.id === id) close() })
    })
  }
  return { request, stop: Effect.sync(() => close()) }
}

/** The scope owns the supplied worker or message port. Send at most one request at a time. */
export function open<D extends Scene.Spec>(
  scene: Scene.Scene<D>, port: ClientPort, start: Start<NoInfer<D>>, options: Options = {}
) {
  return Effect.gen(function*() {
    const timeout = options.timeoutMs ?? 10000
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2147483647) throw new RangeError("Invalid worker timeout")
    const codec = codecs(scene.spec, options.build)
    const { request, stop } = yield* Effect.acquireRelease(
      Effect.sync(() => connect(port, codec.identity, timeout)), client => client.stop)
    let tick = -1
    function frame(reply: unknown) {
      return Effect.try({
        try: (): Frame<D> => {
          type Fact = { _tag: string }
          const data = reply as { tick: number; events: Fact[]; playerEvents?: Fact[][]; buffer?: ArrayBuffer }
          if (!Number.isSafeInteger(data.tick) || data.tick < 0 || tick >= 0 && data.tick !== tick + 1 ||
            !Array.isArray(data.events) || data.buffer !== undefined && !(data.buffer instanceof ArrayBuffer)) {
            throw new TypeError("Invalid worker frame")
          }
          const events = data.events.map(e => codec.facts.get(e._tag)!.decode(e) as Scene.Fact<D>)
          const playerEvents = data.playerEvents?.map(list => list.map(e =>
            codec.playerFacts.get(e._tag)!.decode(e)
          )) as Scene.Frame<D>["playerEvents"]
          tick = data.tick
          return { tick, events, ...(playerEvents && { playerEvents }), buffer: data.buffer }
        },
        catch: cause => new Failure({ reason: "invalid", detail: describe(cause) })
      }).pipe(Effect.onError(() => stop))
    }
    const initial = yield* request(() => ({
      kind: "start", canvas: options.canvas,
      ...("checkpoint" in start ? { checkpoint: start.checkpoint } : {
        props: codec.encodeProps(start.props), seed: start.seed, players: start.players, prepared: codec.encodePrepared?.(start.prepared)
      })
    }), options.canvas ? [options.canvas] : []).pipe(Effect.flatMap(frame), Effect.onExit(exit => exit._tag === "Failure" ? stop : Effect.void))
    const client: Handle<D> = {
      initial, stop,
      step: (batch = {}, buffer) => request(() => ({
        kind: "step", buffer, roster: batch.roster,
        input: batch.input && Input.sample(scene.spec.input ?? Input.empty, batch.input),
        players: batch.players?.map(sample => sample && ({
          input: Input.sample((scene.spec.input ?? Input.empty) as Scene.InputLayout<D>, sample.input),
          commands: sample.commands.map(m => codec.messages.get(m._tag)!(m))
        })),
        messages: (batch.messages ?? []).map(a => "_tag" in a
          ? { message: codec.messages.get(a._tag)!(a) }
          : { player: a.player, message: codec.messages.get(a.message._tag)!(a.message) })
      }), buffer ? [buffer] : []).pipe(Effect.flatMap(frame)),
      checkpoint: request(() => ({ kind: "checkpoint" })).pipe(Effect.flatMap(data => {
        const value = (data as { checkpoint?: unknown }).checkpoint
        return typeof value === "string" ? Effect.succeed(value) :
          Effect.fail(new Failure({ reason: "invalid", detail: "Invalid worker checkpoint" }))
      }))
    }
    return client
  })
}
