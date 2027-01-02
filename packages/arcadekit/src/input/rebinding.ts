/** Which key does what. A node that the host mounts above every page holds it, and a settings screen asks for its seat. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { KeyValueStore } from "effect/persistence"
import { Current, Here, type Kind, type Live, Making, type Tree } from "../internal/node/tree.js"
import { hostOf } from "../internal/page/host.js"
import { partsOf } from "../internal/parts.js"
import * as Node from "../Node.js"
import type { Me } from "../Seat.js"
import {
  type Action, type Axis, type Binding, Binding as BindingSchema, type Button, type ButtonSource, type Control, type KeySource, type Source,
  sourcesOf, type StickSource
} from "./actions.js"
import type { Bound, Given } from "./layer.js"
import { add, at, change, exchange, type Exchangeable, grouped, type Place, places, restore, same, type Table as Keys, takes } from "./slots.js"

/**
 * One key, button or stick that drives an action, which a player can exchange for another. An axis of two keys has a slot
 * for each end. The slots of a vector are those of its two axes, so `action` is one of them. A press of a finger or a pen, the position of a pointer and a wheel have none.
 */
export interface Slot {
  readonly action: Action
  /** Which end of an axis this key drives. A button and a stick have none. */
  readonly end?: -1 | 1
  readonly source: Exchangeable
  /** The source as text for a key cap. */
  readonly label: string
  /** Whether the seat waits for what takes this slot. */
  readonly listening: boolean
  /** The other actions of the same group that this source drives as well. */
  readonly shared: readonly Action[]
}

/** The seat that waits for a key, and what the key is for: one slot, or one more key of the action. */
export interface Waiting {
  readonly seat: number
  readonly action: string
  readonly slot?: Place
}

