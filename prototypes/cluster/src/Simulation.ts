import * as Cause from "effect/Cause"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"
import * as Random from "effect/Random"
import * as Ref from "effect/Ref"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import type * as Rpc from "effect/rpc/Rpc"
import * as RpcSchema from "effect/rpc/RpcSchema"
import { Player, Roster, Tick, type Input } from "arcadekit"
import { freeze } from "arcadekit/Utils"
import { Activation, type Address } from "./activation.ts"
import { Authenticated, Caller, NotPlaying, Sender } from "./Player.ts"
import type { Client, HandlersFrom, Options, Scene } from "./Scene.ts"

/** Nothing handles this address, or the simulation closed before the request was confirmed. */
export class SceneUnavailable extends Data.TaggedError("SceneUnavailable")<{ readonly address: Address }> {}
/** A handler threw, suspended or called back into a busy scene. The tick is undone. */
export class TickFailed extends Data.TaggedError("TickFailed")<{ readonly tick: number; readonly cause: unknown }> {}

export interface Message {
  readonly address: Address
  readonly tag: string
  readonly payload: unknown
  readonly sender: Player.Id | null
}

/** Everything a tick depends on. Record these to replay, or edit one to correct a prediction. */
export interface Frame {
  readonly roster?: readonly Player.Status[]
  readonly controls?: Readonly<Record<string, Partial<Input.State<Input.Layout>>>>
  readonly messages?: readonly Message[]
}

interface Cell {
  readonly ref: Ref.Ref<unknown>
  readonly schema: Schema.ConstraintCodec<unknown, unknown>
  readonly check: (value: unknown) => unknown
  committed: unknown
}
type Handler = (request: { address: Address; tick: number; payload: unknown }) => Effect.Effect<unknown, unknown> | Stream.Stream<unknown, unknown>
interface Registration {
  readonly scene: { readonly protocol: { readonly requests: ReadonlyMap<string, Rpc.Any> } }
  readonly build: Effect.Effect<Record<string, Handler>, never, Activation>
  readonly options: Options
}
interface Instance {
  readonly address: Address
  readonly registration: Registration
  readonly cells: Map<string, Cell>
  readonly ticks: Effect.Effect<void>[]
  readonly rosters: Effect.Effect<void>[]
  handlers: Record<string, Handler>
  context: Context.Context<Activation>
  busy: boolean
  held: boolean
  usedAt: number
}

/** An in-memory copy for rollback. It shares immutable values with the live simulation. */
export interface Snapshot {
  readonly tick: number
  readonly random: number
  readonly players: readonly Player.Status[]
  readonly instances: readonly {
    readonly instance: Instance; readonly held: boolean; readonly usedAt: number; readonly values: readonly unknown[]
  }[]
}

const Encoded = Schema.fromJsonString(Schema.Struct({
  tick: Schema.Int, random: Schema.Int, players: Schema.Array(Schema.Any),
  scenes: Schema.Array(Schema.Struct({
    type: Schema.String, id: Schema.String, held: Schema.Boolean, usedAt: Schema.Int,
    state: Schema.Record(Schema.String, Schema.Unknown)
  }))
}))

export class Config extends Context.Reference("arcadekit/cluster/Config", {
  defaultValue: () => ({ clock: Tick.fixed(60), seed: 0 })
}) {}

/** Owns every scene instance and the clock they share. Plays the part of `Sharding`. */
export class Simulation extends Context.Service<Simulation, {
  readonly register: <Rpcs extends Rpc.Any>(
    scene: Scene<string, Rpcs>, build: Effect.Effect<HandlersFrom<Rpcs>, never, any>, options: Options
  ) => Effect.Effect<void, never, any>
  readonly client: <Rpcs extends Rpc.Any>(scene: Scene<string, Rpcs>, id: string) => Client<Rpcs>
  /** Advance one tick, then answer its requests and publish its feeds. Returns the frame it consumed. */
  readonly step: (frame?: Frame) => Effect.Effect<Frame, TickFailed>
  /** Advance one tick without answering or publishing. Rewind before stepping it for real. */
  readonly predict: (frame?: Frame) => Effect.Effect<void, TickFailed>
  readonly snapshot: Effect.Effect<Snapshot>
  readonly rewind: (snapshot: Snapshot) => Effect.Effect<void>
  readonly checkpoint: Effect.Effect<string>
  readonly restore: (checkpoint: string) => Effect.Effect<void, Schema.SchemaError | SceneUnavailable>
}>()("arcadekit/cluster/Simulation") {}

