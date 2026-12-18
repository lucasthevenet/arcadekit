// A small test application with replaceable local and online services.
import { Context, Effect } from "effect"
import type { Scope } from "effect"
import { Game } from "arcadekit"

export interface ArenaSession<E = "Disconnected"> {
  readonly score: Effect.Effect<number, "Closed">
  readonly awaitExit: Effect.Effect<void, E>
}

export type Party = { readonly id: string }
type Assignment = { readonly seat: string }
type Choice = "Doubles" | "Quit"
type ErrorNotice = "QueueFailed" | "JoinFailed" | "Disconnected"

export class Arena extends Context.Service<Arena, {
  readonly view: Game.View<ArenaSession>
  readonly practice: Effect.Effect<ArenaSession<never>, never, Scope.Scope>
}>()("Rally/Arena") {}

export class Online extends Context.Service<Online, {
  readonly openParty: Effect.Effect<Party, "Offline", Scope.Scope>
  readonly next: (party: Party) => Effect.Effect<Choice>
  /** Completes with a seat or a cancellation. Interruption withdraws the search. */
  readonly find: (party: Party, mode: "Doubles") =>
    Effect.Effect<Assignment | undefined, "QueueFailed", Scope.Scope>
  /** Completes when the client has an initial playable snapshot. */
  readonly join: (seat: Assignment) => Effect.Effect<ArenaSession, "JoinFailed", Scope.Scope>
  readonly notify: (problem: ErrorNotice) => Effect.Effect<void>
}>()("Rally/Online") {}

// One session, no matchmaking dependency.
export const Solo = Effect.gen(function*() {
  const arena = yield* Arena
  return yield* Game.play(arena.view, arena.practice)
})

// The app's scope owns the party and the viewport. Each search owns a much
// shorter scope. A successful search returns a transferable seat reservation.
export const Rally = Effect.gen(function*() {
  const arena = yield* Arena
  const online = yield* Online
  const party = yield* online.openParty
  const screen = yield* Game.viewport(arena.view)

  yield* screen.show(arena.practice)
  while (true) {
    const mode = yield* online.next(party)
    if (mode === "Quit") return

    const search = yield* Effect.result(Effect.scoped(online.find(party, mode)))
    if (search._tag === "Failure") {
      yield* online.notify(search.failure)
      continue
    }
    if (search.success === undefined) continue

    const joined = yield* Effect.result(screen.show(online.join(search.success)))
    if (joined._tag === "Failure") {
      yield* online.notify(joined.failure)
      continue
    }

    const result = yield* Effect.result(joined.success.awaitExit)
    yield* screen.show(arena.practice)
    if (result._tag === "Failure") yield* online.notify(result.failure)
  }
}).pipe(Effect.scoped)
