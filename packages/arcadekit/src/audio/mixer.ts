import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Scope from "effect/Scope"
import { Asset } from "../assets/index.js"
import {
  AudioError, type Channel, type Compressor, type Driver, type Effects, type End, type Media, type Options,
  type Playback, type Position, type ResolvedEffects, type Service, type Settings, type Voice
} from "./driver.js"

interface Bus {
  readonly name: string
  readonly limit: number
  readonly ducks: Set<{ readonly factor: number }>
  readonly reverb: ResolvedEffects["reverb"]
  readonly sends: Set<Bus>
  gain: number
  muted: boolean
}
interface Active {
  readonly options: Playback
  readonly finish: (reason: End) => Effect.Effect<void>
}

function limit(value: number) {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError("Expected a positive voice limit")
  return value
}

function number(value: number, name: string, min = 0, max = Infinity) {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(`Invalid audio ${name}`)
  return value
}

function point(p: Position) {
  if (![p.x, p.y, p.z ?? 0].every(Number.isFinite)) throw new RangeError("Invalid audio position")
  return Object.freeze({ x: p.x, y: p.y, z: p.z ?? 0 })
}

function compressor(options: Compressor): Required<Compressor> {
  return Object.freeze({
    threshold: number(options.threshold ?? -24, "threshold", -100, 0),
    knee: number(options.knee ?? 30, "knee", 0, 40),
    ratio: number(options.ratio ?? 12, "ratio", 1, 20),
    attackMs: number(options.attackMs ?? 3, "attack", 0, 1000),
    releaseMs: number(options.releaseMs ?? 250, "release", 0, 1000)
  })
}

function resolve(effects: Effects): ResolvedEffects {
  return Object.freeze({
    ...(effects.compressor && { compressor: compressor(effects.compressor) }),
    ...(effects.reverb && {
      reverb: Object.freeze({
        impulse: effects.reverb.impulse,
        wet: number(effects.reverb.wet ?? 1, "gain"), dry: number(effects.reverb.dry ?? 0, "gain")
      })
    })
  })
}

function effective(bus: Bus) {
  let factor = bus.muted ? 0 : 1
  for (const duck of bus.ducks) factor = Math.min(factor, duck.factor)
  return factor * bus.gain
}

