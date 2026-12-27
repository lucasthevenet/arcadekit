/** Which devices drive the actions of a page. The rules of a game never see it. */
import * as Context from "effect/Context"
import * as Layer from "effect/Layer"
import type { InScope } from "../internal/kernel/game.js"
import { partsOf } from "../internal/parts.js"
import {
  type Action, type Binding, type Defaults, drives, type Group, type IdsOf, type Source, type SourceOf, type Vector, type VectorSource
} from "./actions.js"

/** The sources of every action of a group. An empty list says that no device drives it. A vector has a list for each axis. */
export type Sources<G> = {
  readonly [K in keyof G]: G[K] extends Action<string, infer C>
    ? C extends Vector ? { readonly x: readonly VectorSource[]; readonly y: readonly VectorSource[] } : readonly SourceOf<C>[]
    : never
}
interface Pair {
  readonly x?: readonly Source[]
  readonly y?: readonly Source[]
}

/** The actions of a group with what drives them. */
export interface Bound<out Id extends string = string> {
  readonly actions: readonly Action<Id>[]
  readonly bindings: readonly Binding[]
}

/**
 * Say which devices drive the actions of a group. Every action has a line, and an empty list says that no device drives it,
 * as for a button that only a view has. `Input.layer` gives the result to a page, and `use` of `Input.bindings` takes it as a
 * preset.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Pad = Input.actions("Pad", { Run: Input.axis(), Jump: Input.button() })
 *
 * export const PadKeys = Input.bind(Pad, {
 *   Run: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")],
 *   Jump: [Input.key("Space"), Input.pad("South"), Input.pointerDown()]
 * })
 * ```
 *
 * @category Bindings
 * @since 1.0.0-alpha.3
 */
export function bind<const G extends Group>(group: G, sources: Sources<G>): Bound<IdsOf<G>> {
  const given = sources as Readonly<Record<string, readonly Source[] | Pair | undefined>>
  for (const name of Object.keys(given)) if (!Object.hasOwn(group, name)) throw new TypeError(`There is no action ${name} to bind`)
  const bindings = Object.entries(group).flatMap(([name, action]) => {
    const line = given[name], lists = action.control._tag === "Vector" ? [(line as Pair | undefined)?.x, (line as Pair | undefined)?.y] : [line]
    return partsOf(action).map(({ id }, i) => {
      const own = lists[i] as readonly Source[] | undefined
      if (!own) throw new TypeError(`${id} has no line. Give it an empty list if no device drives it`)
      if (!own.every(drives(action.control))) throw new TypeError(`${id} cannot be driven by a source of another kind`)
      return Object.freeze({ action: id, sources: Object.freeze([...own]) })
    })
  })
  return Object.freeze({ actions: Object.freeze(Object.values(group)), bindings: Object.freeze(bindings) }) as Bound<IdsOf<G>>
}

/** One seat of a machine: what drives its actions, and the slot of its gamepad. Without a slot it has every gamepad. */
export interface Station {
  readonly controls: readonly Bound[]
  readonly pad?: number
}

type IdOf<B> = B extends Bound<infer Id> ? Id : never
/** What a layer provides: one service for each action, so that a page asks for them by name. */
type Provided<Id extends string> = Id extends string ? InScope<Id> : never
type Bounds<One> = One extends { readonly controls: readonly Bound<infer Id>[] } ? Id : never
/** The actions that every seat has. */
type Shared<S extends readonly Station[]> =
  Exclude<Bounds<S[number]>, { readonly [K in keyof S]: Exclude<Bounds<S[number]>, Bounds<S[K]>> }[number]>

/** One action, with what drives it for each seat. A seat that no table says something about has no device for it. */
interface Entry {
  readonly action: Action
  readonly seats: readonly (readonly Binding[] | undefined)[]
}
const prefix = "arcadekit/Input/Action/"
/** Which gamepad is whose, and so how many seats a machine has. Only `layerSeats` says it. */
const Pads = Context.Reference<readonly (number | undefined)[]>("arcadekit/Input/Pads", { defaultValue: () => [undefined] })

function entries(seats: readonly (readonly Bound[])[]): Map<string, Entry> {
  const found = new Map<string, { readonly action: Action; readonly seats: (readonly Binding[] | undefined)[] }>()
  for (const [seat, tables] of seats.entries()) for (const { actions, bindings } of tables) for (const action of actions) {
    const entry = found.get(prefix + action.id) ?? { action, seats: seats.map(() => undefined) }
    if (entry.action !== action) throw new TypeError(`Two groups declare ${action.id}`)
    // Nobody could say which one counts. Another table for the same group is a preset, which a page takes with `use`.
    if (entry.seats[seat]) throw new TypeError(`${action.id} is bound twice for one seat`)
    entry.seats[seat] = partsOf(action).flatMap(({ id }) => bindings.filter(({ action }) => action === id))
    found.set(prefix + action.id, entry)
  }
  return found
}

