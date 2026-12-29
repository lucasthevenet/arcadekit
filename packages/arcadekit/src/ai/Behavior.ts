/**
 * Decide what a node does next. A behavior tree is made of tasks, and each task is an Effect of the node that has the
 * tree. So it moves its body, reads its state and asks for the nodes above, as any other handler does.
 *
 * All that a tree remembers is which task runs and when it began. How long that is ago says the clock of the node, as for
 * a timer. What the tasks work with is the state of the node.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node2D } from "arcadekit"
 * import { Behavior } from "arcadekit/ai"
 *
 * export class Guard extends Node.Service<Guard>()("Guard", {
 *   make: Effect.gen(function*() {
 *     const place = yield* Node2D.place({ x: 0, y: 0 })
 *     const alarmed = yield* Node.state(false)
 *     const walk = (to: number) => Effect.gen(function*() {
 *       const { x } = yield* place.get, left = to - x
 *       yield* place.update(at => ({ ...at, x: x + Math.sign(left) * Math.min(2, Math.abs(left)) }))
 *       return Math.abs(left) <= 2 ? "Success" : "Running"
 *     })
 *     const mind = yield* Behavior.make(Behavior.priority(
 *       Behavior.when(alarmed.get, Behavior.action("Hide", walk(-50))),
 *       Behavior.sequence(
 *         Behavior.action("Go", walk(100)),
 *         Behavior.wait("Look", "2 seconds"),
 *         Behavior.action("Return", walk(0))
 *       )
 *     ))
 *     return { doing: mind.active, alarm: alarmed.set(true) }
 *   })
 * }) {}
 * ```
 */
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { jsonOf } from "../internal/json.js"
import { cellOf } from "../internal/node/cell.js"
import { exact, inTime, paced, Ticks, ticksIn, timeIn } from "../internal/node/time.js"
import { type Beat, Making, within } from "../internal/node/tree.js"
import type { Deferred } from "../Node.js"

/** How a task stands after a tick. */
export type Status = "Running" | "Success" | "Failure"

type Run<R = any> = Effect.Effect<unknown, never, R>

/** One time that a node goes through its tree. */
interface Visit {
  readonly dt: number
  /** The task that was running after the last visit, and how many ticks of the node ago it began. */
  readonly from: string | null
  readonly elapsed: number
  /** The task that says it is still running. */
  active: string | null
  /** How many tasks have run in this tick. */
  ran: number
  /** Whether something asked for a new start in the meantime. */
  again: boolean
}

/**
 * A part of a behavior tree, or all of it. It holds nothing of the node that runs it, so several nodes may share one that
 * finds its node with `yield* Guard`.
 */
export interface Task<out Name extends string = string, out R = never> {
  readonly "~arcadekit/Behavior": {
    /** Each task that can stay running, with what has to run when it is interrupted. */
    readonly leaves: ReadonlyMap<Name, readonly Run<R>[]>
    readonly run: (visit: Visit) => Effect.Effect<Status, never, R>
  }
}
type Any = Task<string, any>
type NameOf<T> = T extends Task<infer Name, any> ? Name : never
type NeedsOf<T> = T extends Task<any, infer R> ? R : never

const task = <Name extends string, R>(plan: Task<Name, R>["~arcadekit/Behavior"]): Task<Name, R> =>
  Object.freeze({ "~arcadekit/Behavior": plan })
const planOf = <Name extends string, R>(it: Task<Name, R>) => it["~arcadekit/Behavior"]

function leaf<const Name extends string, R>(
  name: Name, run: (visit: Visit, elapsed: number) => Effect.Effect<Status, never, R>
): Task<Name, R> {
  if (!name.trim()) throw new TypeError("A task needs a name")
  return task({
    leaves: new Map([[name, []]]),
    run: visit => Effect.suspend(() => {
      visit.ran++
      return Effect.map(run(visit, visit.from === name ? visit.elapsed : 0), status => {
        if (status === "Running") visit.active = name
        return status
      })
    })
  })
}

/** What has to run because the task that was running is interrupted. */
const interrupt = <R>(
  { leaves }: { readonly leaves: ReadonlyMap<string, readonly Run<R>[]> }, name: string | null
): Effect.Effect<void, never, R> =>
  Effect.forEach(name === null ? [] : leaves.get(name) ?? [], effect => effect, { discard: true })

const known: ReadonlySet<unknown> = new Set<Status>(["Running", "Success", "Failure"])

/**
 * Do something. The Effect says how it went. One that gives `"Running"` runs again on the next tick, and one that gives
 * nothing has succeeded. A function is given the seconds since the task began, which is zero at first. That is time of the
 * node, so it does not depend on how often the tree is gone through.
 *
 * @category Tasks
 * @since 1.0.0-alpha.3
 */
