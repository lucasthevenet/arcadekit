import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import type { Closed, InputFull } from "../Session.js"
import type * as Input from "../Input.js"
import { CanvasUnavailable } from "./Canvas.js"
import { attach } from "./devices.js"
import type { Settings } from "./profiles.js"

export type { Settings }

export interface Reader<L extends Input.Layout, C> extends Settings<L, C> {
  readonly sample: Effect.Effect<Input.Frame<L, C>, InputFull | Closed>
}

/** For a custom tick driver or Multiplayer.client. BrowserHost already owns a reader for its canvas. */
export function open<const L extends Input.Layout, const C = never>(
  canvas: HTMLCanvasElement, layout: L, profile: Input.Profile<NoInfer<L>, C>,
  options: { readonly inputCapacity?: number; readonly onBlur?: () => void } = {}
): Effect.Effect<Reader<L, C>, CanvasUnavailable, Scope.Scope> {
  return Effect.gen(function*() {
    if (!canvas.ownerDocument.defaultView) return yield* Effect.fail(new CanvasUnavailable())
    const reader = yield* attach(canvas, layout, profile, options.inputCapacity ?? 256, options.onBlur ?? (() => {}))
    return { ...reader.input, sample: reader.sample }
  })
}
