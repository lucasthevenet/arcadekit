import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as Option from "effect/Option"
import * as PubSub from "effect/PubSub"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import { LoadError, type Any, type Loaded, type Ref, type Size } from "../reference.js"
import { download, type Progress, type Transport } from "./download.js"
import { queue } from "./queue.js"

export interface Settings extends Transport {
  readonly concurrency?: number
  readonly maxEntries?: number
  readonly cpuBytes?: number
  readonly gpuBytes?: number
}

export interface Request {
  readonly priority?: number
}

export interface Stats extends Size {
  readonly loading: number
  readonly idle: number
  readonly resident: number
  readonly leases: number
}

export interface Service {
  readonly acquire: <A>(ref: Ref<A>, options?: Request) => Effect.Effect<A, LoadError, Scope.Scope>
  readonly peek: <A>(ref: Ref<A>) => Option.Option<A>
  readonly invalidate: (ref: Any) => Effect.Effect<void>
  readonly clear: Effect.Effect<void>
  readonly stats: Effect.Effect<Stats>
  readonly progress: Stream.Stream<Progress>
}

interface Entry {
  readonly ref: Any
  readonly scope: Scope.Closeable
  users: number
  priority: number
  fiber?: Fiber.Fiber<Loaded<unknown>, LoadError>
  loaded?: Loaded<unknown>
}

function integer(value: number, min: number, name: string) {
  if (!Number.isSafeInteger(value) || value < min) throw new RangeError(`Invalid asset ${name}`)
  return value
}

