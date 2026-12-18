import type * as Cause from "effect/Cause"
import * as Data from "effect/Data"
import type * as Effect from "effect/Effect"
import * as Pipeable from "effect/Pipeable"
import type * as Stream from "effect/Stream"
import type { Ticket } from "./Action.js"
import type * as Player from "./Player.js"
import type { Closed, InputFull, Lagged, PolicyBusy, TickFailed } from "./internal/errors.js"
import * as Scene from "./Scene.js"
import type { Confirmation } from "./Policy.js"
import type { Source } from "./internal/trace.js"

export interface Definition<S extends Scene.Any, I extends S> {
  readonly name: string
  readonly version?: number
  readonly scenes: readonly S[]
  readonly initial: I
}

interface BoundPolicy<S extends Scene.Any, E, R> {
  readonly scene: S
  readonly tag: string
  readonly run: (state: never, event: never, confirmation: Confirmation) => Effect.Effect<void, E, R>
}

export class Composition<S extends Scene.Any, I extends S, E = never, R = never, P = never> extends Pipeable.Class {
  constructor(
    readonly definition: Definition<S, I>,
    readonly policies: readonly BoundPolicy<S, E, R>[] = [],
    readonly preparations: readonly Scene.Preparation<S, P, R>[] = [],
    /** A renderer can acquire assets when a conditional child first enters. */
    readonly prepareView?: (name: string, id: number) => Effect.Effect<void, P, R>
  ) {
    super()
    // Bound children are selected from live parent state. Their membership is
    // checked by Members<T> and hooks run only for the exact scene definition.
    const dynamic = definition.scenes.some(scene => Scene.isTree(scene) && scene.bindings)
    if (!dynamic) {
      for (const item of [...policies, ...preparations]) {
        if (!definition.scenes.includes(item.scene)) throw new TypeError(`Unregistered scene ${item.scene.spec.name}`)
      }
    }
    Object.freeze(policies)
    Object.freeze(preparations)
    Object.freeze(this)
  }
}

export function compose<T extends Scene.Tree>(root: T): Composition<Scene.Members<T>, T> {
  const scenes = new Set<Scene.Any>()
  const independent = new Set<Scene.Any>()
  function register(scene: Scene.Any) {
    if (scenes.has(scene)) return
    scenes.add(scene)
    if (Scene.isTree(scene)) {
      if (scene.tree.initial?.session) independent.add(scene.tree.initial.scene)
      scene.tree.children.forEach(register)
    }
  }
  register(root)
  return registry<Scene.Members<T>, T>({
    name: root.spec.name, version: root.spec.version ?? 1,
    initial: root, scenes: [...scenes] as Scene.Members<T>[]
  }, independent)
}

/** Build a closed set of scenes, all sharing one fixed tick boundary. */
function registry<const S extends Scene.Any, I extends S>(definition: Definition<S, I>, independent: Set<Scene.Any>): Composition<S, I> {
  const { name, version = 1, scenes, initial } = definition
  if (!name.trim() || !scenes.includes(initial)) throw new TypeError("Expected a name and registered initial scene")
  if (!Number.isSafeInteger(version) || version < 1) throw new TypeError("Invalid game version")
  const names = new Set<string>()
  for (const scene of scenes) {
    if (names.has(scene.spec.name)) throw new TypeError(`Duplicate scene ${scene.spec.name}`)
    names.add(scene.spec.name)
    if (!independent.has(scene) && !scene.spec.inherited && scene.spec.clock.hz !== initial.spec.clock.hz) throw new TypeError("Scenes must use the same fixed tick rate")
  }
  return new Composition(Object.freeze({
    name, version, initial, scenes: Object.freeze([...scenes])
  }))
}

