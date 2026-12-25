import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Scope from "effect/Scope"
import { Asset } from "../assets/index.js"
import {
  AudioError, type Channel, type Compressor, type Driver, type Effects, type End, type Media, type Options, type Part,
  type Playback, type Position, type ResolvedEffects, type Service, type Settings, type Voice, type Voices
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

/** The largest 32-bit float. A device keeps its values as such and refuses larger ones. */
const largest = 2 ** 128 - 2 ** 104

function number(value: number, name: string, min = 0, max = largest) {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(`Invalid audio ${name}`)
  return value
}

const speed = (value: number) => number(value, "rate", 1e-6)
const cutoff = (value: number) => number(value, "frequency", 10)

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
      cutoff(frequency)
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

    /** The voices that make room for all of these, or nothing when one of these would find no room. */
    function victims(group: readonly Playback[]) {
      const playing = new Set(Array.from(active.values(), voice => voice.options))
      const stolen: Active[] = []
      for (const options of group) {
        const voices = Array.from(playing)
        const same = voices.filter(v => v.bus === options.bus)
        const candidates = same.length >= bus(options.bus).limit ? same : voices.length >= capacity ? voices : []
        if (candidates.length) {
          let first: Playback | undefined
          for (const v of candidates) {
            // The group itself takes up room, but is not active yet and never makes room.
            if (active.has(v.id) && (!first || v.priority < first.priority)) first = v
          }
          if (!first || first.priority > options.priority) return undefined
          stolen.push(active.get(first.id)!)
          playing.delete(first)
        }
        playing.add(options)
      }
      return stolen
    }

    function configure(options: Options): Playback {
      return Object.freeze({
        id: ++nextId, bus: bus(options.bus ?? "effects").name, loop: options.loop ?? false,
        priority: number(options.priority ?? 0, "priority", -Infinity),
        gain: number(options.gain ?? 1, "gain"), pan: number(options.pan ?? 0, "pan", -1, 1),
        rate: speed(options.rate ?? 1),
        ...(options.lowpass !== undefined && { lowpass: cutoff(options.lowpass) }),
        ...(options.position && { position: point(options.position) })
      })
    }

    /** One voice in a scope of its own: `open` loads the sound and allocates its nodes, `start` lets it sound. */
    function allocate<E, R>(load: Effect.Effect<Media, E, R>, config: Playback, scope: Scope.Closeable) {
      const { id } = config
      const done = Deferred.makeUnsafe<End>()
      let reason: End = "released"
      let channel: Channel | undefined
      const unavailable = () => closed || scope.state._tag === "Closed"
      const finish = (end: End) => Effect.uninterruptible(Effect.suspend(() => {
        if (!active.delete(id)) return Effect.void
        reason = end
        return Scope.close(scope, Exit.void)
      }))
      const open = Effect.gen(function*() {
        if (unavailable()) return yield* Effect.fail(new AudioError({ reason: "closed" }))
        // Register completion first so awaitEnd observes the released lease and disconnected nodes.
        yield* Effect.addFinalizer(() => Effect.sync(() => {
          active.delete(id)
          channel = undefined
          Deferred.doneUnsafe(done, Effect.succeed(reason))
        }))
        const media = yield* load
        if (unavailable()) return yield* Effect.fail(new AudioError({ reason: "closed" }))
        channel = yield* driver.channel(media, config)
      }).pipe(Scope.provide(scope))
      const start = (at?: number) => Effect.gen(function*() {
        if (!channel) return yield* Effect.fail(new AudioError({ reason: "closed" }))
        yield* channel.start(() => {
          if (active.has(id)) Effect.runFork(finish("ended"))
        }, at)
        const voice: Voice = {
          id, bus: config.bus, awaitEnd: Deferred.await(done), stop: finish("stopped"),
          fade: (gain, ms) => Effect.sync(() => channel?.gain(number(gain, "gain"), number(ms, "duration"))),
          rate: (rate, ms) => Effect.sync(() => channel?.rate(speed(rate), number(ms, "duration"))),
          lowpass: (hertz, ms) => Effect.sync(() => channel?.lowpass(cutoff(hertz), number(ms, "duration"))),
          pan: pan => Effect.sync(() => channel?.pan(number(pan, "pan", -1, 1))),
          spatial: position => Effect.sync(() => channel?.spatial(point(position)))
        }
        return Object.freeze(voice)
      }).pipe(Scope.provide(scope))
      return { config, scope, unavailable, finish, open, start }
    }

    /** All of these sounds or none of them. */
    function play<E, R>(
      sounds: readonly { readonly load: Effect.Effect<Media, E, R>; readonly options?: Options | undefined }[]
    ): Effect.Effect<readonly Voice[], E | AudioError, R | Scope.Scope> {
      return Effect.gen(function*() {
        if (closed || driver.state() === "closed") return yield* Effect.fail(new AudioError({ reason: "closed" }))
        if (driver.state() !== "running") return yield* Effect.fail(new AudioError({ reason: "suspended" }))
        if (pending.size + sounds.length > maxPending) return yield* Effect.fail(new AudioError({ reason: "limit" }))
        const configs = sounds.map(({ options = {} }) => configure(options))
        const owner = yield* Effect.scope
        const voices = sounds.map(({ load }, i) => allocate(load, configs[i]!, Scope.forkUnsafe(owner)))

        const start = Effect.gen(function*() {
          for (const { scope } of voices) pending.add(scope)
          yield* Effect.forEach(voices, voice => voice.open, { concurrency: voices.length, discard: true })
          for (const { scope } of voices) pending.delete(scope)
          if (voices.some(voice => voice.unavailable())) return yield* Effect.fail(new AudioError({ reason: "closed" }))
          if (driver.state() !== "running") return yield* Effect.fail(new AudioError({ reason: "suspended" }))

          // Decode first, then reserve the slots before any asynchronous device work.
          const stolen = victims(configs)
          if (!stolen) return yield* Effect.fail(new AudioError({ reason: "limit" }))
          for (const { config, finish } of voices) active.set(config.id, { options: config, finish })
          for (const prior of stolen) yield* prior.finish("stolen")
          if (!configs.every(({ id }) => active.has(id))) {
            return yield* Effect.fail(new AudioError({ reason: "closed" }))
          }
          // A sound on its own has no other to meet and need not wait.
          const at = voices.length > 1 ? driver.nextStart() : undefined
          return yield* Effect.forEach(voices, voice => voice.start(at))
        })
        return yield* start.pipe(Effect.onError(cause => Effect.forEach(voices, ({ scope }) => {
          pending.delete(scope)
          return Scope.close(scope, Exit.failCause(cause))
        }, { discard: true })))
      })
    }
    const playOne = <E, R>(load: Effect.Effect<Media, E, R>, options?: Options) =>
      Effect.map(play([{ load, options }]), voices => voices[0]!)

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
      play: (ref, options) => playOne(Asset.acquire(ref), options),
      playTogether: <const T extends readonly Part[]>(parts: T) => Effect.map(
        play(parts.map(({ clip, ...options }) => ({ load: Asset.acquire(clip), options }))),
        voices => voices as Voices<T>
      ),
      stream: (url, options) => playOne(Effect.succeed({ kind: "stream", url }), options),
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
