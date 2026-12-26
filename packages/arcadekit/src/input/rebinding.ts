/**
 * Which key does what belongs to a node that the host mounts above every page. So a settings screen finds it like any
 * other node above, without wiring.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { KeyValueStore } from "effect/persistence"
import { Current, Here, type Kind, type Live, Making, type Tree } from "../internal/node/tree.js"
import * as Node from "../Node.js"
import type { Me } from "../Seat.js"
import { type Action, type Binding, Binding as BindingSchema, type Source, sourcesOf } from "./actions.js"

/** What a settings screen reads from `Bindings`, and what it can ask of it. */
export interface Bound {
  /** The seat that waits for a binding, and the action it is for. */
  readonly listening: Effect.Effect<{ readonly seat: number; readonly action: string } | null>
  /** Every action the host samples, in declaration order. */
  readonly actions: readonly Action[]
  /** The sources a seat drives an action with, for a view that draws them its own way. */
  readonly sources: (seat: number, action: Action) => Effect.Effect<readonly Source[]>
  /** The sources a seat drives an action with, as text for a key cap. */
  readonly label: (seat: number, action: Action) => Effect.Effect<string>
  /** The next physical source this seat uses becomes the binding of the action. The seat is mute until then. */
  readonly listen: (seat: number, action: Action) => Effect.Effect<void>
  /** Say what a seat drives an action with. */
  readonly rebind: (seat: number, binding: Binding) => Effect.Effect<void>
  /** Give a seat back the declared defaults. */
  readonly reset: (seat: number) => Effect.Effect<void>
  /** What differs from the declared defaults, for every seat. */
  readonly changed: Effect.Effect<readonly Binding[]>
}

/**
 * Human-readable text for one physical source.
 *
 * @category Rebinding
 * @since 1.0.0-alpha.3
 */
export function sourceLabel(source: Source): string {
  switch (source._tag) {
    case "Key":
      return source.code.startsWith("Key") || source.code.startsWith("Digit") ? source.code.slice(-1) : source.code
    case "Pad":
      return `Pad ${source.button}`
    case "Keys":
      return `${sourceLabel({ _tag: "Key", code: source.negative })}/${
        sourceLabel({ _tag: "Key", code: source.positive })
      }`
    case "PadAxis":
      return `Axis ${source.axis}`
    case "Pointer":
      return `Pointer ${source.axis.toUpperCase()}`
    case "Wheel":
      return `Wheel ${source.axis.toUpperCase()}`
    case "PointerDown":
      return source.device === "touch" ? "Tap" : source.device === "pen" ? "Pen" : `Click ${source.button}`
    default: {
      const never: never = source
      throw new TypeError(`Unknown source ${JSON.stringify(never)}`)
    }
  }
}

/**
 * The node above every page that owns the bindings of its seats, for a node that is about all of them. Ask for it as for
 * any other node above: `yield* Input.Bindings`. What is in the branch of a seat asks for {@link bindings}.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Seat } from "arcadekit"
 *
 * const Ui = Input.actions("Ui", { Confirm: Input.button([Input.key("Enter")]) })
 *
 * export class Settings extends Node.Service<Settings>()("Settings", {
 *   make: Effect.gen(function*() {
 *     yield* Node.connect(Seat.anyone.pressed(Ui.Confirm), Effect.fn(function*() {
 *       const bindings = yield* Input.Bindings
 *       yield* bindings.listen(0, Ui.Confirm)
 *     }))
 *   })
 * }) {}
 * ```
 *
 * @category Rebinding
 * @since 1.0.0-alpha.3
 */
export class Bindings extends Node.Contract<Bindings, Bound>()("Bindings") {}

/** Which key does what for one seat. */
export interface SeatBindings {
  /** Every action the page samples, in the order of its `input`. */
  readonly actions: readonly Action[]
  /** The sources that drive an action, as text for a key cap. */
  readonly label: (action: Action) => Effect.Effect<string>
  /** The sources that drive an action, for a view that draws them its own way. */
  readonly sources: (action: Action) => Effect.Effect<readonly Source[]>
  /** The next key or button that this seat uses becomes the binding of the action. The seat is mute until then. */
  readonly listen: (action: Action) => Effect.Effect<void>
  /** The action that waits for a key of this seat. */
  readonly listening: Effect.Effect<Action | null>
  /** Say what drives an action. */
  readonly rebind: (action: Action, sources: readonly Source[]) => Effect.Effect<void>
  /** Go back to the declared defaults. */
  readonly reset: Effect.Effect<void>
}

/** A page is made before the node above it is ready, and may ask for its bindings all the same. */
const boundOf = new WeakMap<Tree, Bound>()

