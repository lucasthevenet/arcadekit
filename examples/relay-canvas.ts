import { BrowserHost, Canvas } from "arcadekit/browser"
import { Boost, Race } from "./race.ts"
import { Continue, Lobby, Pause, PauseRun, Results, WindRelay, ReturnHome, Start } from "./relay.ts"

const LobbyView = Canvas.scene(Lobby).make({
  view: h => [
    h.rect("surface", { x: 0, y: 0, width: 480, height: 160, fill: "#102a43" }),
    h.text("title", { x: 24, y: 64, font: "bold 32px sans-serif", fill: "#fff", value: "Wind Relay" }),
    h.text("start", { x: 24, y: 118, font: "16px sans-serif", fill: "#7cedcf", value: "Enter to run" })
  ]
})

const RaceView = Canvas.scene(Race).make({
  onPress: { Space: new Boost() },
  view: (h, f) => [
    h.rect("surface", { x: 0, y: 0, width: 480, height: 160, fill: "#102a43" }),
    h.rect("track", { x: 24, y: 78, width: 432, height: 4, fill: "#527692" }),
    h.circle("runner", { x: 24 + f.lerp(m => m.distance) * 4.32, y: 80, radius: 9, fill: "#7cedcf" }),
    h.text("boost", { x: 24, y: 40, font: "bold 16px sans-serif", fill: "#fff",
      value: `Space to boost  ·  ${f.model.charges} left` }),
    h.text("pause", { x: 24, y: 132, font: "14px sans-serif", fill: "#c1d6e8", value: "P to pause" })
  ]
})

const PauseView = Canvas.scene(Pause).make({
  view: h => [
    h.rect("dim", { x: 0, y: 0, width: 480, height: 160, fill: "#071c2bdb" }),
    h.text("resume", { x: 24, y: 87, font: "bold 23px sans-serif", fill: "#fff", value: "Paused  ·  Enter to resume" })
  ]
})

const ResultsView = Canvas.scene(Results).make({
  view: (h, f) => [
    h.rect("surface", { x: 0, y: 0, width: 480, height: 160, fill: "#102a43" }),
    h.text("time", { x: 24, y: 64, font: "bold 32px sans-serif", fill: "#7cedcf",
      value: `Finished in ${f.props.ticks} ticks` }),
    h.text("return", { x: 24, y: 118, font: "16px sans-serif", fill: "#fff", value: "Enter to return" })
  ]
})

export const RelayScreen = Canvas.scene(WindRelay).make({
  size: [480, 160],
  view: h => [
    h.children.lobby(LobbyView, { onPress: { Enter: new Start({ runId: "practice" }) } }),
    h.children.race(RaceView, { onPress: { KeyP: new PauseRun() } }),
    h.children.pause(PauseView, { onPress: { Enter: new Continue() } }),
    h.children.results(ResultsView, { onPress: { Enter: new ReturnHome() } })
  ]
})

/** Run with Effect.runFork(play(canvas)). Interrupt the fiber to unmount. */
export function play(canvas: HTMLCanvasElement) {
  return BrowserHost.run(RelayScreen, {}, canvas)
}
