import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Input from "../Input.js"
import { Closed } from "../internal/errors.js"

type Profile<L extends Input.Layout, C, T> = Input.Profile<L, C> & ([T] extends [never] ? {} : {
  readonly onTransition?: Readonly<Record<string, T>> | readonly Input.Trigger<T>[]
})

export interface Settings<L extends Input.Layout, C, T = never> {
  /** Patch held bindings by name. Supplied trigger lists and shortcut tables replace their predecessors. */
  readonly rebind: (patch: Profile<L, C, T>) => Effect.Effect<void, Closed>
  /** Restore the original base bindings without disturbing open contexts. */
  readonly reset: Effect.Effect<void, Closed>
  /** Temporarily take over input until the caller's scope closes. */
  readonly context: (
    profile: Profile<L, C, T>, options?: { readonly blockBelow?: boolean }
  ) => Effect.Effect<void, Closed, Scope.Scope>
}

export type Command<C, T> = { readonly action: C } | { readonly transition: T }

interface Controls<L extends Input.Layout, C, T> extends Input.Profile<L, C> {
  readonly onTransition?: Readonly<Record<string, T>> | readonly Input.Trigger<T>[]
}

/** Profiles are owned by a mount, independent of the lifetime of an individual scene instance. */
export function profiles<L extends Input.Layout, C, Out, T = never>(
  layout: L, defaults: Controls<L, C, T>, inputCapacity: number, changed: (next: Input.Controller<L, Out>) => void,
  action: (value: C) => Out, transition?: (value: T) => Out
) {
  type Mapping = Input.Profile<L, Out>
  type Layer = { readonly profile: Mapping; readonly block: boolean }
  let layers: readonly Layer[] = []
  let base = defaults
  let closed = false

  // Resolve actions and transitions when a profile changes, preserving one ordered queue on the hot path.
  function normalize({ bindings, onPress = {}, onTransition = {}, triggers = [] }: Controls<L, C, T>): Mapping {
    const all: Input.Trigger<Out>[] = []
    for (const [code, value] of Object.entries<C>(onPress)) all.push(Input.press(Input.key(code), action(value)))
    for (const t of triggers) all.push({ ...t, command: action(t.command) })
    if (transition) {
      if (Array.isArray(onTransition)) {
        for (const t of onTransition) all.push({ ...t, command: transition(t.command) })
      } else {
        for (const [code, value] of Object.entries<T>(onTransition as Readonly<Record<string, T>>)) {
          if (Object.hasOwn(onPress, code)) throw new TypeError(`Conflicting key binding ${code}`)
          all.push(Input.press(Input.key(code), transition(value)))
        }
      }
    }
    return { ...bindings && { bindings }, triggers: all }
  }

  function compile(next: Controls<L, C, T>, stack: readonly Layer[]) {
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
  function update(next: Controls<L, C, T>, stack: readonly Layer[]) {
    // A malformed patch must leave the working profile and context stack intact.
    controller = compile(next, stack)
    base = next
    layers = stack
    changed(controller)
  }
  const setBase = (patch?: Controls<L, C, T>) => Effect.suspend(() => {
    if (closed) return Effect.fail(new Closed())
    const next = patch ? { ...base, ...patch, bindings: { ...base.bindings, ...patch.bindings } as Input.Bindings<L> } : defaults
    if (layers.some(layer => layer.block)) compile(next, [])
    update(next, layers)
    return Effect.void
  })
  const settings: Settings<L, C, T> = {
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
    get controller() { return controller },
    close() {
      closed = true
      layers = []
    }
  }
}