/** The bindings of one seat of the page that a node is on. */
export function seatBindings({ tree }: Live, seat: number): SeatBindings {
  const bound = boundOf.get(tree)!
  return {
    actions: bound.actions, reset: bound.reset(seat),
    label: action => bound.label(seat, action), sources: action => bound.sources(seat, action),
    listen: action => bound.listen(seat, action),
    listening: Effect.map(bound.listening, now =>
      now?.seat === seat ? bound.actions.find(({ id }) => id === now.action) ?? null : null),
    rebind: (action, sources) => bound.rebind(seat, { action: action.id, sources })
  }
}

/**
 * Which key does what for the seat whose branch this node is in. A settings screen for each person asks for it, and never
 * says which seat it is about.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Seat } from "arcadekit"
 *
 * const Pad = Input.actions("Pad", { Boost: Input.button([Input.key("Space")]) })
 * const Ui = Input.actions("Ui", { Confirm: Input.button([Input.key("Enter")]) })
 *
 * class Settings extends Node.Service<Settings>()("Settings", {
 *   make: Effect.gen(function*() {
 *     const keys = yield* Input.bindings
 *     yield* Node.connect(Input.pressed(Ui.Confirm), () => keys.listen(Pad.Boost))
 *     return { boost: keys.label(Pad.Boost), reset: keys.reset }
 *   })
 * }) {}
 *
 * export class Page extends Node.Service<Page>()("Page", { make: Seat.each("Settings", Settings) }) {}
 * ```
 *
 * @category Rebinding
 * @since 1.0.0-alpha.3
 */
export const bindings: Effect.Effect<SeatBindings, never, Current | Me> =
  Effect.flatMap(Current, node => Effect.map(Here, ({ id }) => seatBindings(node, id))) as never

/** Loads the bindings of every seat as a page opens and saves them as they change. */
export interface BindingStore {
  readonly load: Effect.Effect<readonly Binding[]>
  readonly save: (bindings: readonly Binding[]) => Effect.Effect<void>
}

/**
 * Where `Input.Bindings` loads and saves its state. The default keeps nothing, so bindings last as long as the
 * page. Provide `layerBindings` to remember them.
 *
 * @category Rebinding
 * @since 1.0.0-alpha.3
 */
export const BindingStore: Context.Reference<BindingStore> = Context.Reference<BindingStore>(
  "arcadekit/Input/BindingStore", { defaultValue: () => ({ load: Effect.succeed([]), save: () => Effect.void }) }
)

const Stored = Schema.Array(BindingSchema)

/**
 * Keep every seat's bindings in Effect's key-value store, so a browser remembers them in `localStorage` and a test
 * remembers them in memory.
 *
 * @category Rebinding
 * @since 1.0.0-alpha.3
 */
export const layerBindings = (
  options: { readonly key: string }
): Layer.Layer<never, never, KeyValueStore.KeyValueStore> =>
  Layer.effect(BindingStore)(Effect.gen(function*() {
    const store = KeyValueStore.toSchemaStore(yield* KeyValueStore.KeyValueStore, Stored)
    return {
      // Bindings that no longer decode are not worth an error: the seat falls back to its declared defaults.
      load: Effect.map(Effect.orElseSucceed(store.get(options.key), () => Option.none()), Option.getOrElse(() => [])),
      save: (bindings: readonly Binding[]) => Effect.ignore(store.set(options.key, bindings))
    }
  }))

/** The node a host mounts above the page it was given. */
export const above = (
  page: Kind, props: unknown, actions: readonly Action[], saved: readonly Binding[]
): Kind => Node.implement(Bindings, {
  make: Effect.fnUntraced(function*() {
    const changed = yield* Node.state(saved)
    const listening = yield* Node.state<{ readonly seat: number; readonly action: string } | null>(null)
    const store = yield* BindingStore
    const self = yield* Making
    const keep = Effect.fnUntraced(function*(bindings: readonly Binding[]) {
      yield* changed.set(bindings)
      yield* listening.set(null)
      self.tree.page!.fork(self, store.save(bindings))
    })
    const sources = (seat: number, action: Action) => Effect.map(changed.get, now => sourcesOf(action, seat, now))
    const bound: Bound = {
      actions, sources, changed: changed.get, listening: listening.get,
      label: (seat, action) => Effect.map(sources(seat, action), found => found.map(sourceLabel).join(" ") || "none"),
      listen: (seat, action) => listening.set({ seat, action: action.id }),
      rebind: (seat, binding) => Effect.flatMap(changed.get, now => keep([
        ...now.filter(entry => !(entry.action === binding.action && entry.seat === seat)), { ...binding, seat }
      ])),
      reset: seat => Effect.flatMap(changed.get, now => keep(now.filter(entry => entry.seat !== seat)))
    }
    boundOf.set(self.tree, bound)
    yield* self.tree.mount(page, page.key, props, self)
    return bound
  })
}) as unknown as Kind
