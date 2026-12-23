import { Effect } from "effect"
import { Canvas, Browser } from "arcadekit/browser"
import { Pad, RaceLogic } from "../race/race.ts"
import { Keys, LobbyLogic, PauseMenuLogic, ResultsLogic, WindRelayLogic } from "./relay.ts"

const LobbyView = Canvas.scene(LobbyLogic).make({
  view: h => [
    h.text("title", { x: 24, y: 64, font: "bold 32px sans-serif", fill: "#fff", value: "Wind Relay" }),
    h.text("start", { x: 24, y: 118, font: "16px sans-serif", fill: "#7cedcf", value: "Enter to run" })
  ]
})

const RaceView = Canvas.scene(RaceLogic).make({
  view: (h, { charges }) => [
    h.text("boost", { x: 24, y: 40, font: "bold 16px sans-serif", fill: "#fff", value: `Space to boost  ·  ${charges} left` }),
    h.rect("track", { x: 24, y: 78, width: 432, height: 4, fill: "#527692" }),
    h.circle("runner", { x: 24 + h.lerp(m => m.distance) * 4.32, y: 80, radius: 9, fill: "#7cedcf" }),
    h.text("pause", { x: 24, y: 132, font: "14px sans-serif", fill: "#c1d6e8", value: "P to pause" })
  ]
})

const PauseView = Canvas.scene(PauseMenuLogic).make({
  view: h => [
    h.rect("dim", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#071c2bdb" }),
    h.text("resume", { x: 24, y: 87, font: "bold 23px sans-serif", fill: "#fff", value: "Paused  ·  Enter to resume" })
  ]
})

const ResultsView = Canvas.scene(ResultsLogic).make({
  view: h => [
    h.text("time", { x: 24, y: 64, font: "bold 32px sans-serif", fill: "#7cedcf",
      value: `Finished in ${h.props.ticks} ticks` }),
    h.text("return", { x: 24, y: 118, font: "16px sans-serif", fill: "#fff", value: "Enter to return" })
  ]
})

export const RelayScreen = Canvas.scene(WindRelayLogic).make({
  size: [480, 160],
  view: h => [
    h.rect("surface", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#102a43" }),
    h.children.lobby(LobbyView),
    h.children.race(RaceView),
    h.children.pause(PauseView),
    h.children.results(ResultsView)
  ]
})

/** Run with Effect.runFork(play(element)). Interrupt the fiber to unmount. */
export const play = (element: Element) =>
  Effect.scoped(Browser.run(RelayScreen, element, { actions: [Keys, Pad] }))
