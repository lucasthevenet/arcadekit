import { BrowserHost, Canvas } from "arcadekit/browser"
import { Boost, Race } from "./legacy-race.ts"
import { Continue, Lobby, Pause, PauseRun, Results, WindRelay, ReturnHome, Start } from "./legacy-relay.ts"

const LobbyView = Canvas.scene(Lobby).make({
  view: h => [
    h.text("title", { x: 24, y: 64, font: "bold 32px sans-serif", fill: "#fff", value: "Wind Relay" }),
    h.text("start", { x: 24, y: 118, font: "16px sans-serif", fill: "#7cedcf", value: "Enter to run" })
  ]
})

const RaceView = Canvas.scene(Race).make({
  profiles: [{ name: "Controls", onPress: { Space: new Boost() } }],
  view: (h, model) => [
    h.rect("track", { x: 24, y: 78, width: 432, height: 4, fill: "#527692" }),
    h.circle("runner", { x: 24 + h.lerp(m => m.distance) * 4.32, y: 80, radius: 9, fill: "#7cedcf" }),
    h.text("boost", { x: 24, y: 40, font: "bold 16px sans-serif", fill: "#fff",
      value: `Space to boost  ·  ${model.charges} left` })
  ]
})

const PauseView = Canvas.scene(Pause).make({
  view: h => [
    h.rect("dim", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#071c2bdb" }),
    h.text("resume", { x: 24, y: 87, font: "bold 23px sans-serif", fill: "#fff", value: "Paused  ·  Enter to resume" })
  ]
})

const ResultsView = Canvas.scene(Results).make({
  view: h => [
    h.text("time", { x: 24, y: 64, font: "bold 32px sans-serif", fill: "#7cedcf",
      value: `Finished in ${h.props.ticks} ticks` }),
    h.text("return", { x: 24, y: 118, font: "16px sans-serif", fill: "#fff", value: "Enter to return" })
  ]
})

export const RelayScreen = Canvas.scene(WindRelay).make({
  size: [480, 160],
  view: (h, model) => [
    h.rect("surface", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#102a43" }),
    h.children.lobby(LobbyView, { profiles: [{ name: "Shortcuts", onPress: { Enter: new Start({ runId: "practice" }) } }] }),
    h.children.race(RaceView, { profiles: [{ name: "Race", onPress: { Space: new Boost(), KeyP: new PauseRun() } }] }),
    model._tag === "Racing" && !model.paused ? h.text("pause", {
      x: 24, y: 132, font: "14px sans-serif", fill: "#c1d6e8", value: "P to pause"
    }) : null,
    h.children.pause(PauseView, { profiles: [{ name: "Shortcuts", onPress: { Enter: new Continue() } }] }),
    h.children.results(ResultsView, { profiles: [{ name: "Shortcuts", onPress: { Enter: new ReturnHome() } }] })
  ]
})

/** Run with Effect.runFork(play(canvas)). Interrupt the fiber to unmount. */
export function play(canvas: HTMLCanvasElement) {
  return BrowserHost.run(RelayScreen, {}, canvas)
}
