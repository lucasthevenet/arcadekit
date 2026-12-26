import { Effect } from "effect"
import { Canvas, Browser } from "arcadekit/browser"
import { Pad, Race } from "../race/race.ts"
import { Keys, Lobby, PauseMenu, Racing, Results, WindRelay } from "./relay.ts"

const LobbyView = Canvas.node(Lobby, h => [
  h.text("title", { x: 24, y: 64, font: "bold 32px sans-serif", fill: "#fff", value: "Wind Relay" }),
  h.text("start", { x: 24, y: 118, font: "16px sans-serif", fill: "#7cedcf", value: "Enter to run" })
])

const RaceView = Canvas.node(Race, Effect.fnUntraced(function*(h, race) {
  const { charges } = yield* race.now
  const distance = h.lerp(race => Effect.map(race.now, now => now.distance))
  return [
    h.text("boost", { x: 24, y: 40, font: "bold 16px sans-serif", fill: "#fff", value: `Space to boost  ·  ${charges} left` }),
    h.rect("track", { x: 24, y: 78, width: 432, height: 4, fill: "#527692" }),
    h.circle("runner", { x: 24 + distance * 4.32, y: 80, radius: 9, fill: "#7cedcf" }),
    h.text("pause", { x: 24, y: 132, font: "14px sans-serif", fill: "#c1d6e8", value: "P to pause" })
  ]
}))

const RacingView = Canvas.node(Racing, (h, { match }) => h.session(match, RaceView))

const PauseView = Canvas.node(PauseMenu, h => [
  h.rect("dim", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#071c2bdb" }),
  h.text("resume", { x: 24, y: 87, font: "bold 23px sans-serif", fill: "#fff", value: "Paused  ·  Enter to resume" })
])

const ResultsView = Canvas.node(Results, (h, { ticks }) => [
  h.text("time", { x: 24, y: 64, font: "bold 32px sans-serif", fill: "#7cedcf", value: `Finished in ${ticks} ticks` }),
  h.text("return", { x: 24, y: 118, font: "16px sans-serif", fill: "#fff", value: "Enter to return" })
])

// A race draws before what is below it, so its pause menu dims it.
export const RelayScreen = Canvas.node(WindRelay, { size: [480, 160] }, h => [
  h.rect("surface", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#102a43" }),
  ...h.nodes(LobbyView, RacingView, PauseView, ResultsView)
])

/** Run with Effect.runFork(play(element)). Interrupt the fiber to unmount. */
export const play = (element: Element) =>
  Effect.scoped(Browser.run(RelayScreen, element, { actions: [Keys, Pad] }))
