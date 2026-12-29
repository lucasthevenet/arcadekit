import type * as Effect from "effect/Effect"
import { acts, captured, driving, own, pressed as pressedBy, valuesOf } from "../internal/node/controls.js"
import type { Heard } from "../internal/node/cell.js"
import type { FromPlayer } from "../Message.js"
import type { Current, Deferred, InMatch, InTick, Later, Listens, Making, OnPage, Owned } from "../Node.js"
import type { Action, Button, Group, Pressable, Value, Values } from "./actions.js"

/** Asks the game to list each action of a group in `input`. */
export type ListensTo<G> = { readonly [K in keyof G]: G[K] extends Action<infer Id> ? Listens<Id> : never }[keyof G]
/** A handler may choose between several actions, and then it asks for each one. */
export type EachListens<Id extends string> = Id extends string ? Listens<Id> : never

/** When a button was pressed. For a click that is when the finger lifted. */
export interface Moment {
  /**
   * How many seconds before the end of this tick that was, as {@link Node.delta} counts them in the node that hears it. It
   * can be more than a tick. Below 0 it was after the end of this tick, because the display was behind. What no device
   * pressed says 0.
   */
  readonly ago: number
}

/**
 * What a node can ask of the controls of somebody. `Input` itself has them for the owner of the branch, `Player.of` and
 * `Seat.of` for one that the node names, and `Player.anyone` and `Seat.anyone` for everybody.
 */
export interface Controls<Need, By> {
  /** What the axes, buttons and vectors of a group read on this tick. */
  readonly read: <const G extends Group>(group: G) => Effect.Effect<Values<G>, never, Current | Need | InTick | ListensTo<G>>
  /** A button goes down. */
  readonly pressed: <Id extends string>(action: Action<Id, Button>) => Effect.Effect<
    Heard<[By] extends [void] ? Moment : Moment & { readonly by: By }>, never,
    Current | Need | EachListens<Id>
  >
  /**
   * Hold these back from every node that is neither this one nor below it, for as long as this node lives. It starts with
   * the next tick. A button that was pressed under it stays with it until the button is let go. `"all"` holds back what the
   * player tells the game as well, and a list can name the class of such a message.
   */
  readonly capture: (
    what: "all" | readonly (Action | Group | FromPlayer)[]
  ) => Effect.Effect<void, never, Making | (Need extends InMatch ? Later<InMatch> : Need)>
}

/**
 * What the axes, buttons and vectors of a group read on this tick, for whoever the branch of this node belongs to. Below
 * `Player.each` that is a player, and on a page, below `Seat.each`, it is a seat. In a game with `players: 1` it is the
 * player, wherever the node is.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Player } from "arcadekit"
 *
 * const Drive = Input.actions("Drive", { Steer: Input.axis() })
 *
 * class Car extends Node.Service<Car>()("Car", {
 *   make: Effect.gen(function*() {
 *     const heading = yield* Node.state(0)
 *     yield* Node.process(Effect.gen(function*() {
 *       const { Steer } = yield* Input.read(Drive), dt = yield* Node.delta
 *       yield* heading.update(angle => angle + 3 * Steer * dt)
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
export const read: Controls<Owned, void>["read"] = group => valuesOf(group, own) as never

/**
 * The player or the seat whose branch this node is in presses this button. What they do with data is a `Message.player`,
 * which `Node.told` hears.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node } from "arcadekit"
 *
 * const Pad = Input.actions("Pad", { Jump: Input.button() })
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
export const pressed: Controls<Owned, void>["pressed"] = action => pressedBy(action, own) as never

/**
 * Hold input of the player or the seat whose branch this node is in back from every node that is neither this one nor below
 * it, for as long as this node lives. What others do goes on. `"all"` takes every action and every `Message.player`, and a
 * list takes what is in it: actions, groups and the classes of messages.
 *
 * It starts with the next tick. A button that was pressed under it stays with it until the button is let go.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node } from "arcadekit"
 *
 * const Drive = Input.actions("Drive", { Gas: Input.button() })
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
  readonly [K in keyof G]?: Value<G[K]>
}

/**
 * Let the game work the controls of the player whose branch this node is in, for as long as the node lives. That is a bot.
 * The nodes that read those controls cannot tell the difference.
 *
 * `think` runs at the start of each tick, on what the last tick left. What it gives takes the place of the whole group,
 * and what it leaves out is let go. A button that was up and is down is a press. When `think` gives `undefined`, the devices
 * of the player count. `Player.drive` sends the messages of the player.
 *
 * Every machine runs the bot, so nothing is sent for it, and a replay plays it again. In `think`, `Input.read` gives what
 * the player does, for a bot that only helps. When two bots drive one action, the one that joined last has it.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Player } from "arcadekit"
 *
 * const Pad = Input.actions("Pad", { Steer: Input.axis() })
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
 *     yield* Node.process(Effect.gen(function*() {
 *       const { Steer } = yield* Input.read(Pad), dt = yield* Node.delta
 *       yield* x.update(x => x + 60 * Steer * dt)
 *     }))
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
 * Press a button for the seat whose branch this node is in, as its key does. A view gives it to `on`. The next tick hears it,
 * unless a node holds it back. A game cannot do this. `Seat.tell` sends a `Message.player`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Seat } from "arcadekit"
 * import { Browser } from "arcadekit/browser"
 *
 * const Pad = Input.actions("Pad", { Boost: Input.button() })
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
export const press = (input: Pressable): Effect.Effect<void, never, Current | Owned | OnPage> => acts(input, own) as never
