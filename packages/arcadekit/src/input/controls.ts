import type * as Effect from "effect/Effect"
import { captured, driving, own, ownPress, pressing, valuesOf } from "../internal/node/controls.js"
import type { Heard } from "../internal/node/cell.js"
import type { Current, Deferred, InMatch, InTick, Later, Listens, Making, OnPage, Owned } from "../Node.js"
import {
  type Action, type Axis, type Button, type ButtonSource, type Choice, type DataOf, type Group, press as pressSource, type Pressable,
  type Value, type Values
} from "./actions.js"
import { type Frame, pressed as pressedIn, read as readOf } from "./frame.js"

/** Asks the game to list each action of a group in `input`. */
export type ListensTo<G> = { readonly [K in keyof G]: G[K] extends Action<infer Id> ? Listens<Id> : never }[keyof G]
/** A handler may choose between several actions, and then it asks for each one. */
export type EachListens<Id extends string> = Id extends string ? Listens<Id> : never
/** What a press brings: the data of a choice, and nothing for a button. */
export type Pressed<Id extends string, C extends Button | Choice> = C extends Choice ? DataOf<Action<Id, C>> : void

/**
 * What a node can ask of the controls of somebody. `Input` itself has them for the owner of the branch, `Player.of` and
 * `Seat.of` for one that the node names, and `Player.anyone` and `Seat.anyone` for everybody.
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
 * What the axes and buttons of a group read on this tick, for whoever the branch of this node belongs to. Below
 * `Player.each` that is a player, and on a page, below `Seat.each`, it is a seat. In a game with `players: 1` it is the
 * player, wherever the node is.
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
 * The player or the seat whose branch this node is in presses this button, or makes this choice. A choice brings its data.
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
 * Hold input of the player or the seat whose branch this node is in back from every node that is neither this one nor below
 * it, for as long as this node lives. What others do goes on. `"all"` takes every action, and a list takes the ones in it.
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

/** What a bot does with a group in one tick. What it leaves out is let go. */
export type Driven<G> = {
  readonly [K in keyof G]?: G[K] extends Action<string, infer C>
    ? C extends Axis ? number : C extends Button ? boolean : C extends Choice<unknown, infer In> ? In : never
    : never
}

/**
 * Let the game work the controls of the player whose branch this node is in, for as long as the node lives. That is a bot.
 * The nodes that read those controls cannot tell the difference.
 *
 * `think` runs at the start of each tick, on what the last tick left. What it gives takes the place of the whole group,
 * and what it leaves out is let go. A button that was up and is down is a press. A choice is made in every tick that names
 * it. When `think` gives `undefined`, the devices of the player count.
 *
 * Every machine runs the bot, so nothing is sent for it, and a replay plays it again. In `think`, `Input.read` gives what
 * the player does, for a bot that only helps. When two bots drive one action, the one that joined last has it.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Player } from "arcadekit"
 *
 * const Pad = Input.actions("Pad", { Steer: Input.axis([Input.keys("KeyA", "KeyD")]) })
 *
 * class Car extends Node.Contract<Car, { readonly x: Effect.Effect<number> }>()("Car") {}
 *
 * // It plays while nobody is at the controls.
 * class Bot extends Node.Service<Bot>()("Bot", {
 *   make: Input.drive(Pad, Effect.gen(function*() {
 *     if (yield* Player.here) return undefined
 *     const x = yield* (yield* Car).x
 *     return { Steer: -Math.sign(x) }
 *   }))
 * }) {}
 *
 * const CarScene = Node.implement(Car, {
 *   make: Effect.gen(function*() {
 *     const { slot } = yield* Player.Me
 *     const x = yield* Node.state(slot * 20)
 *     yield* Bot.add("Bot")
 *     yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Steer }) => x.update(x => x + Steer)))
 *     return { x: x.get }
 *   })
 * })
 *
 * class Race extends Node.Service<Race>()("Race", { make: Player.each("Cars", CarScene) }) {}
 *
 * export const Game = Node.simulation(Race, { input: [Pad] })
 * ```
 *
 * @category Players
 * @since 1.0.0-alpha.3
 */
export const drive = <const G extends Group, R>(
  group: G, think: Effect.Effect<Driven<G> | undefined, never, R>
): Effect.Effect<void, never, Current | Making | Owned | Later<InMatch> | Deferred<ListensTo<G> | R>> => driving(group, think as never) as never

/**
 * Press a button or make a choice for the seat whose branch this node is in, as its key does. A view gives it to `on`. The
 * next tick hears it, unless a node holds it back. A game cannot do this.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Seat } from "arcadekit"
 * import { Browser } from "arcadekit/browser"
 *
 * const Pad = Input.actions("Pad", { Boost: Input.button([Input.key("Space")]) })
 *
 * class Hud extends Node.Service<Hud>()("Hud", { make: Effect.succeed({ boost: Input.press(Pad.Boost) }) }) {}
 * export const HudView = Browser.node(Hud, (h, { boost }) => h.button.on("click", boost).children("Boost"))
 *
 * export class Page extends Node.Service<Page>()("Page", { make: Seat.each("Huds", Hud) }) {}
 * ```
 *
 * @category Seats
 * @since 1.0.0-alpha.3
 */
export function press(input: Pressable): Effect.Effect<void, never, Current | Owned | OnPage>
/**
 * A press of a pointing device over the surface: a click, a pen tap or a finger. Read `pointer("x")` and
 * `pointer("y")` in the handler to learn where it landed.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Court = Input.actions("Court", { Turn: Input.button([Input.key("Space"), Input.press()]) })
 * ```
 *
 * @category Sources
 * @since 1.0.0-alpha.3
 */
export function press(options?: Parameters<typeof pressSource>[0]): ButtonSource
export function press(from: Pressable | Parameters<typeof pressSource>[0]): unknown {
  return typeof from === "function" || from && "id" in from ? pressing(from as Pressable, own) : pressSource(from)
}
