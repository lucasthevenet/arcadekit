/** Wind Relay: a lobby, a race that can be paused and saved, and its result, as nodes of one page. */
import { Effect } from "effect"
import { Input, Node, Session } from "arcadekit"
import { Finished, RaceGame } from "../race/race.ts"

export const Keys = Input.actions("Relay", {
  Confirm: Input.button([Input.key("Enter")]),
  Pause: Input.button([Input.key("KeyP")])
})

/** What a screen does once the player confirms it. Only the node above knows what comes next. */
interface Next {
  readonly next: Effect.Effect<void>
}

export class Lobby extends Node.Service<Lobby>()("Lobby", {
  make: ({ next }: Next) => Node.connect(Node.pressed(Keys.Confirm), () => next)
}) {}

/** While the menu exists, nothing else hears a key. */
export class PauseMenu extends Node.Service<PauseMenu>()("PauseMenu", {
  make: ({ next }: Next) => Effect.andThen(Node.capture("all"), Node.connect(Node.pressed(Keys.Confirm), () => next))
}) {}

export class Results extends Node.Service<Results>()("Results", {
  make: ({ next, runId, ticks }: Next & { readonly runId: string; readonly ticks: number }) =>
    Effect.as(Node.connect(Node.pressed(Keys.Confirm), () => next), { runId, ticks })
}) {}

export interface Saved {
  readonly runId: string
  readonly checkpoint: string
}

/** One race and the menu that pauses it. */
export class Racing extends Node.Service<Racing>()("Racing", {
  make: Effect.fnUntraced(function*({ runId, checkpoint, over }: {
    readonly runId: string
    /** Continue a saved race. It opens paused. */
    readonly checkpoint?: string
    readonly over: (ticks: number) => Effect.Effect<void>
  }) {
    const menus = yield* Node.group("Pause", PauseMenu)
    const pause = menus.spawn({ next: menus.free() })
    const match = yield* Session.add(
      "Race",
      Session.local(RaceGame, { props: { runId }, ...(checkpoint !== undefined && { resume: checkpoint }) }),
      { frozen: Effect.map(menus.all, open => open.length > 0) }
    )
    yield* Node.connect(Node.pressed(Keys.Pause), () => pause)
    yield* Node.connect(match.heard(Finished), ({ ticks }) => over(ticks))
    if (checkpoint !== undefined) yield* pause
    return { match }
  })
}) {}

export class WindRelay extends Node.Service<WindRelay>()("WindRelay", {
  make: Effect.fnUntraced(function*() {
    const lobbies = yield* Node.group("Lobby", Lobby)
    const runs = yield* Node.group("Race", Racing)
    const results = yield* Node.group("Results", Results)
    const clear = Effect.all([lobbies.free(), runs.free(), results.free()], { discard: true })

    const lobby: Effect.Effect<void> = Effect.suspend(() =>
      Effect.andThen(clear, Effect.asVoid(lobbies.spawn({ next: race({ runId: "practice" }) }))))
    const race = (from: { readonly runId: string; readonly checkpoint?: string }): Effect.Effect<void> => Effect.andThen(clear,
      Effect.asVoid(runs.spawn({ ...from, over: ticks => result(from.runId, ticks) })))
    const result = (runId: string, ticks: number) =>
      Effect.andThen(clear, Effect.asVoid(results.spawn({ next: lobby, runId, ticks })))

    yield* lobby
    return { resume: (saved: Saved) => race(saved) }
  })
}) {}
