import * as Equal from "effect/Equal"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Input from "../Input.js"
import { Closed } from "../internal/errors.js"

export interface Settings<L extends Input.Layout, C> {
  /** Patch held bindings by name. Supplied trigger lists and shortcut tables replace their predecessors. */
  readonly rebind: (patch: Input.Mapping<L, C>) => Effect.Effect<void, Closed>
  /** Restore the original base bindings without disturbing open contexts. */
  readonly reset: Effect.Effect<void, Closed>
  /** Temporarily take over input until the caller's scope closes. */
  readonly context: (
    profile: Input.Mapping<L, C>, options?: { readonly blockBelow?: boolean }
  ) => Effect.Effect<void, Closed, Scope.Scope>
}

/** Profiles are owned by a mount, independent of the lifetime of an individual scene instance. */
export function profiles<L extends Input.Layout, C, Out>(
  layout: L, defaults: Input.Mapping<L, C>, inputCapacity: number, changed: (next: Input.Controller<L, Out>) => void,
  message: (value: C) => Out
) {
  type Mapping = Input.Mapping<L, Out>
  type Layer = { readonly profile: Mapping; readonly block: boolean }
  let layers: readonly Layer[] = []
  let overrides: Input.Mapping<L, C> = {}
  let base = defaults
  let closed = false

  function normalize({ bindings, onPress = {}, triggers = [] }: Input.Mapping<L, C>): Mapping {
    const all: Input.Trigger<Out>[] = []
    for (const [code, value] of Object.entries<C>(onPress)) all.push(Input.press(Input.key(code), message(value)))
    for (const t of triggers) {
      const command = t.command
      all.push({ ...t, command: typeof command === "function"
        ? device => message((command as (device: { gamepad: number }) => C)(device)) : message(command) })
    }
    return { ...bindings && { bindings }, triggers: all }
  }

  function compile(next: Input.Mapping<L, C>, stack: readonly Layer[]) {
    let active = normalize(next)
    for (const { profile, block } of stack) {
      active = block ? profile : {
        bindings: { ...active.bindings, ...profile.bindings } as Input.Bindings<L>,
        triggers: [...profile.triggers ?? [], ...active.triggers ?? []]
      }
    }
    return Input.controller(layout, active, { inputCapacity })
  }
  let controller = compile(base, layers)
  function merge(lower: Input.Mapping<L, C>, upper: Input.Mapping<L, C>) {
    return { ...lower, ...upper, bindings: { ...lower.bindings, ...upper.bindings } as Input.Bindings<L> }
  }
  function update(next: Input.Mapping<L, C>, stack: readonly Layer[], notify = true) {
    // A malformed patch must leave the working profile and context stack intact.
    controller = compile(next, stack)
    base = next
    layers = stack
    if (notify) changed(controller)
  }
  const setBase = (patch?: Input.Mapping<L, C>) => Effect.suspend(() => {
    if (closed) return Effect.fail(new Closed())
    const nextOverrides = patch ? merge(overrides, patch) : {}
    const next = merge(defaults, nextOverrides)
    if (layers.some(layer => layer.block)) compile(next, [])
    update(next, layers)
    overrides = nextOverrides
    return Effect.void
  })
  const settings: Settings<L, C> = {
    rebind: patch => setBase(patch),
    reset: setBase(),
    context: (profile, options) => Effect.acquireRelease(
      Effect.suspend(() => {
        if (closed) return Effect.fail(new Closed())
        const layer = { profile: normalize(profile), block: options?.blockBelow ?? true }
        update(base, [...layers, layer])
        return Effect.succeed(layer)
      }),
      layer => Effect.sync(() => {
        if (closed) return
        update(base, layers.filter(other => other !== layer))
      })
    ).pipe(Effect.asVoid)
  }
  return {
    settings,
    // The focused placement supplies defaults, even if a rebind happened before first entry.
    setDefaults(profile: Input.Mapping<L, C>) {
      if (profile === defaults || (Equal.equals(profile.bindings, defaults.bindings) &&
        Equal.equals(profile.onPress, defaults.onPress) && Equal.equals(profile.triggers, defaults.triggers))) return
      const next = merge(profile, overrides)
      if (layers.some(layer => layer.block)) compile(next, [])
      update(next, layers, false)
      defaults = profile
    },
    get controller() { return controller },
    close() {
      closed = true
      layers = []
    }
  }
}
