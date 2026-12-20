import { Effect, Layer } from "effect"
import { Asset } from "arcadekit/assets"
import { BrowserHost, Canvas, WebAudio } from "arcadekit/browser"
import { Ui } from "arcadekit/ui"
import { Practice, Restart } from "./cues.ts"
import { Hud } from "./hud.ts"
import { Boost, Race } from "../race/race.ts"

const Track = Canvas.scene(Race).make({
  profiles: [{ name: "Controls", onPress: { Space: new Boost() } }],
  view: h => [
    h.rect("track", { x: 24, y: 68, width: 432, height: 4, fill: "#527692" }),
    h.rect("finish", { x: 454, y: 56, width: 4, height: 28, fill: "#ffd16b" }),
    h.circle("runner", { x: 24 + h.lerp(m => m.distance) * 4.32, y: 70, radius: 9, fill: "#7cedcf" })
  ]
})

const screen = Canvas.scene(Practice).make({
  size: [480, 136],
  view: h => [
    h.rect("surface", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#102a43" }),
    h.text("title", { x: 24, y: 35, font: "bold 21px system-ui", fill: "#fff", value: "Wind Relay" }),
    h.children.race(Track, { profiles: [{ name: "Race", onPress: { Space: new Boost(), KeyR: new Restart() } }] }),
    h.text("keys", { x: 24, y: 114, font: "14px system-ui", fill: "#c1d6e8",
      value: "Focus track · Space to boost · R to restart" })
  ]
})

/** The game and HUD own separate elements. Interrupt the running fiber to release both. */
export function play(canvas: HTMLCanvasElement, panel: HTMLElement) {
  return Effect.scoped(Effect.gen(function*() {
    yield* WebAudio.unlockOn(canvas.ownerDocument)
    const game = yield* BrowserHost.mountEffect(screen, { runId: "practice" }, canvas)
    const hud = yield* Ui.mount(game, Hud, panel)
    yield* Effect.raceFirst(game.awaitExit, hud.awaitExit)
  })).pipe(Effect.provide(Layer.merge(Asset.layer(), WebAudio.layer())))
}