export function make(driver: Driver, settings: Settings = {}): Effect.Effect<Service, never, Scope.Scope> {
  const capacity = limit(settings.maxVoices ?? 32)
  const maxPending = limit(settings.maxPending ?? capacity)
  const defaults = new Map(Object.entries(settings.buses ?? {}))
  return Effect.gen(function*() {
    let closed = false
    let nextId = 0
    const active = new Map<number, Active>()
    const pending = new Set<Scope.Closeable>()
    const buses = new Map<string, Bus>()

    function bus(name: string) {
      if (!name.trim()) throw new TypeError("Expected an audio bus name")
      let item = buses.get(name)
      if (!item) {
        const config = defaults.get(name)
        const effects = resolve(config ?? {})
        item = {
          name, gain: number(config?.gain ?? 1, "gain"), muted: false,
          limit: limit(config?.maxVoices ?? capacity), ducks: new Set(),
          reverb: effects.reverb, sends: new Set()
        }
        buses.set(name, item)
        if (!closed) {
          if (effects.compressor || effects.reverb) driver.effects(name, effects)
          driver.gain(name, item.gain, 0)
          if (config?.lowpass !== undefined) lowpass(item, config.lowpass, 0)
        }
      }
      return item
    }
    function lowpass(item: Bus, frequency: number, ms: number) {
      number(frequency, "frequency", 10)
      number(ms, "duration")
      if (!closed) driver.lowpass(item.name, frequency, ms)
    }
    /** Every bus feeds master, so master itself can feed no other bus. */
    function feeds(from: Bus, to: Bus): boolean {
      return from === to || (from.name !== "master" && to.name === "master") ||
        Array.from(from.sends).some(next => feeds(next, to))
    }
    function send(from: Bus, to: Bus, gain: number, ms: number) {
      number(gain, "gain")
      number(ms, "duration")
      if (feeds(to, from)) throw new RangeError(`Audio bus ${from.name} cannot send to ${to.name}, which feeds it`)
      from.sends.add(to)
      if (!closed) driver.send(from.name, to.name, gain, ms)
    }
    for (const name of ["master", ...defaults.keys()]) bus(name)
    // Every bus has its effects by now, so a send enters them.
    for (const [name, { sends = {} }] of defaults) {
      for (const [to, gain] of Object.entries(sends)) send(bus(name), bus(to), gain, 0)
    }
    const apply = (item: Bus, ms: number) => {
      if (!closed) driver.gain(item.name, effective(item), ms)
    }

    function victim(group: Bus) {
      const voices = Array.from(active.values())
      const same = voices.filter(v => v.options.bus === group.name)
      const candidates = same.length >= group.limit ? same : voices.length >= capacity ? voices : []
      let first: Active | undefined
      for (const v of candidates) {
        if (!first || v.options.priority < first.options.priority) first = v
      }
      return first
    }

    function play<E, R>(
      load: Effect.Effect<Media, E, R>, options: Options = {}
    ): Effect.Effect<Voice, E | AudioError, R | Scope.Scope> {
      return Effect.gen(function*() {
        if (closed || driver.state() === "closed") return yield* Effect.fail(new AudioError({ reason: "closed" }))
        if (driver.state() !== "running") return yield* Effect.fail(new AudioError({ reason: "suspended" }))
        if (pending.size >= maxPending) return yield* Effect.fail(new AudioError({ reason: "limit" }))
        const group = bus(options.bus ?? "effects")
        const config: Playback = Object.freeze({
          id: ++nextId, bus: group.name, loop: options.loop ?? false,
          priority: number(options.priority ?? 0, "priority", -Infinity),
          gain: number(options.gain ?? 1, "gain"), pan: number(options.pan ?? 0, "pan", -1, 1),
          rate: number(options.rate ?? 1, "rate", Number.MIN_VALUE),
          ...(options.position && { position: point(options.position) })
        })
        const id = config.id
        const scope = Scope.forkUnsafe(yield* Effect.scope)
        const unavailable = () => closed || scope.state._tag === "Closed"
        const done = Deferred.makeUnsafe<End>()
        let reason: End = "released"
        let channel: Channel | undefined
        const finish = (end: End) => Effect.uninterruptible(Effect.suspend(() => {
          if (!active.delete(id)) return Effect.void
          reason = end
          return Scope.close(scope, Exit.void)
        }))

        const start = Effect.gen(function*() {
          if (unavailable()) return yield* Effect.fail(new AudioError({ reason: "closed" }))
          pending.add(scope)
          // Register completion first so awaitEnd observes the released lease and disconnected nodes.
          yield* Effect.addFinalizer(() => Effect.sync(() => {
            active.delete(id)
            channel = undefined
            Deferred.doneUnsafe(done, Effect.succeed(reason))
          }))
          const media = yield* load
          if (unavailable()) return yield* Effect.fail(new AudioError({ reason: "closed" }))
          const node = yield* driver.channel(media, config)
          pending.delete(scope)
          if (unavailable()) return yield* Effect.fail(new AudioError({ reason: "closed" }))
          if (driver.state() !== "running") return yield* Effect.fail(new AudioError({ reason: "suspended" }))

          // Decode first, then reserve the slot before any asynchronous device work.
          const prior = victim(group)
          if (prior && prior.options.priority > config.priority) {
            return yield* Effect.fail(new AudioError({ reason: "limit" }))
          }
          channel = node
          active.set(id, { options: config, finish })
          if (prior) yield* prior.finish("stolen")
          if (!active.has(id)) return yield* Effect.fail(new AudioError({ reason: "closed" }))
          yield* node.start(() => {
            if (active.has(id)) Effect.runFork(finish("ended"))
          })
          const voice: Voice = {
            id, bus: config.bus, awaitEnd: Deferred.await(done), stop: finish("stopped"),
            fade: (gain, ms) => Effect.sync(() => channel?.gain(number(gain, "gain"), number(ms, "duration"))),
            pan: pan => Effect.sync(() => channel?.pan(number(pan, "pan", -1, 1))),
            spatial: position => Effect.sync(() => channel?.spatial(point(position)))
          }
          return Object.freeze(voice)
        })
        return yield* start.pipe(Scope.provide(scope), Effect.onError(cause => {
          pending.delete(scope)
          return Scope.close(scope, Exit.failCause(cause))
        }))
      })
    }

    yield* Effect.addFinalizer(() => Effect.gen(function*() {
      closed = true
      for (const scope of pending) yield* Scope.close(scope, Exit.void)
      pending.clear()
      for (const item of active.values()) yield* item.finish("closed")
    }))

    const withDevice = <E, R>(action: Effect.Effect<void, E, R>) =>
      Effect.suspend<void, E | AudioError, R>(() => closed || driver.state() === "closed"
        ? Effect.fail(new AudioError({ reason: "closed" })) : action)

    const service: Service = {
      unlock: withDevice(driver.unlock), suspend: withDevice(driver.suspend),
      prepare: ref => withDevice(Effect.gen(function*() {
        const scope = Scope.forkUnsafe(yield* Effect.scope)
        yield* Effect.flatMap(Asset.acquire(ref), data => withDevice(driver.prepare(data))).pipe(
          Scope.provide(scope), Effect.onError(cause => Scope.close(scope, Exit.failCause(cause)))
        )
      })),
      play: (ref, options) => play(Asset.acquire(ref), options),
      stream: (url, options) => play(Effect.succeed({ kind: "stream", url }), options),
      listener: p => Effect.sync(() => { if (!closed) driver.listener(point(p)) }),
      fade: (name, gain, ms) => Effect.sync(() => {
        const item = bus(name)
        number(ms, "duration")
        item.gain = number(gain, "gain")
        apply(item, ms)
      }),
      mute: (name, muted) => Effect.sync(() => {
        const item = bus(name)
        item.muted = muted
        apply(item, 0)
      }),
      duck: (name, factor, ms) => Effect.asVoid(Effect.acquireRelease(
        Effect.sync(() => {
          number(ms, "duration")
          const item = bus(name)
          const token = { factor: number(factor, "duck", 0, 1) }
          item.ducks.add(token)
          apply(item, ms)
          return { item, token }
        }),
        ({ item, token }) => Effect.sync(() => {
          item.ducks.delete(token)
          apply(item, ms)
        })
      )),
      lowpass: (name, frequency, ms) => Effect.sync(() => lowpass(bus(name), frequency, ms)),
      send: (name, to, gain, ms) => Effect.sync(() => send(bus(name), bus(to), gain, ms)),
      prepareBus: name => withDevice(Effect.suspend(() => {
        const { reverb } = bus(name)
        if (!reverb) return Effect.void
        // The device keeps what it decoded, so the lease ends with the load.
        return Effect.scoped(
          Effect.flatMap(Asset.acquire(reverb.impulse), data => withDevice(driver.impulse(name, data)))
        )
      })),
      stats: Effect.sync(() => {
        const counts = new Map<string, number>()
        for (const { options } of active.values()) counts.set(options.bus, (counts.get(options.bus) ?? 0) + 1)
        return {
          state: closed ? "closed" : driver.state(), pending: pending.size, voices: active.size,
          buses: Object.fromEntries(Array.from(buses, ([name, b]) => [
            name, { voices: counts.get(name) ?? 0, gain: effective(b), muted: b.muted }
          ]))
        }
      })
    }
    return service
  })
}
