/**
 * Give a node modes, such as a guard that is calm, chases or is stunned, or a page that shows a title, a race or its
 * results. A node is in one of them at a time.
 *
 * A mode is written as a node is: it has state, children, timers and handlers of its own. All of that is there only while
 * the mode is on. So a handler does not ask first which mode the node is in, and leaving a mode needs no cleaning up.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Mode, Node } from "arcadekit"
 *
 * export const Senses = Input.actions("Senses", { Seen: Input.button(), Hit: Input.button() })
 *
 * class Siren extends Node.Service<Siren>()("Siren", { make: Effect.void }) {}
 *
 * export class Guard extends Node.Service<Guard>()("Guard", {
 *   make: Effect.gen(function*() {
 *     const distance = yield* Node.state(0)
 *     const mood = yield* Mode.make<{ Calm: void; Chase: { readonly speed: number }; Stunned: void }>()(
 *       "Mood", "Calm", mood => ({
 *         Calm: Node.connect(Input.pressed(Senses.Seen), () => mood.go("Chase", { speed: 180 })),
 *         Chase: Effect.fn(function*({ speed }) {
 *           yield* Siren.add("Siren")
 *           yield* Node.process(Effect.flatMap(Node.delta, dt => distance.update(n => n + speed * dt)))
 *           yield* Node.connect(Input.pressed(Senses.Hit), () => mood.go("Stunned"))
 *         }),
 *         Stunned: Node.after("1 second", mood.go("Calm"))
 *       })
 *     )
 *     return { mood: mood.now, distance: distance.get }
 *   })
 * }) {}
 * ```
 */
import * as Effect from "effect/Effect"
import type { Heard } from "./internal/node/cell.js"
import { type Body, type Change, hold } from "./internal/node/mode.js"
import { Making, pathOf, type Run, within } from "./internal/node/tree.js"
import type { Current, Deferred, Open, Wiring } from "./Node.js"

export type {
  /** The mode that a node left, and the one it went to. */
  Change
} from "./internal/node/mode.js"

type Name<M> = keyof M & string
/** What to pass along with a name: nothing, when nothing is declared for it. */
export type Given<D> = [D] extends [void] ? [] : [data: D]
/** The modes that need no data. A node can only start in one of those. */
type Plain<M> = { [K in Name<M>]: [M[K]] extends [void] ? K : never }[Name<M>]

/** The modes of a node. `M` has the name of each, with the data it is given or `void`. */
export interface Modes<in out M> {
  /** The name of the mode that is on. */
  readonly now: Effect.Effect<Name<M>>
  /**
   * End the mode that is on, with all it declared, and start this one. Going to the mode that is on starts it over. Call
   * it in a handler or in {@link enter}.
   */
  readonly go: <K extends Name<M>>(mode: K, ...data: Given<M[K]>) => Effect.Effect<void>
  /** The node went to another mode. It is told before the new one does its {@link enter}. */
  readonly changed: Heard<Change<Name<M>>>
}

/** How each mode is made: as the `make` of a node, with the data that `go` gave. */
export type Bodies<M> = {
  readonly [K in Name<M>]: Effect.Effect<unknown, never, any> | ((data: M[K]) => Effect.Effect<unknown, never, any>)
}
type Needs<B> = {
  readonly [K in keyof B]: B[K] extends Effect.Effect<any, any, infer R> ? R
    : B[K] extends (...args: any) => Effect.Effect<any, any, infer R> ? R : never
}[keyof B]

/**
 * Give this node modes. Name them with the data each needs, or `void`, then say which is on first and how each is made.
 *
 * What a mode declares is there until the node leaves the mode: its state, children, timers and handlers, what it
 * captures, and on a page what it draws, loads and forks. It starts fresh each time, so keep what has to last in the node.
 * A handler that leaves its mode and forks after that starts nothing. Fork in {@link enter} of the new mode instead.
 * `Node.self` and `Node.free` in a mode are about the whole node. The place of the node is its own, so a mode has none.
 *
 * A new mode processes from the next tick on, as a node that joins does. A mode inside a mode ends with it. When both
 * hear the same signal, the outer one hears it first.
 *
 * The body of a mode runs again after a rollback, when the node has moved on. So it declares and does not read what the
 * node remembers. Pass that as data to `go`, or read it in a handler or in {@link enter}.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const make = <M>() => <const B extends Bodies<M>>(
  name: string, initial: Plain<M>, bodies: (modes: Modes<M>) => B
): Effect.Effect<Modes<M>, never, Current | Making | Wiring | Open<never, Needs<B>>> =>
  hold("Mode", name, initial, ({ now, go, changed }) => {
    const offered = { now, go, changed } as unknown as Modes<M>
    return { modes: Object.entries(bodies(offered) as Readonly<Record<string, Body>>), offered }
  }) as never

/**
 * Do something once, when the node enters the mode that declares it. The mode that a node starts in is entered too, as
 * soon as the nodes around it are ready. Unlike the body of the mode this may read and change the game.
 *
 * A game that starts has no tick yet, so its first modes cannot announce anything there.
 *
 * @category Time
 * @since 1.0.0-alpha.3
 */
export const enter = <R>(effect: Effect.Effect<unknown, never, R>): Effect.Effect<void, never, Making | Deferred<R>> =>
  Effect.flatMap(Making, node => {
    if (!node.kind.mode) throw new TypeError(`${pathOf(node)} is not a mode, and Mode.enter is for the body of one`)
    return node.tree.restoring ? Effect.void : node.tree.later(() => Effect.asVoid(within(node, () => effect as Run<unknown>)))
  }) as never
