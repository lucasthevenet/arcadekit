import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import type * as Exit from "effect/Exit"
import type * as Fiber from "effect/Fiber"
import type * as Scope from "effect/Scope"

export interface Resource {
  readonly id: number
  readonly label: string
}

export interface Growth {
  readonly label: string
  readonly before: number
  readonly after: number
}

export class Failure extends Data.TaggedError("ResourceLeak")<{
  readonly open: readonly Resource[]
  readonly growth: readonly Growth[]
}> {
  override get message() {
    return "Resources still live after scope exit — " + [
      ...this.open.map(r => `${r.label} #${r.id}`),
      ...this.growth.map(r => `${r.label} grew from ${r.before} to ${r.after}`)
    ].join(", ")
  }
}

export interface Tracker {
  readonly live: readonly Resource[]
  /** Return an idempotent callback to call on actual disposal. Optional probes observe foreign handles. */
  readonly track: (label: string, isLive?: () => boolean) => () => void
  /** Observe termination without attaching a finalizer that could mask an unscoped fiber. */
  readonly fiber: <A, E>(label: string, fiber: Fiber.Fiber<A, E>) => Fiber.Fiber<A, E>
  /** Only mark a resource released after its finalizer succeeds. */
  readonly acquireRelease: <A, E, R, R2>(
    label: string, acquire: Effect.Effect<A, E, R>,
    release: (value: A, exit: Exit.Exit<unknown, unknown>) => Effect.Effect<unknown, never, R2>
  ) => Effect.Effect<A, E, R | R2 | Scope.Scope>
}

export type Probes<R = never> = Readonly<Record<string, Effect.Effect<number, never, R>>>

function tracker(): Tracker {
  let next = 0
  const handles = new Map<number, { label: string; isLive: () => boolean }>()
  function track(label: string, isLive = () => true) {
    const id = ++next
    handles.set(id, { label, isLive })
    return () => { handles.delete(id) }
  }
  return {
    track,
    get live() {
      return Array.from(handles).flatMap(([id, { label, isLive }]) => isLive() ? [{ id, label }] : [])
    },
    fiber(label, fiber) {
      track(label, () => fiber.pollUnsafe() === undefined)
      return fiber
    },
    acquireRelease(label, acquire, release) {
      const managed = Effect.acquireRelease(
        Effect.map(acquire, value => ({ value, done: track(label) })),
        ({ value, done }, exit) => Effect.andThen(release(value, exit), Effect.sync(done))
      )
      return Effect.map(managed, handle => handle.value)
    }
  }
}

/** Close a fresh child scope before checking tracked handles and growth relative to baseline counters. */
export function check<A, E, R, P = never>(
  test: (resources: Tracker) => Effect.Effect<A, E, R>,
  probes: Probes<P> = {}
): Effect.Effect<A, E | Failure, Exclude<R, Scope.Scope> | P> {
  return Effect.gen(function*() {
    const resources = tracker()
    const read = Effect.forEach(Object.entries(probes), ([label, probe]) => Effect.map(probe, count => {
      if (!Number.isSafeInteger(count) || count < 0) throw new RangeError(`Invalid resource count for ${label}`)
      return { label, count }
    }))
    const start = yield* read
    return yield* Effect.scoped(Effect.suspend(() => test(resources))).pipe(
      Effect.onExit(() => Effect.gen(function*() {
        const end = yield* read
        const growth = end.flatMap(({ label, count: after }, i) => {
          const before = start[i]!.count
          return after > before ? [{ label, before, after }] : []
        })
        const open = resources.live
        if (open.length || growth.length) return yield* Effect.fail(new Failure({ open, growth }))
      }))
    )
  })
}
