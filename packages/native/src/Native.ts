import * as Native from "@effect/ui-native/Native"
import type { TypeLambda } from "effect/HKT"
import type { View } from "effect/ui"
import type { Scene } from "arcadekit"
import { Presentation } from "arcadekit/ui"

export type Screen<L extends Scene.Any, R> = Presentation.Screen<"native", L, R, Native.Elements>
type Draw<D extends Scene.Spec, A> = (
  h: View.WithTags<Scene.Intent<D>, Scene.Props<D>, Native.Elements>,
  state: Scene.State<D>
) => A

interface Viewport extends TypeLambda {
  readonly type: this["Target"] extends infer D extends Scene.Spec ?
    <A extends View.Content<Scene.Intent<D>, any>>(draw: Draw<D, A>) => A : never
}

/**
 * Complete a scene with native elements. A viewport can use ordinary Fabric
 * views or a custom Native.defineView surface backed by the device renderer.
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export const scene = Presentation.host<Viewport>()("native", Native.component, (h, snapshot) => {
  const state = snapshot.state as Scene.State<Scene.Spec>
  return (draw: Draw<Scene.Spec, unknown>) => draw(Object.create(h, { props: { value: state.props } }), state)
})