export const action = <const Name extends string, R>(
  name: Name, run: Effect.Effect<Status | void, never, R> | ((elapsed: number) => Effect.Effect<Status | void, never, R>)
): Task<Name, R> => leaf(name, ({ dt }, elapsed) =>
  Effect.map(Effect.isEffect(run) ? run : run(elapsed * dt), (status = "Success") => {
    if (!known.has(status)) throw new TypeError(`${name} gave ${String(status)}, which is not a status`)
    return status as Status
  }))

/**
 * Stay running for this long, then succeed. It takes this long in the time of the node, as a `Node.timer` does, however
 * often the tree is gone through. A tree that thinks less often learns that the time is over when it thinks next.
 *
 * @category Tasks
 * @since 1.0.0-alpha.3
 */
export const wait = <const Name extends string>(name: Name, duration: Duration.Input): Task<Name> => {
  const time = Duration.fromInputUnsafe(duration)
  return leaf(name, (visit, elapsed) => Effect.sync(() => elapsed < ticksIn(visit, time) ? "Running" : "Success"))
}

/**
 * Succeed or fail at once. In a {@link sequence} it is asked when its turn comes, and not again while a later task runs.
 * Use {@link when} for what has to stay true.
 *
 * @category Tasks
 * @since 1.0.0-alpha.3
 */
export const condition = <R>(test: Effect.Effect<boolean, never, R>): Task<never, R> =>
  task<never, R>({ leaves: new Map<never, []>(), run: () => Effect.map(test, yes => yes ? "Success" : "Failure") })

function composite(past: "Success" | "Failure", resumes: boolean) {
  return <const T extends readonly [Any, ...Any[]]>(...children: T): Task<NameOf<T[number]>, NeedsOf<T[number]>> => {
    if (children.length === 0) throw new TypeError("Expected at least one task")
    const plans = children.map(planOf), leaves = new Map<any, readonly Run[]>(), places = new Map<string, number>()
    for (const [at, plan] of plans.entries()) for (const [name, interrupted] of plan.leaves) {
      if (leaves.has(name)) throw new TypeError(`Two tasks of a tree are named ${name}`)
      leaves.set(name, interrupted)
      places.set(name, at)
    }
    return task({
      leaves,
      run: visit => Effect.suspend(() => {
        const { from } = visit, before = from === null ? undefined : places.get(from)
        let at = resumes ? before ?? 0 : 0, status: Status = past
        return Effect.flatMap(Effect.whileLoop({
          while: () => at < plans.length && status === past,
          body: () => plans[at++]!.run(visit),
          step: next => { status = next }
        }), () => before !== undefined && before >= at
          ? Effect.as(interrupt(plans[before]!, from), status) : Effect.succeed(status))
      })
    })
  }
}

/**
 * Run tasks in order until one fails. On the next tick it goes on with the task that is still running.
 *
 * @category Composites
 * @since 1.0.0-alpha.3
 */
export const sequence = composite("Success", true)

/**
 * Try tasks in order until one does not fail. On the next tick it goes on with the task that is still running.
 *
 * @category Composites
 * @since 1.0.0-alpha.3
 */
export const selector = composite("Failure", true)

/**
 * Try tasks in order until one does not fail, from the first one on every tick. So a task interrupts those after it. What
 * an interrupted one has in {@link ensuring} runs after the first tick of the task that took over.
 *
 * @category Composites
 * @since 1.0.0-alpha.3
 */
export const priority = composite("Failure", false)

/**
 * Run a task only while this is so. It is asked on every tick, also while the task runs, which is interrupted when it no
 * longer is. The whole then fails.
 *
 * @category Decorators
 * @since 1.0.0-alpha.3
 */
export const when = <const Name extends string, R, R2>(
  test: Effect.Effect<boolean, never, R>, child: Task<Name, R2>
): Task<Name, R | R2> => {
  const plan = planOf(child)
  return task<Name, R | R2>({
    leaves: plan.leaves,
    run: visit => Effect.flatMap(test, (yes): Effect.Effect<Status, never, R2> =>
      yes ? plan.run(visit) : Effect.as(interrupt(plan, visit.from), "Failure"))
  })
}

/**
 * Do something when a task that has begun is over: when it succeeds, when it fails and when it is interrupted. This is
 * where a guard lowers its shield. It does not run when the node itself ends.
 *
 * @category Decorators
 * @since 1.0.0-alpha.3
 */
export const ensuring = <const Name extends string, R, R2>(
  child: Task<Name, R>, effect: Effect.Effect<unknown, never, R2>
): Task<Name, R | R2> => {
  const { leaves, run } = planOf(child)
  return task<Name, R | R2>({
    leaves: new Map([...leaves].map(([name, interrupted]) => [name, [...interrupted, effect]])),
    run: visit => Effect.suspend(() => {
      const before = visit.ran
      return Effect.flatMap(run(visit), (status): Effect.Effect<Status, never, R2> => {
        const begun = visit.ran > before || leaves.has(visit.from as Name)
        return begun && status !== "Running" ? Effect.as(effect, status) : Effect.succeed(status)
      })
    })
  })
}

