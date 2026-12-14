import { Scene } from "arcadekit"
import { BrowserHost, Canvas } from "arcadekit/browser"
import { Boost } from "./race.ts"
import { Continue, Pause, Relay, ReturnHome, Start } from "./relay.ts"

export const RelayScreen = Canvas.game(Relay).make({
  size: [480, 160],
  views: {
    Lobby: {
      onPress: { Enter: new Start({ runId: "practice" }) },
      view: h => [
        h.rect("surface", { x: 0, y: 0, width: 480, height: 160, fill: "#102a43" }),
        h.text("title", { x: 24, y: 64, font: "bold 32px sans-serif", fill: "#fff", value: "Wind Relay" }),
        h.text("start", { x: 24, y: 118, font: "16px sans-serif", fill: "#7cedcf", value: "Enter to run" })
      ]
    },
    Race: {
      onPress: { Space: new Boost() },
      onTransition: { KeyP: Scene.push(Pause, {}) },
      view: (h, f) => [
        h.rect("surface", { x: 0, y: 0, width: 480, height: 160, fill: "#102a43" }),
        h.rect("track", { x: 24, y: 78, width: 432, height: 4, fill: "#527692" }),
        h.circle("runner", { x: 24 + f.lerp(m => m.distance) * 4.32, y: 80, radius: 9, fill: "#7cedcf" }),
        h.text("boost", { x: 24, y: 40, font: "bold 16px sans-serif", fill: "#fff",
          value: `Space to boost  ·  ${f.model.charges} left` }),
        h.text("pause", { x: 24, y: 132, font: "14px sans-serif", fill: "#c1d6e8", value: "P to pause" })
      ]
    },
    Pause: {
      onPress: { Enter: new Continue() },
      view: h => [
        h.rect("dim", { x: 0, y: 0, width: 480, height: 160, fill: "#071c2bdb" }),
        h.text("resume", { x: 24, y: 87, font: "bold 23px sans-serif", fill: "#fff", value: "Paused  ·  Enter to resume" })
      ]
    },
    Results: {
      onPress: { Enter: new ReturnHome() },
      view: (h, f) => [
        h.rect("surface", { x: 0, y: 0, width: 480, height: 160, fill: "#102a43" }),
        h.text("time", { x: 24, y: 64, font: "bold 32px sans-serif", fill: "#7cedcf",
          value: `Finished in ${f.props.ticks} ticks` }),
        h.text("return", { x: 24, y: 118, font: "16px sans-serif", fill: "#fff", value: "Enter to return" })
      ]
    }
  }
})

/** Run with Effect.runFork(play(canvas)). Interrupt the fiber to unmount. */
export function play(canvas: HTMLCanvasElement) {
  return BrowserHost.run(RelayScreen, {}, canvas)
}