const InTick = Context.Reference<boolean>("arcadekit/cluster/InTick", { defaultValue: () => false })
const keyOf = (address: Address) => JSON.stringify([address.type, address.id])

const make = Effect.gen(function*() {
  const { clock, seed } = yield* Config
  const scenes = new Map<string, Registration>()
  const instances = new Map<string, Instance>()
  const queue: { readonly message: Message; readonly reply: Deferred.Deferred<unknown, unknown> }[] = []
  let undo: (() => void)[] = []
  let outbox: (() => void)[] = []
  let tick = 0, random = seed, closed = false
  let players: readonly Player.Status[] = [{ slot: 0, member: Player.Id.make("0"), present: true }]
  let roster = Roster.fromPlayers(players)
  let controls: NonNullable<Frame["controls"]> = {}

  // Effect reads time and randomness from the context, so ordinary `Random` and `Clock` calls replay.
  const next = () => {
    random = (random + 0x6d2b79f5) >>> 0
    let t = Math.imul(random ^ (random >>> 15), 1 | random)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000
  }
  const millis = () => Math.round(tick * clock.dt * 1000)
  const nanos = () => BigInt(millis()) * 1_000_000n
  const ambient = Context.empty().pipe(
    Context.add(InTick, true),
    Context.add(Random.Random, { nextDoubleUnsafe: next, nextIntUnsafe: () => Math.floor((next() - 0.5) * Number.MAX_SAFE_INTEGER) }),
    Context.add(Clock.Clock, {
      currentTimeMillisUnsafe: millis, currentTimeMillis: Effect.sync(millis),
      currentTimeNanosUnsafe: nanos, currentTimeNanos: Effect.sync(nanos),
      monotonicTimeNanosUnsafe: nanos, monotonicTimeNanos: Effect.sync(nanos),
      sleep: () => Effect.die(new TypeError("A scene cannot sleep. Count ticks instead."))
    })
  )

  function activate(address: Address, saved: Readonly<Record<string, unknown>> = {}) {
    return Effect.suspend(() => {
      const key = keyOf(address), existing = instances.get(key)
      if (existing) return Effect.succeed(existing)
      const registration = scenes.get(address.type)
      if (!registration) return Effect.fail(new SceneUnavailable({ address }))
      const instance: Instance = {
        address, registration, cells: new Map(), ticks: [], rosters: [], handlers: {},
        context: Context.empty() as never, busy: false, held: false, usedAt: tick
      }
      instance.context = Context.add(ambient, Activation, {
        address, roster: () => roster,
        controls: id => roster.present(id) ? controls[id] : undefined,
        onTick: run => { instance.ticks.push(run) },
        onRoster: run => { instance.rosters.push(run) },
        publish: send => { outbox.push(send) },
        keepAlive: enabled => {
          const before = instance.held
          undo.push(() => { instance.held = before })
          instance.held = enabled
        },
        state(name, schema, initial) {
          if (instance.cells.has(name)) throw new TypeError(`Duplicate state ${name}`)
          const value = Object.hasOwn(saved, name) ? Schema.decodeUnknownSync(schema)(saved[name]) : initial
          const check = Schema.decodeUnknownSync(Schema.toType(schema), { onExcessProperty: "error" })
          const ref = Ref.makeUnsafe<unknown>(freeze(check(value)))
          instance.cells.set(name, { ref, schema, check, committed: ref.ref.current })
          return ref
        }
      })
      instances.set(key, instance)
      undo.push(() => { instances.delete(key) })
      return Effect.map(Effect.provideContext(registration.build, instance.context), handlers => {
        instance.handlers = handlers
        return instance
      })
    })
  }

  /** Run a handler with exclusive access. A typed failure undoes every write made since it began. */
  function enter<A, E>(instance: Instance, run: Effect.Effect<A, E>): Effect.Effect<A, E> {
    return Effect.suspend(() => {
      if (instance.busy) return Effect.die(new TypeError(`${keyOf(instance.address)} called itself through another scene`))
      const mark = undo.length, sent = outbox.length
      for (const { ref } of instance.cells.values()) {
        const before = ref.ref.current
        undo.push(() => { ref.ref.current = before })
      }
      instance.busy = true
      return Effect.onExit(run, exit => Effect.sync(() => {
        instance.busy = false
        if (Exit.isSuccess(exit)) return
        while (undo.length > mark) undo.pop()!()
        outbox.length = sent
      }))
    })
  }

  const dispatch = ({ address, tag, payload, sender }: Message): Effect.Effect<unknown, unknown> =>
    Effect.flatMap(activate(address), instance => {
      const rpc = instance.registration.scene.protocol.requests.get(tag) as Rpc.AnyWithProps
      const player = sender === null ? undefined : roster.get(sender)
      let context: Context.Context<Activation> = instance.context
      if (rpc.middlewares.has(Authenticated)) {
        if (!player?.present) return Effect.fail(new NotPlaying())
        context = Context.add(context, Sender, player)
      }
      instance.usedAt = tick
      return enter(instance, Effect.provideContext(Effect.suspend(() => {
        const result = instance.handlers[tag]!({ address, tick, payload })
        return Effect.isEffect(result) ? result : Effect.succeed(result)
      }), context))
    })

  const capture = (): Snapshot => ({
    tick, random, players,
    instances: Array.from(instances.values(), instance => ({
      instance, held: instance.held, usedAt: instance.usedAt,
      values: Array.from(instance.cells.values(), cell => cell.ref.ref.current)
    }))
  })
  function rewind(to: Snapshot) {
    tick = to.tick
    random = to.random
    players = to.players
    roster = Roster.fromPlayers(players)
    instances.clear()
    for (const { instance, held, usedAt, values } of to.instances) {
      Object.assign(instance, { held, usedAt, busy: false })
      let i = 0
      for (const cell of instance.cells.values()) cell.ref.ref.current = values[i++]
      instances.set(keyOf(instance.address), instance)
    }
  }

  function advance(frame: Frame, messages: readonly Message[]) {
    const before = capture()
    const changed = frame.roster !== undefined && frame.roster !== players
    undo = []
    outbox = []
    tick++
    if (changed) {
      players = frame.roster!
      roster = Roster.fromPlayers(players)
    }
    controls = frame.controls ?? {}
    // The whole tick runs in one synchronous fiber. Suspending is a defect.
    // An instance starts ticking on the tick after the request that created it.
    const running = [...instances.values()]
    const exit = Effect.runSyncExitWith(ambient)(Effect.gen(function*() {
      if (changed) {
        for (const instance of running) for (const run of instance.rosters) yield* enter(instance, run)
      }
      const replies: Exit.Exit<unknown, unknown>[] = []
      for (const message of messages) {
        const reply = yield* Effect.exit(dispatch(message))
        if (Exit.isFailure(reply) && Cause.hasDies(reply.cause)) return yield* reply
        replies.push(reply)
      }
      for (const instance of running) for (const run of instance.ticks) yield* enter(instance, run)
      return replies
    }))
    try {
      if (Exit.isFailure(exit)) throw exit.cause
      for (const [key, { cells, held, usedAt, registration: { options } }] of instances) {
        for (const cell of cells.values()) {
          const value = cell.ref.ref.current
          if (value === cell.committed) continue
          cell.check(value)
          cell.committed = freeze(value)
        }
        if (!held && tick - usedAt >= (options.maxIdleTicks ?? Infinity)) instances.delete(key)
      }
      return { replies: exit.value as Exit.Exit<unknown, unknown>[], sends: outbox }
    } catch (cause) {
      const failed = tick
      rewind(before)
      throw new TickFailed({ tick: failed, cause })
    }
  }
  const attempt = <A>(run: () => A) => Effect.try({
    try: run, catch: cause => cause instanceof TickFailed ? cause : new TickFailed({ tick, cause })
  })

  yield* Effect.addFinalizer(() => Effect.sync(() => {
    closed = true
    for (const { message, reply } of queue.splice(0)) {
      Deferred.doneUnsafe(reply, Effect.fail(new SceneUnavailable(message)))
    }
  }))

  return Simulation.of({
    register: (scene, build, options) => Effect.contextWith((context: Context.Context<never>) => Effect.sync(() => {
      if (scenes.has(scene.type)) throw new TypeError(`Duplicate scene ${scene.type}`)
      const services = Context.omit(Scope.Scope)(context as Context.Context<Scope.Scope>)
      scenes.set(scene.type, {
        scene, options,
        // Domain services come from the layer. Handlers keep them after the build completes.
        build: Effect.contextWith((activation: Context.Context<Activation>) => {
          const provided = Context.merge(services, activation)
          return Effect.map(Effect.provideContext(build, provided), handlers => Object.fromEntries(
            Object.entries(handlers as unknown as Record<string, Handler>).map(([tag, handle]) => [tag, (request => {
              const result = handle(request)
              return Effect.isEffect(result)
                ? Effect.updateContext(result, (current: Context.Context<never>) => Context.merge(services, current)) : result
            }) satisfies Handler])
          ))
        }) as Registration["build"]
      })
    })),
    client(scene, id) {
      const address = { type: scene.type, id }
      return Object.fromEntries(Array.from(scene.protocol.requests as ReadonlyMap<string, Rpc.Any>, ([tag, value]) => {
        const rpc = value as Rpc.AnyWithProps
        const call = (input: unknown) => Effect.withFiber<unknown, unknown>(fiber => {
          const payload = rpc.payloadSchema.make(input as never)
          const message: Message = { address, tag, payload, sender: fiber.getRef(Caller) }
          // Scenes call each other within the tick. Everyone else waits for a tick to confirm.
          if (fiber.getRef(InTick)) return dispatch(message)
          if (closed || !scenes.has(scene.type)) return Effect.fail(new SceneUnavailable({ address }))
          const reply = Deferred.makeUnsafe<unknown, unknown>()
          queue.push({ message, reply })
          return Deferred.await(reply)
        })
        return [tag, RpcSchema.isStreamSchema(rpc.successSchema)
          ? (input: unknown) => Stream.unwrap(call(input) as Effect.Effect<Stream.Stream<unknown>, unknown>) : call]
      })) as never
    },
    step: (frame = {}) => attempt(() => {
      const waiting = frame.messages ? [] : queue.splice(0)
      const messages = frame.messages ?? waiting.map(request => request.message)
      let result: ReturnType<typeof advance>
      try {
        result = advance(frame, messages)
      } catch (cause) {
        for (const { reply } of waiting) Deferred.doneUnsafe(reply, Effect.die(cause))
        throw cause
      }
      for (const [index, { reply }] of waiting.entries()) Deferred.doneUnsafe(reply, result.replies[index]!)
      for (const send of result.sends) send()
      return { ...frame, messages }
    }),
    predict: (frame = {}) => attempt(() => { advance(frame, frame.messages ?? []) }),
    snapshot: Effect.sync(capture),
    rewind: to => Effect.sync(() => rewind(to)),
    checkpoint: Effect.sync(() => Schema.encodeSync(Encoded)({
      tick, random, players,
      scenes: Array.from(instances.values(), ({ address, held, usedAt, cells }) => ({
        ...address, held, usedAt,
        state: Object.fromEntries(Array.from(cells, ([name, { ref, schema }]) => [name, Schema.encodeUnknownSync(schema)(ref.ref.current)]))
      }))
    })),
    restore: json => Effect.gen(function*() {
      const saved = yield* Schema.decodeUnknownEffect(Encoded)(json)
      rewind({ ...saved, instances: [] })
      for (const { type, id, held, usedAt, state } of saved.scenes) {
        const instance = yield* activate({ type, id }, state)
        Object.assign(instance, { held, usedAt })
      }
      random = saved.random
    }).pipe(Effect.provideContext(ambient))
  })
})

/** A manually stepped, in-process simulation. */
export const layer: Layer.Layer<Simulation> = Layer.effect(Simulation, make)

export const layerConfig = (config: { readonly clock: Tick.Fixed; readonly seed?: number }) =>
  Layer.succeed(Config, { seed: 0, ...config })