/** The behavior tree of a node. */
export interface Mind<out Name extends string = string> {
  /** The task that is running. It is null before the first tick, and after one in which the tree came to its end. */
  readonly active: Effect.Effect<Name | null>
  /** Seconds since the running task began, in the time of the node. Zero when no task runs. */
  readonly elapsed: Effect.Effect<number>
  /** Interrupt what is running, and begin at the root on the next tick. A task that asks for it ends its tick first. */
  readonly restart: Effect.Effect<void>
}

export interface Options<R = never> {
  /**
   * Whether the tree has a turn in this tick. Without this it has one on every tick. In the others no task runs, and the
   * same task goes on after that. This lets a crowd think less often, and is no pause: time goes on in between, so a wait
   * still takes as long as it says. To make a tree stand still with its time, stop the time of its node with
   * `Node.timeScale`.
   */
  readonly turn?: Effect.Effect<boolean, never, R>
}

/**
 * Where a tree stands: the task that runs, and where the clock of its node stood when that began. Nothing, at the root. So
 * it is written when another task takes over, and not while time passes.
 */
type Cursor = typeof Cursor.Type
const Cursor = Schema.NullOr(Schema.Struct({ active: Schema.String, since: Ticks }))
const json = jsonOf(Cursor)

/**
 * Give the node that is being made a behavior tree. The node goes through it once per tick, in its turn among what the
 * node does with `Node.process`. Its tasks run as this node, whoever calls `restart`.
 *
 * The tree has the time of its node. It stands still while a `Node.timeScale` stops the node, and its waits take longer
 * in slow motion. Declare it in `Node.unscaled` to let it go with the time around the node.
 *
 * Which task runs and when it began is part of every checkpoint. A save that names a task the tree does not have is
 * refused.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const make = <Name extends string, R, R2 = never>(
  tree: Task<Name, R>, options: Options<R2> = {}
): Effect.Effect<Mind<Name>, never, Making | Deferred<R | R2>> =>
  Effect.map(Making, (node): Mind<Name> => {
    const plan = planOf(tree), leaves: ReadonlyMap<string, unknown> = plan.leaves
    const cursor = cellOf<Cursor>(node, null, {
      encode: json.encode,
      decode(saved) {
        const found = json.decode(saved) as Cursor
        if (found === null || leaves.has(found.active)) return found
        throw new TypeError(`No task of this behavior tree is named ${found.active}`)
      }
    })
    const active = Effect.map(cursor.get, now => (now?.active ?? null) as Name | null), time = timeIn(node)
    // A tool names a cell by what the node offers of it.
    node.reads[cursor.at] = active
    // Nothing outlives a tick in here, so there is nothing for a rollback to put back.
    let visit: Visit | undefined
    /** The last tick that the tree is done with, whether it had a turn in it or not. Before that, a tick does not count yet. */
    let done: Beat | undefined
    /** How far the clock of the node is, for this tree. */
    const reached = () => exact(time.now - (node.tree.beat && done !== node.tree.beat ? time.pace : 0))
    /** How many ticks of the node ago the running task began. */
    const age = (now: Cursor) => now ? exact(reached() - now.since) : 0
    node.shows[cursor.at] = (now: Cursor) => ({ active: now?.active ?? null, elapsed: age(now) })
    const tick = Effect.flatMap(cursor.get, now => {
      const began = reached()
      const own: Visit = visit = {
        dt: node.tree.dt, from: now?.active ?? null, elapsed: age(now), active: null, ran: 0, again: false
      }
      return plan.run(own).pipe(
        Effect.flatMap(status => {
          const name = status === "Running" ? own.active : null
          if (own.again) return Effect.andThen(interrupt(plan, name), cursor.set(null))
          return cursor.set(name === null ? null : name === now?.active ? now : { active: name, since: began })
        }),
        Effect.ensuring(Effect.sync(() => { visit = undefined }))
      )
    })
    // `make` asks for what the tasks need, and the node has all of it by the time that one runs.
    node.processes.push(paced(node, Effect.andThen(
      options.turn ? Effect.when(tick, options.turn) : tick, Effect.sync(() => { done = node.tree.beat })
    ) as Effect.Effect<void>))
    // Whoever asks for a new start is not in the time of the tree, and what has to run then is.
    const restart = inTime(node, node.apart, Effect.flatMap(cursor.get, now =>
      Effect.andThen(cursor.set(null), interrupt(plan, now?.active ?? null))))
    return {
      active,
      elapsed: Effect.map(cursor.get, now => age(now) * node.tree.dt),
      restart: within(node, () => {
        if (visit) {
          visit.again = true
          return Effect.void
        }
        return restart as Effect.Effect<void>
      }) as Effect.Effect<void>
    }
  }) as never
