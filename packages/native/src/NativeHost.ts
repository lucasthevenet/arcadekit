import * as NativeApp from "@effect/ui-native/NativeApp"
import type * as Native from "@effect/ui-native/Native"
import { Effect, Layer, type Scope } from "effect"
import type { Scene, Session } from "arcadekit"
import { Presentation } from "arcadekit/ui"
import type { Screen } from "./Native.js"

/** Attach an existing session to the current native surface for the scope's lifetime. */
export function attach<L extends Scene.Any, R>(
  screen: Screen<L, R>, session: Presentation.Live<NoInfer<L>>
): Effect.Effect<void, Session.Closed, Scope.Scope | NativeApp.Surface | Exclude<Exclude<R, Native.Host>, Presentation.Frames>> {
  return Presentation.attach(screen.logic, session, (props, onEmit) =>
    NativeApp.mountEffect(screen.component, props, { onEmit }))
}

type Services<L extends Scene.Any, R> = Presentation.Services<L> |
  Exclude<R, Native.Host | NativeApp.Surface | Presentation.Frames | Scope.Scope>

/**
 * Register a completed root at the native entry point. Each surface gets its
 * own service layer, simulation and view. Use attach for a longer-lived game.
 * @category Lifecycle
 * @since 1.0.0-alpha.0
 */
export function register<L extends Scene.Any, R>(
  screen: Screen<L, R>, props: Scene.Props<NoInfer<L>["spec"]>,
  ...services: [Services<L, R>] extends [never] ? [] : [Layer.Layer<Services<L, R>>]
): void {
  const game = Presentation.run(screen.logic, props, live => attach(screen, live))
  const layer = Layer.effectDiscard(Effect.forkScoped(game.pipe(Effect.catchCause(Effect.logError))))
  // The conditional tuple enforces complete provision. TypeScript cannot
  // reduce the nested Exclude of the host and game services for generic R.
  const app = services[0] ? Layer.provide(layer, services[0]) : layer
  NativeApp.register(app as Layer.Layer<never, never, NativeApp.Surface>)
}