/** Independent cache per application scope. All bookkeeping runs synchronously between Effect yields. */
export function make(settings: Settings = {}): Effect.Effect<Service, never, Scope.Scope> {
  const options = { ...settings, variants: [...settings.variants ?? []] }
  const limit = integer(options.concurrency ?? 6, 1, "concurrency")
  const maxEntries = integer(options.maxEntries ?? 256, 0, "entry limit")
  const maxCpu = integer(options.cpuBytes ?? 64 * 1024 * 1024, 0, "CPU budget")
  const maxGpu = integer(options.gpuBytes ?? 128 * 1024 * 1024, 0, "GPU budget")
  integer(options.retries ?? 0, 0, "retry count")
  integer(options.retryDelayMs ?? 100, 0, "retry delay")

  return Effect.gen(function*() {
    const owner = yield* Effect.scope
    const events = yield* PubSub.sliding<Progress>(256)
    const notify = (event: Progress) => { PubSub.publishUnsafe(events, Object.freeze(event)) }
    const schedule = queue(limit)
    const lookup = new Map<Any, Entry>()
    const residents = new Set<Entry>()
    const idle = new Set<Entry>()
    const pending = new Set<Entry>()
    let cpuBytes = 0
    let gpuBytes = 0
    let closed = false

    function forget(entry: Entry) {
      // A newer acquisition may have replaced an invalidated or cancelled load.
      if (lookup.get(entry.ref) === entry) lookup.delete(entry.ref)
    }

    function evict(entry: Entry) {
      return Effect.suspend(() => {
        if (!closed && entry.users > 0) return Effect.void
        if (!residents.delete(entry)) return Effect.void
        forget(entry)
        idle.delete(entry)
        cpuBytes -= entry.loaded!.cpuBytes
        gpuBytes -= entry.loaded!.gpuBytes
        notify({ _tag: "Evicted", ref: entry.ref })
        return Scope.close(entry.scope, Exit.void)
      })
    }

    function trim(all: boolean) {
      return Effect.gen(function*() {
        while (idle.size && (all || residents.size > maxEntries || cpuBytes > maxCpu || gpuBytes > maxGpu)) {
          yield* evict(idle.values().next().value!)
        }
      })
    }

    function drop(entry: Entry) {
      return Effect.suspend(() => {
        if (--entry.users > 0) return Effect.void
        if (pending.has(entry)) {
          forget(entry)
          return Fiber.interrupt(entry.fiber!)
        }
        if (!residents.has(entry)) return Effect.void
        if (closed || lookup.get(entry.ref) !== entry) return evict(entry)
        idle.add(entry)
        return trim(false)
      })
    }

    function start(entry: Entry) {
      const { ref, scope } = entry
      const work = Effect.gen(function*() {
        for (const dependency of ref.dependencies) yield* acquire(dependency, { priority: entry.priority })
        return yield* schedule(() => entry.priority, download(ref, options, notify))
      }).pipe(Scope.provide(scope), Effect.onExit(exit => {
        pending.delete(entry)
        delete entry.fiber
        if (Exit.isFailure(exit)) {
          forget(entry)
          const error = Cause.findErrorOption(exit.cause)
          if (Option.isSome(error)) notify({ _tag: "Failed", ref, error: error.value })
          else if (Cause.hasInterruptsOnly(exit.cause)) notify({ _tag: "Cancelled", ref })
          return Scope.close(scope, exit)
        }
        entry.loaded = exit.value
        residents.add(entry)
        cpuBytes += exit.value.cpuBytes
        gpuBytes += exit.value.gpuBytes
        notify({ _tag: "Ready", ref, url: exit.value.url })
        return entry.users === 0 || closed ? evict(entry) : trim(false)
      }))
      // Install onExit before a waiter can interrupt this fiber in the same turn.
      return Effect.forkIn(work, owner, { startImmediately: true })
    }

    function acquire<A>(ref: Ref<A>, request: Request = {}): Effect.Effect<A, LoadError, Scope.Scope> {
      return Effect.uninterruptibleMask(restore => Effect.gen(function*() {
        const consumer = yield* Effect.scope
        if (closed || owner.state._tag === "Closed" || consumer.state._tag === "Closed") {
          return yield* Effect.fail(new LoadError({ stage: "closed", url: ref.source.url, cause: "Scope closed" }))
        }
        const priority = request.priority ?? ref.priority
        if (!Number.isFinite(priority)) throw new RangeError("Invalid asset priority")
        let entry = lookup.get(ref)
        if (!entry) {
          entry = { ref, scope: Scope.makeUnsafe(), priority, users: 1 }
          pending.add(entry)
          lookup.set(ref, entry)
          notify({ _tag: "Queued", ref })
          entry.fiber = yield* start(entry)
        } else {
          entry.priority = Math.max(entry.priority, priority)
          entry.users++
          idle.delete(entry)
        }
        const fiber = entry.fiber
        const lease = Scope.forkUnsafe(consumer)
        const leaseClosed = () => Effect.fail(new LoadError({ stage: "closed", url: ref.source.url, cause: "Lease closed" }))
        yield* Scope.addFinalizer(lease, drop(entry))
        if (fiber) {
          // Closing a consumer scope must also wake its waiter when other users keep the worker alive.
          let cancel: (() => void) | undefined
          yield* Scope.addFinalizer(lease, Effect.sync(() => cancel?.()))
          const wait = Effect.callback<Loaded<unknown>, LoadError>(resume => {
            if (lease.state._tag === "Closed") return resume(leaseClosed())
            const detach = fiber.addObserver(resume)
            cancel = () => { detach(); resume(leaseClosed()) }
            return Effect.sync(detach)
          })
          yield* restore(wait).pipe(Effect.onExit(exit => {
            cancel = undefined
            return Exit.isFailure(exit) ? Scope.close(lease, exit) : Effect.void
          }))
        }
        if (closed || !entry.loaded || lease.state._tag === "Closed") return yield* leaseClosed()
        return entry.loaded.value as A
      }))
    }

    yield* Effect.addFinalizer(() => Effect.gen(function*() {
      closed = true
      lookup.clear()
      // Dependencies finish loading before their dependents. Release in reverse order.
      for (const entry of Array.from(residents).reverse()) yield* evict(entry)
      yield* PubSub.shutdown(events)
    }))

    return {
      acquire,
      progress: Stream.fromPubSub(events),
      peek<A>(ref: Ref<A>) {
        const result = lookup.get(ref)?.loaded
        return result ? Option.some(result.value as A) : Option.none()
      },
      invalidate: (ref: Any) => Effect.uninterruptible(Effect.suspend(() => {
        const entry = lookup.get(ref)
        if (!entry) return Effect.void
        forget(entry)
        return entry.users === 0 ? evict(entry) : Effect.void
      })),
      clear: Effect.uninterruptible(trim(true)),
      stats: Effect.sync(() => {
        let leases = 0
        for (const item of residents) leases += item.users
        for (const item of pending) leases += item.users
        return { loading: pending.size, resident: residents.size, idle: idle.size, leases, cpuBytes, gpuBytes }
      })
    }
  })
}
