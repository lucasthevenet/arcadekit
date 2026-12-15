import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import type * as Fiber from "effect/Fiber"
import * as Latch from "effect/Latch"
import * as Layer from "effect/Layer"
import * as Pipeable from "effect/Pipeable"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import type { Subscription } from "./Subscription.js"

type Mode = "latest" | "serial" | "dropWhileBusy" | "parallel"
interface Schedule {
  readonly key: string
  readonly mode: Mode
  readonly limit: number
}

export class Request<A, E = never, R = never> extends Pipeable.Class {
  constructor(
    readonly name: string, readonly effect: Effect.Effect<A, E, R>,
    readonly schedule: Schedule, readonly args: unknown
  ) { super() }
}
export function make<A, E, R>(name: string, effect: Effect.Effect<A, E, R>) {
  if (!name.trim()) throw new TypeError("Empty command name")
  return new Request(name, effect, { key: name, mode: "parallel", limit: Infinity }, undefined)
}

/** Declare a request contract. Handlers run inside a fresh request scope. */
export function Service<Self>() {
  return <const K extends string, const F extends Schema.Struct.Fields, A extends Schema.Constraint,
    E extends Schema.Constraint = Schema.Never>(key: K, spec: {
      readonly args: F; readonly success: A; readonly error?: E
    }) => {
    if (!key.trim()) throw new TypeError("Empty command key")
    const args = Schema.Struct(spec.args)
    type Input = typeof args.Type
    type Handler = (input: Input) => Effect.Effect<A["Type"], E["Type"], Scope.Scope>
    const service = Context.Service<Self, Handler>()(key)
    return Object.assign(service, {
      args, success: spec.success, error: spec.error ?? Schema.Never,
      make(input: Input): Request<A["Type"], E["Type"], Self | Scope.Scope> {
        Schema.asserts(args, input)
        const data = Object.freeze({ ...input }) as Input
        const effect = service.use(handle => handle(data)).pipe(
          Effect.tap(value => Effect.sync(() => { Schema.asserts(spec.success, value) })),
          Effect.tapError(error => Effect.sync(() => { Schema.asserts(spec.error ?? Schema.Never, error) })))
        return new Request(key, effect, { key, mode: "parallel", limit: Infinity }, data)
      },
      toLayer<LE = never, LR = never>(handler: Handler | Effect.Effect<Handler, LE, LR>) {
        return Effect.isEffect(handler) ? Layer.effect(service, handler) : Layer.succeed(service, handler)
      }
    })
  }
}