/**
 * What drives the actions of a page with one seat, which every gamepad belongs to. `Browser.run` asks for each action that a
 * node or a match of the page listens to, and one that no layer has does not compile. Two layers add up, so a feature can
 * bring its own.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Seat } from "arcadekit"
 * import { Browser } from "arcadekit/browser"
 *
 * const Bell = Input.actions("Bell", { Ring: Input.button() })
 * const BellKeys = Input.bind(Bell, { Ring: [Input.key("Space"), Input.pad("South")] })
 *
 * class Tower extends Node.Service<Tower>()("Tower", {
 *   make: Effect.gen(function*() {
 *     const rings = yield* Node.state(0)
 *     yield* Node.connect(Seat.anyone.pressed(Bell.Ring), () => rings.update(n => n + 1))
 *     return { rings: rings.get }
 *   })
 * }) {}
 * const TowerView = Browser.node(Tower, Effect.fn(function*(h, { rings }) {
 *   return h.button.on("click", Bell.Ring).children(`Rung ${yield* rings} times`)
 * }))
 *
 * export const play = (element: Element) =>
 *   Browser.run(TowerView, element).pipe(Effect.provide(Input.layer(BellKeys)), Effect.scoped)
 * ```
 *
 * @category Bindings
 * @since 1.0.0-alpha.3
 */
export const layer = <const B extends readonly Bound[]>(...bound: B): Layer.Layer<Provided<IdOf<B[number]>>> =>
  Layer.succeedContext(Context.makeUnsafe(entries([bound])))

/**
 * What drives the actions of a page with several seats, in the order of the seats. Each one has its own tables and may have a
 * gamepad of its own. Every seat needs a table for each action that the page listens to.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Pad = Input.actions("Pad", { Run: Input.axis(), Jump: Input.button() })
 * const Left = Input.bind(Pad, { Run: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")], Jump: [Input.key("Space")] })
 * const Right = Input.bind(Pad, { Run: [Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX")], Jump: [Input.key("Enter")] })
 *
 * export const controls = Input.layerSeats([{ controls: [Left], pad: 0 }, { controls: [Right], pad: 1 }])
 * ```
 *
 * @category Bindings
 * @since 1.0.0-alpha.3
 */
export function layerSeats<const S extends readonly [Station, ...Station[]]>(seats: S): Layer.Layer<Provided<Shared<S>>> {
  for (const { pad } of seats) if (pad !== undefined && (!Number.isSafeInteger(pad) || pad < 0)) throw new RangeError("Invalid gamepad index")
  const pads: ReadonlyMap<string, unknown> = new Map([[Pads.key, seats.map(({ pad }) => pad)]])
  return Layer.succeedContext(Context.makeUnsafe(new Map([...entries(seats.map(({ controls }) => controls)), ...pads])))
}

/** What the layers of a program say, for a host: every action once, and the table of each seat. */
export interface Given {
  readonly actions: readonly Action[]
  readonly seats: readonly Station[]
  readonly defaults: Defaults
  /** What is wrong when two layers count the seats differently. The types cannot see it. */
  readonly odd: string | undefined
}

export function given(services: Context.Context<never>): Given {
  const found = [...services.mapUnsafe].flatMap(([key, entry]) => key.startsWith(prefix) ? [entry as Entry] : [])
  const pads = Context.get(services, Pads), actions = found.map(({ action }) => action)
  const seats = pads.map((pad, seat): Station => ({
    ...(pad !== undefined && { pad }),
    controls: [{ actions, bindings: found.flatMap(({ seats }) => seats[seat] ?? []) }]
  }))
  const short = found.filter(entry => entry.seats.length !== pads.length)
  return {
    actions, seats, defaults: defaultsOf(seats),
    odd: short.length === 0 ? undefined : `This machine has ${pads.length} seat${pads.length === 1 ? "" : "s"}, and a layer has ${
      short.map(({ action, seats }) => `${action.id} for ${seats.length}`).join(" and ")}. Give each seat its controls in one \`Input.layerSeats\``
  }
}

/** What the tables of these seats say. */
export function defaultsOf(seats: readonly Pick<Station, "controls">[]): Defaults {
  const tables = seats.map(({ controls }) =>
    new Map(controls.flatMap(({ bindings }) => bindings.map(({ action, sources }) => [action, sources] as const))))
  return ({ id }, seat) => tables[seat]?.get(id) ?? []
}
