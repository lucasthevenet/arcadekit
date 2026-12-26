import type * as Effect from "effect/Effect"
import { captured, own, ownPress, valuesOf } from "../internal/node/controls.js"
import type { Heard } from "../internal/node/cell.js"
import type { Current, InMatch, InTick, Later, Listens, Making, Owned } from "../Node.js"
import type { Action, Axis, Button, Choice, DataOf, Group, Value, Values } from "./actions.js"
import { type Frame, pressed as pressedIn, read as readOf } from "./frame.js"

/** Asks the game to list each action of a group in `input`. */
export type ListensTo<G> = { readonly [K in keyof G]: G[K] extends Action<infer Id> ? Listens<Id> : never }[keyof G]
/** A handler may choose between several actions, and then it asks for each one. */
export type EachListens<Id extends string> = Id extends string ? Listens<Id> : never
/** What a press brings: the data of a choice, and nothing for a button. */
export type Pressed<Id extends string, C extends Button | Choice> = C extends Choice ? DataOf<Action<Id, C>> : void

/**
 * What a node can ask of the controls of somebody. `Input` itself has them for the owner of the branch, `Player.of` for a
 * player that the node names, and `Player.anyone` for everybody.
 */
export interface Controls<Need, By> {
  /** What the axes and buttons of a group read on this tick. A choice is heard with `pressed`. */
  readonly read: <const G extends Group>(group: G) => Effect.Effect<Values<G>, never, Current | Need | InTick | ListensTo<G>>
  /** A button goes down, or a choice is made. A choice brings its data. */
  readonly pressed: <Id extends string, C extends Button | Choice>(action: Action<Id, C>) => Effect.Effect<
    Heard<[By] extends [void] ? Pressed<Id, C> : { readonly by: By; readonly data: Pressed<Id, C> }>, never,
    Current | Need | EachListens<Id>
  >
  /**
   * Hold these back from every node that is neither this one nor below it, for as long as this node lives. It starts with
   * the next tick. A button that was pressed under it stays with it until the button is let go.
   */
  readonly capture: (
    what: "all" | readonly (Action | Group)[]
  ) => Effect.Effect<void, never, Making | (Need extends InMatch ? Later<InMatch> : Need)>
}

/**
 * What the axes and buttons of a group read on this tick, for the player whose branch this node is in. Below `Player.each`
 * that is the player of the branch. In a game with `players: 1` it is the player, wherever the node is.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Player } from "arcadekit"
 *
 * const Drive = Input.actions("Drive", { Steer: Input.axis([Input.keys("KeyA", "KeyD")]) })
 *
 * class Car extends Node.Service<Car>()("Car", {
 *   make: Effect.gen(function*() {
 *     const heading = yield* Node.state(0)
 *     yield* Node.process(Effect.gen(function*() {
 *       const { Steer } = yield* Input.read(Drive)
 *       yield* heading.update(angle => angle + Steer * 0.05)
 *     }))
 *     return { heading: heading.get }
 *   })
 * }) {}
 *
 * class Track extends Node.Service<Track>()("Track", { make: Player.each("Cars", Car) }) {}
 *
 * export const Game = Node.simulation(Track, { input: [Drive] })
 * ```
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export function read<const G extends Group>(
  group: G
): Effect.Effect<Values<G>, never, Current | Owned | InTick | ListensTo<G>>
/**
 * Read one action of a frame, as a sampler gives it: the axis value, or whether the button was down for any part of this
 * tick, so that a tap shorter than a tick still reads as down.
 */
export function read<const A extends Action<string, Axis | Button>>(frame: Frame, action: A): Value<A>
export function read(from: Group | Frame, action?: Action<string, Axis | Button>): unknown {
  return action ? readOf(from as Frame, action) : valuesOf(from as Group, own)
}

/**
 * The player whose branch this node is in presses this button, or makes this choice. A choice brings its data.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node } from "arcadekit"
 *
 * const Pad = Input.actions("Pad", { Jump: Input.button([Input.key("Space")]) })
 *
 * class Runner extends Node.Service<Runner>()("Runner", {
 *   make: Effect.gen(function*() {
 *     const jumps = yield* Node.state(0)
 *     yield* Node.connect(Input.pressed(Pad.Jump), () => jumps.update(n => n + 1))
 *     return { jumps: jumps.get }
 *   })
 * }) {}
 *
 * // All of a game for one player belongs to that player.
 * export const Game = Node.simulation(Runner, { input: [Pad], players: 1 })
 * ```
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export function pressed<Id extends string, C extends Button | Choice>(
  action: Action<Id, C>
): Effect.Effect<Heard<Pressed<Id, C>>, never, Current | Owned | EachListens<Id>>
/** Whether a button was pressed in a frame, as a sampler gives it. There is at most one press of each action per tick. */
export function pressed(frame: Frame, action: Action<string, Button>): boolean
export function pressed(from: Action | Frame, action?: Action<string, Button>): unknown {
  return action ? pressedIn(from as Frame, action) : ownPress(from as Action)
}

/**
 * Hold input of the player whose branch this node is in back from every node that is neither this one nor below it, for as
 * long as this node lives. What others do goes on. `"all"` takes every action, and a list takes the ones in it.
 *
 * It starts with the next tick. A button that was pressed under it stays with it until the button is let go.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node } from "arcadekit"
 *
 * const Drive = Input.actions("Drive", { Gas: Input.button([Input.key("KeyW")]) })
 *
 * // Add it to the branch of a player who has just crashed.
 * export class Stunned extends Node.Service<Stunned>()("Stunned", {
 *   make: Effect.gen(function*() {
 *     yield* Input.capture([Drive])
 *     yield* Node.after("2 seconds", Node.free)
 *   })
 * }) {}
 * ```
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export const capture: Controls<Owned, void>["capture"] = what => captured(what, own) as never