function policy(mode: Mode, key: string, limit: number) {
  if (!key.trim() || !Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid command schedule")
  return <A, E, R>(request: Request<A, E, R>) =>
    new Request(request.name, request.effect, { key, mode, limit }, request.args)
}
export const latest = (key: string) => policy("latest", key, 1)
export const serial = (key: string) => policy("serial", key, 1)
export const dropWhileBusy = (key: string) => policy("dropWhileBusy", key, 1)
export const parallel = (key: string, options: { readonly limit: number }) => policy("parallel", key, options.limit)
export const match = <A, E, M, N>(handlers: { readonly onSuccess: (value: A) => M; readonly onFailure: (error: E) => N }) =>
  <R>(request: Request<A, E, R>) =>
    new Request(request.name, Effect.match(request.effect, handlers), request.schedule, request.args)
export const map = <A, B>(f: (value: A) => B) => <E, R>(request: Request<A, E, R>) =>
  new Request(request.name, Effect.map(request.effect, f), request.schedule, request.args)

export class Closed extends Data.TaggedError("CommandsClosed") {}
export class Full extends Data.TaggedError("CommandsFull")<{ readonly capacity: number }> {}
export interface Options {
  readonly capacity?: number
  readonly onDefect?: (error: unknown) => void
}
interface Token {
  live: boolean
  fiber?: Fiber.Fiber<void>
}
interface Job extends Token {
  readonly start: Latch.Latch
  running: boolean
}
interface Lane extends Schedule {
  readonly jobs: Set<Job>
  active: number
}
export interface Owner<M> {
  readonly run: <R>(request: Request<M, never, R>) => Effect.Effect<"accepted" | "dropped", Closed | Full, Exclude<R, Scope.Scope>>
  readonly subscriptions: <R = never>(feeds: readonly Subscription<M, R>[]) => Effect.Effect<void, Closed, Exclude<R, Scope.Scope>>
  readonly cancel: (key: string) => Effect.Effect<void>
  readonly pending: Effect.Effect<number>
  readonly stop: Effect.Effect<void>
}

function owner<M>(scope: Scope.Closeable, receive: (message: M) => void, options: Options): Owner<M> {
  const capacity = options.capacity ?? 256
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError("Invalid command capacity")
  const lanes = new Map<string, Lane>(), feeds = new Map<string, Token>()
  let closed = false, pending = 0
  const deliver = (token: Token, message: M) => Effect.sync(() => {
    if (!closed && token.live) receive(message)
  })
  const report = (exit: Exit.Exit<void>) => {
    if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
      const error = Cause.squash(exit.cause)
      if (options.onDefect) options.onDefect(error)
      else console.error(error)
    }
  }
  function retire(token: Token) {
    token.live = false
    token.fiber?.interruptUnsafe()
  }
  function cancel(key: string) {
    const lane = lanes.get(key)
    if (!lane) return
    lanes.delete(key)
    pending -= lane.jobs.size
    for (const job of lane.jobs) retire(job)
  }
  function launch(lane: Lane) {
    for (const job of lane.jobs) {
      if (lane.active >= lane.limit || closed) break
      if (job.running || !job.live) continue
      job.running = true
      lane.active++
      job.start.openUnsafe()
    }
  }
  function run<R>(request: Request<M, never, R>) {
    return Effect.uninterruptible(Effect.gen(function*() {
      if (closed) return yield* Effect.fail(new Closed())
      const { key, mode, limit } = request.schedule
      const existing = lanes.get(key)
      if (existing && (mode !== existing.mode || limit !== existing.limit)) throw new TypeError("Conflicting schedules for " + key)
      if (existing && mode === "dropWhileBusy") return "dropped" as const
      if (mode === "latest") cancel(key)
      if (pending >= capacity) return yield* Effect.fail(new Full({ capacity }))
      const lane: Lane = lanes.get(key) ?? { key, mode, limit, active: 0, jobs: new Set() }
      lanes.set(key, lane)
      const job: Job = { live: true, running: false, start: Latch.makeUnsafe() }
      lane.jobs.add(job)
      pending++
      const work = Effect.andThen(job.start.await, Effect.flatMap(request.effect, result => deliver(job, result)))
      const fiber = yield* Effect.forkIn(Effect.interruptible(Effect.scoped(work)), scope, { startImmediately: true })
      job.fiber = fiber
      if (!job.live) fiber.interruptUnsafe()
      fiber.addObserver(exit => {
        if (lanes.get(key) === lane && lane.jobs.delete(job)) {
          pending--
          if (job.running) lane.active--
          if (lane.jobs.size === 0) lanes.delete(key)
          else launch(lane)
        }
        report(exit)
      })
      launch(lane)
      return "accepted" as const
    }))
  }
  function subscriptions<R>(desired: readonly Subscription<M, R>[]) {
    return Effect.uninterruptible(Effect.gen(function*() {
      if (closed) return yield* Effect.fail(new Closed())
      const keys = new Set(desired.map(f => f.key))
      if (keys.size !== desired.length) throw new TypeError("Duplicate subscription key")
      for (const [key, token] of feeds) {
        if (!keys.has(key)) { feeds.delete(key); retire(token) }
      }
      for (const feed of desired) {
        if (closed || feeds.has(feed.key)) continue
        const token: Token = { live: true }
        feeds.set(feed.key, token)
        const task = Stream.runForEach(feed.stream, message => deliver(token, message))
        token.fiber = yield* Effect.forkIn(Effect.interruptible(Effect.scoped(task)), scope)
        token.fiber.addObserver(report)
        if (!token.live) token.fiber.interruptUnsafe()
      }
    }))
  }
  const stop = Effect.suspend(() => {
    if (closed) return Effect.void
    closed = true
    for (const key of lanes.keys()) cancel(key)
    for (const token of feeds.values()) retire(token)
    feeds.clear()
    return Scope.close(scope, Exit.void)
  })
  return { run, subscriptions, cancel: key => Effect.sync(() => cancel(key)), pending: Effect.sync(() => pending), stop }
}

/** One owner per menu or scene instance. Only live generations can deliver messages. */
export function open<M>(receive: (message: M) => void, options: Options = {}) {
  return Effect.acquireRelease(Effect.map(Scope.make(), scope => owner(scope, receive, options)), runtime => runtime.stop)
}
