import type { TypeLambda } from "effect/HKT"
import { Html } from "effect/ui/html"
import type * as Scene from "../Scene.js"
import * as Presentation from "../ui/Presentation.js"
import { viewport, type Place } from "./viewport.js"

export { ViewportError, type Options, type Surface } from "./viewport.js"
export type Screen<L extends Scene.Any, R> = Presentation.Screen<"browser", L, R, Html.Elements>

interface Viewport extends TypeLambda {
  readonly type: this["Target"] extends infer D extends Scene.Spec ? Place<D, Scene.Intent<D>> : never
}

interface ChildViewport extends TypeLambda {
  readonly type: this["Target"] extends infer D extends Scene.Spec ? Place<D, this["Out1"]> : never
}

/**
 * Complete a scene with HTML and scoped renderer views of the same committed state.
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const scene = Presentation.host<Viewport, ChildViewport>()("browser", Html.component, viewport, viewport)
