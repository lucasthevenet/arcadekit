/**
 * Rebinding is state, so it is a scene. The host mounts `Bindings` above the root, which puts it in scope everywhere
 * without wiring, and a settings screen reads and messages it like any other scene.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { KeyValueStore } from "effect/persistence"
import * as Message from "../Message.js"
import { local } from "../internal/kernel/contract.js"
import { Seat } from "../internal/roster.js"
import { type Action, type Binding, Binding as BindingSchema, type Source, sourcesOf } from "./actions.js"

/** The next physical source this seat activates becomes the action's binding. The seat is mute until then. */
export class Listen extends Message.make("Listen", { input: { seat: Seat, action: Schema.String } }) {}

/** Pair a seat's action with the sources it drives it with. */
export class Rebind extends Message.make("Rebind", { input: { seat: Seat, binding: BindingSchema } }) {}

/** Drop a seat's bindings, so its actions go back to their declared defaults. */
export class ResetBindings extends Message.make("ResetBindings", { input: { seat: Seat } }) {}

const ListeningTo = Schema.Struct({ seat: Seat, action: Schema.String })

/** The host's action list. It is code, not data: it never crosses the wire or enters a checkpoint. */
const Known = Schema.declare<readonly Action[]>(Array.isArray)

/** What a settings screen reads from `Bindings`. */
export interface Bound {
  readonly listening: typeof ListeningTo.Type | null
  /** Every action the host samples, in declaration order. */
  readonly actions: readonly Action[]
  /** The sources a seat drives an action with, as text for a key cap. */
  readonly label: (seat: number, action: Action) => string
  /** The sources themselves, for a view that draws them its own way. */
  readonly sources: (seat: number, action: Action) => readonly Source[]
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
 * The built-in local scene that owns every seat's bindings. Read it, message it and stub it like any other scene.
 *
 * @category Rebinding
 * @since 1.0.0-alpha.3
 */
export const Bindings = local({
  name: "Bindings",
  model: Schema.Struct({
    listening: Schema.NullOr(ListeningTo),
    sources: Schema.Array(BindingSchema)
  }),
  props: Schema.Struct({ actions: Known, saved: Schema.Array(BindingSchema) }),
  messages: [Listen, Rebind, ResetBindings],
  shares: ({ model, props }): Bound => {
    const sources = (seat: number, action: Action) => sourcesOf(action, seat, model.sources)
    return {
      listening: model.listening,
      actions: props.actions as unknown as readonly Action[],
      sources,
      label: (seat, action) => sources(seat, action).map(sourceLabel).join(" ") || "none"
    }
  }
})

/** Loads the bindings of every seat as a page opens and saves them as they change. */
export interface BindingStore {
  readonly load: Effect.Effect<readonly Binding[]>
  readonly save: (bindings: readonly Binding[]) => Effect.Effect<void>
}

/**
 * Where the built-in scene loads and saves its model. The default keeps nothing, so bindings last as long as the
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

/** The logic of the built-in scene. A host mounts this; a story stubs the contract instead. */
export const BindingsLogic = Bindings.logic({
  init: ({ props }) => ({ listening: null, sources: props.saved }),
  update: {
    Listen: ($, { seat, action }) => $.evolve({ listening: { seat, action } }),
    Rebind: ($, { seat, binding }) => {
      const kept = $.model.sources.filter(entry => !(entry.action === binding.action && entry.seat === seat))
      const sources = [...kept, { ...binding, seat }]
      return $.set({ listening: null, sources })
        .run(BindingStore.use(store => store.save(sources)))
    },
    ResetBindings: ($, { seat }) => {
      const sources = $.model.sources.filter(entry => entry.seat !== seat)
      return $.set({ listening: null, sources })
        .run(BindingStore.use(store => store.save(sources)))
    }
  }
})
