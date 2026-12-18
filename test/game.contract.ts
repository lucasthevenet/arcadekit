import type { Effect, Scope } from "effect"
import { Game } from "arcadekit"

interface Graphics { readonly graphics: unique symbol }
interface Audio { readonly audio: unique symbol }
interface Live { readonly awaitExit: Effect.Effect<number, "lost"> }
declare const view: Game.View<Live, "mount", Graphics>
declare const handle: Live & { readonly seat: 1 }
declare const acquire: Effect.Effect<typeof handle, "join", Audio | Scope.Scope>
const game = Game.play(view, acquire)
const screen = Game.viewport(view)
declare const mounted: Effect.Success<typeof screen>
const ready = mounted.show(acquire)

type Check<T extends true> = T
type Equal<A, B> = [A, B] extends [B, A] ? true : false
export type Checks = [
  Check<Equal<Effect.Services<typeof game>, Graphics | Audio>>,
  Check<Equal<Effect.Error<typeof game>, "mount" | "join" | "lost">>,
  Check<Equal<Effect.Success<typeof game>, number>>,
  Check<Equal<Effect.Services<typeof screen>, Graphics | Scope.Scope>>,
  Check<Equal<keyof typeof mounted, "show">>,
  Check<Equal<Effect.Success<typeof ready>, typeof handle>>,
  Check<Equal<Effect.Error<typeof ready>, "join">>,
  Check<Equal<Effect.Services<typeof ready>, Audio>>
]
