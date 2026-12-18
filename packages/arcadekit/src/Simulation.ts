import * as Pipeable from "effect/Pipeable"
import { compose, Composition } from "./Composition.js"
import type * as Policy from "./Policy.js"
import * as Scene from "./Scene.js"

export { withPreparation } from "./Composition.js"
export { TickFailed } from "./internal/errors.js"

export class Simulation<D extends Scene.Spec, E = never, R = never> extends Pipeable.Class {
  readonly initialization: Scene.InitialArgs<D>
  constructor(
    readonly scene: Scene.Scene<D>,
    readonly policies: readonly Policy.Policy<D, E, R>[],
    ...options: Scene.InitialArgs<D>
  ) {
    super()
    this.initialization = Object.freeze(options.map(option => option && Object.freeze({ ...option }))) as Scene.InitialArgs<D>
    this.policies = Object.freeze([...policies])
    Object.freeze(this)
  }
}

/**
 * Describe a single-scene simulation. Install policies on this definition before opening a session.
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function fromScene<S extends Scene.Any, P, R>(
  scene: S, preparation: Scene.Preparation<NoInfer<S>, P, R>
): Composition<S, S, never, R | Scene.Services<S["spec"]>, P>
export function fromScene<T extends Scene.Tree>(scene: T): Composition<Scene.Members<T>, T, never, Scene.TreeServices<T>, Scene.EntryError<T>>
export function fromScene<D extends Scene.Spec>(scene: Scene.Scene<D>, ...options: Scene.InitialArgs<D>): Simulation<D, never, Scene.Services<D>>
export function fromScene<D extends Scene.Spec>(scene: Scene.Scene<D>, ...options: Scene.InitialArgs<D> | [Scene.Preparation<Scene.Any, unknown, unknown>]): unknown {
  if (options[0] && "phase" in options[0]) {
    return new Composition({ name: scene.spec.name, scenes: [scene], initial: scene }, [], [options[0]])
  }
  if (Scene.isTree(scene)) return compose(scene)
  return new Simulation(scene, [], ...options as Scene.InitialArgs<D>)
}

type Installed<G, E, R> =
  G extends Simulation<infer D, infer E0, infer R0> ? Simulation<D, E0 | E, R0 | R> :
  G extends Composition<infer S, infer I, infer E0, infer R0, infer P> ? Composition<S, I, E0 | E, R0 | R, P> :
  never

export function withPolicy<D extends Scene.Spec, E, R>(policy: Policy.Policy<D, E, R>) {
  return <G extends Simulation<D, unknown, unknown> | Composition<Scene.Any, Scene.Any, unknown, unknown, unknown>>(
    game: G & (G extends { readonly definition: { readonly scenes: readonly (infer S)[] } }
      ? Scene.Scene<D> extends S ? unknown : never : unknown)
  ): Installed<G, E, R> => {
    if (game instanceof Composition) {
      return new Composition(game.definition, [...game.policies, policy], game.preparations, game.prepareView) as Installed<G, E, R>
    }
    if (game.scene !== policy.scene) throw new TypeError("Policy belongs to a different scene")
    return new Simulation(game.scene, [...game.policies, policy], ...game.initialization) as Installed<G, E, R>
  }
}
