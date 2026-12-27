/** Wind Relay: a lobby, a race that can be paused and saved, and its result, as nodes of one page that draw themselves. */
import { Effect } from "effect"
import { Input, Node, Seat, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Finished, PadKeys, Race, RaceGame } from "../race/race.ts"

const size = [480, 160] as const
const title = "bold 32px sans-serif", small = "16px sans-serif"

export const Keys = Input.actions("Relay", {
  Confirm: Input.button(),
  Pause: Input.button()
})
export const DefaultKeys = Input.bind(Keys, { Confirm: [Input.key("Enter")], Pause: [Input.key("KeyP")] })

/** What a screen does once the player confirms it. Only the node above knows what comes next. */
interface Next {
  readonly next: Effect.Effect<void>
}

export class Lobby extends Node.Service<Lobby>()("Lobby", {
  make: Effect.fnUntraced(function*({ next }: Next) {
    yield* Node.connect(Seat.anyone.pressed(Keys.Confirm), () => next)
    yield* Draw2D.Text.add("Title", { x: 24, y: 64, font: title, fill: "#fff", value: "Wind Relay" })
    yield* Draw2D.Text.add("Start", { x: 24, y: 118, font: small, fill: "#7cedcf", value: "Enter to run" })
  })
}) {}

/** While the menu exists, nothing else hears a key. It is a layer, so it dims the race whichever comes first. */
export class PauseMenu extends Node.Service<PauseMenu>()("PauseMenu", {
  make: Effect.fnUntraced(function*({ next }: Next) {
    yield* Seat.anyone.capture("all")
    yield* Node.connect(Seat.anyone.pressed(Keys.Confirm), () => next)
    yield* Draw2D.layer
    yield* Draw2D.Rect.add("Dim", { x: 0, y: 0, width: size[0], height: size[1], fill: "#071c2bdb" })
    yield* Draw2D.Text.add("Resume", {
      x: 24, y: 87, font: "bold 23px sans-serif", fill: "#fff", value: "Paused  ·  Enter to resume"
    })
  })
}) {}

export class Results extends Node.Service<Results>()("Results", {
  make: Effect.fnUntraced(function*({ next, runId, ticks }: Next & { readonly runId: string; readonly ticks: number }) {
    yield* Node.connect(Seat.anyone.pressed(Keys.Confirm), () => next)
    yield* Draw2D.Text.add("Time", { x: 24, y: 64, font: title, fill: "#7cedcf", value: `Finished in ${ticks} ticks` })
    yield* Draw2D.Text.add("Return", { x: 24, y: 118, font: small, fill: "#fff", value: "Enter to return" })
    return { runId, ticks }
  })
}) {}

export interface Saved {
  readonly runId: string
  readonly checkpoint: string
}

/** What a race looks like. The runner is drawn between two ticks. */
class RaceView extends Node.Service<RaceView>()("RaceView", {
  make: Effect.fnUntraced(function*(race: Node.Observed<typeof Race>) {
    const distance = Node.between(Effect.map(race.now, now => now.distance))
    yield* Draw2D.Text.add("Boost", {
      x: 24, y: 40, font: "bold 16px sans-serif", fill: "#fff",
      value: Effect.map(race.now, ({ charges }) => `Space to boost  ·  ${charges} left`)
    })
    yield* Draw2D.Rect.add("Track", { x: 24, y: 78, width: 432, height: 4, fill: "#527692" })
    yield* Draw2D.Circle.add("Runner", { x: Effect.map(distance, at => 24 + at * 4.32), y: 80, radius: 9, fill: "#7cedcf" })
    yield* Draw2D.Text.add("Pause", { x: 24, y: 132, font: "14px sans-serif", fill: "#c1d6e8", value: "P to pause" })
  })
}) {}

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
      RaceGame,
      {
        at: Session.here(checkpoint === undefined ? {} : { resume: checkpoint }), props: { runId },
        frozen: Effect.map(menus.all, open => open.length > 0)
      }
    )
    yield* Node.follow(Race, RaceView, { in: match })
    yield* Node.connect(Seat.anyone.pressed(Keys.Pause), () => pause)
    yield* Node.connect(match.heard(Finished), ({ ticks }) => over(ticks))
    if (checkpoint !== undefined) yield* pause
    return { match }
  })
}) {}

export class WindRelay extends Node.Service<WindRelay>()("WindRelay", {
  make: Effect.fnUntraced(function*() {
    yield* Draw2D.Rect.add("Sky", { x: 0, y: 0, width: size[0], height: size[1], fill: "#102a43" })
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

export const RelayScreen = Browser.surface(WindRelay, { size })

/** Run with Effect.runFork(play(element)). Interrupt the fiber to unmount. */
export const play = (element: Element) => Browser.run(RelayScreen, element).pipe(
  Effect.provide([Canvas.layer, Input.layer(DefaultKeys, PadKeys)]), Effect.scoped
)
