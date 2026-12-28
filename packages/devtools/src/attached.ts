/** The tools that a development server loads beside a program. A program that brings its own has only those. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"
import * as Scope from "effect/Scope"
import { Inspect } from "arcadekit/inspect"

/** Found here, because a bundler may load this module twice. */
const key: unique symbol = Symbol.for("@arcadekit/devtools/attached")
const slot = globalThis as { [key]?: (() => void) | undefined }

/** Take the place of the attached tools, if there are any. */
export const claimed: Effect.Effect<void> = Effect.sync(() => slot[key]?.())

/** Build a layer for every game of this program that is given no other tools, and keep it until those come. */
export function attach<E>(layer: Layer.Layer<never, E>): void {
  const scope = Scope.makeUnsafe()
  const context = Effect.runSync(Layer.buildWithScope(layer, scope))
  const leave = Inspect.install(Context.get(context, Inspect.Sources))
  slot[key] = () => {
    slot[key] = undefined
    leave()
    Effect.runFork(Scope.close(scope, Exit.void))
  }
}