export function withPreparation<T extends Scene.Any, P, R>(preparation: Scene.Preparation<T, P, R>) {
  return <S extends Scene.Any, I extends S, E, R0, P0>(
    game: Composition<S, I, E, R0, P0> & ([T] extends [S] ? unknown : never)
  ): Composition<S, I, E, R | R0, P | P0> =>
    new Composition<S, I, E, R | R0, P | P0>(game.definition, game.policies, [
      ...game.preparations, preparation as Scene.Preparation<T & S, P, R>
    ], game.prepareView)
}

export class Inactive extends Data.TaggedError("Inactive")<{ readonly scene: string }> {}
export class Superseded extends Data.TaggedError("Superseded")<{ readonly key: number }> {}
export class TransitionFailed<P> extends Data.TaggedError("TransitionFailed")<{
  readonly key: number
  readonly cause: Cause.Cause<P>
}> {}

export interface TransitionTicket<P> {
  readonly key: number
  readonly awaitReady: Effect.Effect<void, TransitionFailed<P> | Superseded | Closed>
  readonly awaitCommitted: Effect.Effect<void, TransitionFailed<P> | Superseded | Closed>
}

export type Instance<S extends Scene.Any> = S extends Scene.Any ? {
  readonly id: number
  readonly parentId?: number
  readonly hosted?: true
  /** Stable name in the parent's children declaration, independent of the instance ID. */
  readonly childName?: string
  readonly pending?: number
  readonly scene: S
  readonly name: S["spec"]["name"]
  readonly status: Scene.Status
  readonly state: Scene.State<S["spec"]>
} : never

export interface Snapshot<S extends Scene.Any, P = never> {
  readonly tick: number
  readonly current: Instance<S>
  /** Bottom to top, including parallel scenes in insertion order. */
  readonly scenes: readonly Instance<S>[]
  readonly pending: number | undefined
  readonly lastTransition: { readonly _tag: "Applied"; readonly key: number } | TransitionFailed<P> | undefined
}

export type Inputs<S extends Scene.Any> = {
  readonly [T in S as T["spec"]["name"]]?: Partial<Scene.Controls<T["spec"]>>
}

export type MatchFrame<S extends Scene.Any, P> = {
  readonly state: Snapshot<S, P>
  readonly frames: readonly (S extends Scene.Any ? {
    readonly id: number
    readonly name: S["spec"]["name"]
    readonly frame: Scene.Frame<S["spec"]>
  } : never)[]
}

export type MatchEvent<S extends Scene.Any> = S extends Scene.Any ? {
  readonly name: S["spec"]["name"]
  readonly id: number
  readonly tick: number
  readonly index: number
  readonly event: Scene.Fact<S["spec"]>
} : never

export interface Match<S extends Scene.Any, E = never, P = never> extends Source {
  readonly player: <T extends S>(scene: T, options?: { readonly instance: number }) => Player.Player<T["spec"], Inactive>
  readonly send: <T extends S, A extends Scene.Intent<T["spec"]>>(
    scene: T, action: A, options?: { readonly instance: number }
  ) => Effect.Effect<Ticket<Scene.Receipt<Extract<Scene.Actions<T["spec"]>, { readonly tag: A["_tag"] }>>>, Closed | Inactive | InputFull>
  readonly transition: (request: Scene.Transition<S>) => Effect.Effect<TransitionTicket<P>, Closed>
  readonly step: (inputs?: Inputs<S>) => Effect.Effect<MatchFrame<S, P>, Closed | PolicyBusy | TickFailed>
  readonly read: <A>(select: (state: Snapshot<S, P>) => A) => Effect.Effect<A, Closed>
  readonly changes: <A>(select: (state: Snapshot<S, P>) => A) => Stream.Stream<A, Closed>
  readonly events: Stream.Stream<MatchEvent<S>, Closed | Lagged>
  /** Last committed stack. Pending loads, input queues and live resources stay with this match. */
  readonly checkpoint: Effect.Effect<string>
  readonly awaitExit: Effect.Effect<void, E | TickFailed>
  readonly stop: Effect.Effect<void>
}
