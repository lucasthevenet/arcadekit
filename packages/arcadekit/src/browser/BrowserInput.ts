import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Closed, InputFull } from "../Session.js"
import type * as Input from "../Input.js"
import { CanvasUnavailable } from "./Canvas.js"
import { attach } from "./devices.js"

export interface Reader<L extends Input.Layout, C> {
  readonly frames: Effect.Effect<readonly Input.Frame<L, C>[], InputFull | Closed>
  readonly sample: Effect.Effect<Input.Frame<L, C>, InputFull | Closed>
}

/** For a custom tick driver or Multiplayer.client. BrowserHost already owns a reader for its canvas. */
export function open<const L extends Input.Layout, const C = never>(
  canvas: HTMLCanvasElement, layout: L, profiles: Input.Profiles<NoInfer<L>, C>,
  options: { readonly players?: number; readonly inputCapacity?: number; readonly onBlur?: () => void } = {}
): Effect.Effect<Reader<L, C>, CanvasUnavailable, Scope.Scope> {
  return Effect.gen(function*() {
    if (!canvas.ownerDocument.defaultView) return yield* Effect.fail(new CanvasUnavailable())
    const reader = yield* attach(canvas, layout, profiles, options.inputCapacity ?? 256, options.onBlur ?? (() => {}), options.players)
    return { frames: reader.sample, sample: Effect.map(reader.sample, frames => frames[0]!) }
  })
}