/** The bindings of every seat of a page. */
export interface Every {
  /** The seat that waits for a binding, and what it is for. */
  readonly listening: Effect.Effect<Waiting | null>
  /** Every action the host samples, in the order of its layers. */
  readonly actions: readonly Action[]
  /** The sources a seat drives an action with, as text for a key cap. */
  readonly label: (seat: number, action: Action) => Effect.Effect<string>
  /** Everything of an action that a seat can exchange. */
  readonly slots: (seat: number, action: Action) => Effect.Effect<readonly Slot[]>
  /** Put another source in the place of one, and say whether that was possible. */
  readonly change: (seat: number, action: Action, from: Exchangeable, to: Exchangeable) => Effect.Effect<boolean>
  /** The next source of this seat that fits takes a slot, or is added to the action. The seat is mute until then. */
  readonly listen: (seat: number, on: Slot | Action) => Effect.Effect<void>
  /** What a seat that waits just used. Says whether it still waits. */
  readonly answer: (seat: number, source: Exchangeable) => Effect.Effect<boolean>
  /** Wait no longer. */
  readonly cancel: (seat: number) => Effect.Effect<void>
  /** Take a preset: what it binds is replaced, and the rest stays. */
  readonly use: (seat: number, preset: Bound) => Effect.Effect<void>
  /** Give a seat back the defaults of one action, or of all of them. */
  readonly reset: (seat: number, action?: Action) => Effect.Effect<void>
  /** What differs from the defaults, for every seat. */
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

/** The node above every page that owns the bindings of its seats. */
class Table extends Node.Contract<Table, Every>()("Bindings") {}

/** What `change` can find in an action of this kind. */
type Holds<C> = C extends Button ? ButtonSource : C extends Axis ? KeySource | StickSource : never
/** What it can put there: a stick for a stick, and a key for the end of an axis. */
type Fits<C, From> = C extends Button ? ButtonSource : C extends Axis ? From extends KeySource ? KeySource : StickSource : never

/** Which key does what for one seat. */
export interface Bindings {
  /** Every action the page samples, in the order of its layers. */
  readonly actions: readonly Action[]
  /** The sources that drive an action, as text for a key cap. */
  readonly label: (action: Action) => Effect.Effect<string>
  /** Every key, button and stick of an action that this seat can exchange, for a screen with a row for each. */
  readonly slots: (action: Action) => Effect.Effect<readonly Slot[]>
  /**
   * Exchange one key of an action for another. The other keys of the action stay. An action of the same group that has the
   * new key gets the old one. The answer is `false`, and nothing changes, when `from` is not there or when one of the two
   * actions cannot take the other key, such as the end of an axis a mouse button.
   *
   * @example
   * ```ts
   * import { Effect } from "effect"
   * import { Input } from "arcadekit"
   *
   * const Pad = Input.actions("Pad", { Run: Input.axis(), Jump: Input.button() })
   * export const PadKeys = Input.bind(Pad, {
   *   Run: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")],
   *   Jump: [Input.key("Space"), Input.pad("South")]
   * })
   * export const mine = Effect.gen(function*() {
   *   const keys = yield* Input.bindings
   *   yield* keys.change(Pad.Jump, Input.key("Space"), Input.key("KeyK")) // The gamepad still jumps.
   *   yield* keys.change(Pad.Run, Input.key("KeyA"), Input.key("KeyQ")) // D still runs to the right.
   * })
   * ```
   */
  readonly change: <C extends Control, const From extends Holds<C>>(
    action: Action<string, C>, from: From, to: NoInfer<Fits<C, From>>
  ) => Effect.Effect<boolean>
  /**
   * The next key, button or stick of this seat takes the slot, as `change` would do it. Given a button, it becomes one
   * more key of that button. The seat is mute until then.
   *
   * A slot takes only what fits it: a key or a mouse button in the place of one, a gamepad button for a gamepad button, a
   * stick that is pushed for a stick. A mouse button counts on a page that has a picture, and the main one only on
   * that picture. A key or a gamepad button that does not fit ends the wait, so nobody needs a device that they do not have.
   */
  readonly listen: (on: Slot | Action<string, Button>) => Effect.Effect<void>
  /** The action that waits for a key of this seat. Of a vector it is one of the two axes. */
  readonly listening: Effect.Effect<Action | null>
  /** Wait for no key any longer. */
  readonly cancel: Effect.Effect<void>
  /**
   * Take a preset, such as one for the left hand: another `Input.bind`. It replaces everything that drives the actions of its
   * group, and the other groups stay. `change` replaces one key.
   *
   * @example
   * ```ts
   * import { Effect } from "effect"
   * import { Input } from "arcadekit"
   *
   * const Pad = Input.actions("Pad", { Run: Input.axis(), Jump: Input.button() })
   * const LeftHanded = Input.bind(Pad, { Run: [Input.keys("KeyJ", "KeyL")], Jump: [Input.key("KeyF")] })
   * export const left = Effect.flatMap(Input.bindings, keys => keys.use(LeftHanded))
   * ```
   */
  readonly use: (preset: Bound) => Effect.Effect<void>
  /**
   * Go back to the defaults of the layer, for one action or for all of them. An action of the group that took a key of this
   * one gives it back.
   */
  readonly reset: (action?: Action) => Effect.Effect<void>
}

/** A page is made before the node above it is ready, and may ask for its bindings all the same. */
const boundOf = new WeakMap<Tree, Every>()

/** The bindings of one seat of the page that a node is on. */
export function seatBindings({ tree }: Live, seat: number): Bindings {
  const bound = boundOf.get(tree)!
  return {
    actions: bound.actions, reset: action => bound.reset(seat, action), cancel: bound.cancel(seat),
    slots: action => bound.slots(seat, action),
    change: (action, from, to) => bound.change(seat, action, from, to),
    label: action => bound.label(seat, action),
    listen: on => bound.listen(seat, on),
    listening: Effect.map(bound.listening, now =>
      now?.seat === seat ? bound.actions.flatMap(partsOf).find(({ id }) => id === now.action) ?? null : null),
    use: preset => bound.use(seat, preset)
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
 * const Pad = Input.actions("Pad", { Boost: Input.button() })
 * const Ui = Input.actions("Ui", { Confirm: Input.button() })
 *
 * class Settings extends Node.Service<Settings>()("Settings", {
 *   make: Effect.gen(function*() {
 *     const keys = yield* Input.bindings
 *     yield* Node.connect(Input.pressed(Ui.Confirm), () => keys.listen(Pad.Boost))
 *     return { boost: keys.slots(Pad.Boost), reset: keys.reset() }
 *   })
 * }) {}
 *
 * export class Page extends Node.Service<Page>()("Page", { make: Seat.each("Settings", Settings) }) {}
 * ```
 *
 * @category Rebinding
 * @since 1.0.0-alpha.3
 */
export const bindings: Effect.Effect<Bindings, never, Current | Me> =
  Effect.flatMap(Current, node => Effect.map(Here, ({ id }) => seatBindings(node, id))) as never

/** Loads the bindings of every seat as a page opens and saves them as they change. */
export interface BindingStore {
  readonly load: Effect.Effect<readonly Binding[]>
  readonly save: (bindings: readonly Binding[]) => Effect.Effect<void>
}

/**
 * Where the bindings of every seat are loaded from and saved to. The default keeps nothing, so they last as long as the
 * page. Provide `layerStore` to remember them.
 *
 * @category Rebinding
 * @since 1.0.0-alpha.3
 */
export const BindingStore: Context.Reference<BindingStore> = Context.Reference<BindingStore>(
  "arcadekit/Input/BindingStore", { defaultValue: () => ({ load: Effect.succeed([]), save: () => Effect.void }) }
)

const Stored = Schema.Array(BindingSchema)
/** What is there before anybody knows whether it still fits. */
const Found = Schema.Array(Schema.Json)
const decoded = Schema.decodeUnknownOption(Schema.toCodecJson(BindingSchema))

/**
 * Keep every seat's bindings in Effect's key-value store, so a browser remembers them in `localStorage` and a test
 * remembers them in memory. A stored binding that cannot be read, such as one of another release, is left out. Its action
 * goes back to its default, and the others stay.
 *
 * @category Rebinding
 * @since 1.0.0-alpha.3
 */
export const layerStore = (
  options: { readonly key: string }
): Layer.Layer<never, never, KeyValueStore.KeyValueStore> =>
  Layer.effect(BindingStore)(Effect.gen(function*() {
    const values = yield* KeyValueStore.KeyValueStore
    const found = KeyValueStore.toSchemaStore(values, Found), store = KeyValueStore.toSchemaStore(values, Stored)
    return {
      // What no longer decodes is not worth an error.
      load: found.get(options.key).pipe(
        Effect.orElseSucceed(() => Option.none()),
        Effect.map(all => Option.getOrElse(all, () => []).flatMap(one => Option.toArray(decoded(one))))
      ),
      save: (bindings: readonly Binding[]) => Effect.ignore(store.set(options.key, bindings))
    }
  }))

/** The node a host mounts above the page it was given. */
export const above = (
  page: Kind, props: unknown, { actions, defaults }: Pick<Given, "actions" | "defaults">, saved: readonly Binding[]
): Kind => Node.implement(Table, {
  make: Effect.fnUntraced(function*() {
    const changed = yield* Node.state(saved)
    const listening = yield* Node.state<Waiting | null>(null)
    const store = yield* BindingStore
    const self = yield* Making
    const cancel = (seat: number) => listening.update(now => now?.seat === seat ? null : now)
    const keep = Effect.fnUntraced(function*(seat: number, bindings: readonly Binding[]) {
      yield* cancel(seat)
      if (bindings === (yield* changed.get)) return
      yield* changed.set(bindings)
      hostOf(self).fork(self, store.save(bindings))
    })
    /** What has keys of its own: an axis, a button, and each axis of a vector. */
    const parts = actions.flatMap(partsOf)
    const table = (seat: number): Effect.Effect<Keys> => Effect.map(changed.get, changed => ({ actions: parts, defaults, seat, changed }))
    const bound: Every = {
      actions, changed: changed.get, listening: listening.get,
      label: (seat, action) => Effect.map(changed.get, now =>
        partsOf(action).flatMap(part => sourcesOf(defaults, part, seat, now)).map(sourceLabel).join(" ") || "none"),
      slots: Effect.fnUntraced(function*(seat, action) {
        const { changed } = yield* table(seat), now = yield* listening.get
        return partsOf(action).flatMap(action => {
          const waiting = now?.seat === seat && now.action === action.id ? now.slot : undefined
          const others = grouped(parts, action).filter(({ id }) => id !== action.id)
          return places(sourcesOf(defaults, action, seat, changed)).map(({ index: _, ...place }): Slot => ({
            ...place, action, label: sourceLabel(place.source), listening: waiting !== undefined && at(waiting, place),
            shared: others.filter(other => places(sourcesOf(defaults, other, seat, changed)).some(({ source }) => same(source, place.source)))
          }))
        })
      }),
      change: Effect.fnUntraced(function*(seat, action, source, to) {
        const next = exchange(yield* table(seat), action, { source }, to)
        if (next) yield* keep(seat, next)
        return next !== undefined
      }),
      listen: (seat, on) => listening.set("control" in on ? { seat, action: on.id } : {
        seat, action: on.action.id, slot: { source: on.source, ...(on.end !== undefined && { end: on.end }) }
      }),
      answer: Effect.fnUntraced(function*(seat, source) {
        const now = yield* listening.get, action = parts.find(({ id }) => id === now?.action)
        if (now?.seat !== seat) return false
        const keys = yield* table(seat)
        // Somebody changed the slot in the meantime.
        const gone = !action || now.slot && !places(sourcesOf(defaults, action, seat, keys.changed)).some(place => at(place, now.slot!))
        if (gone || !takes(now.slot, action, source)) {
          // A mouse and a stick are used all the time, and say nothing.
          if (gone || source._tag === "Key" || source._tag === "Pad") yield* cancel(seat)
        } else {
          const next = now.slot ? exchange(keys, action, now.slot, source) : add(keys, action, source)
          if (next) yield* keep(seat, next)
        }
        return (yield* listening.get)?.seat === seat
      }),
      cancel,
      use: (seat, preset) => Effect.flatMap(table(seat), now => keep(seat, change(now, new Map(preset.bindings.flatMap(({ action, sources }) => {
        const own = parts.find(({ id }) => id === action)
        return own ? [[own, sources] as const] : []
      }))))),
      reset: (seat, action) => Effect.flatMap(table(seat), now => keep(seat, action
        ? partsOf(action).reduce((changed, part) => restore({ ...now, changed }, part), now.changed)
        : now.changed.filter(entry => entry.seat !== seat)))
    }
    boundOf.set(self.tree, bound)
    yield* self.tree.mount(page, page.key, props, self)
    return bound
  })
}) as unknown as Kind
