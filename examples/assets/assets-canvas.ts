import { Effect } from "effect"
import { Asset } from "arcadekit/assets"
import { BrowserHost, Canvas } from "arcadekit/browser"
import { Art, Circuit, Restart } from "./assets.ts"

export const screen = Canvas.scene(Circuit).withAssets({ car: Art.car }).make({
  size: [480, 160],
  profiles: [{ name: "Controls", onPress: { Space: new Restart() } }],
  view(h, model) {
    const { name, finish } = h.prepared.course
    const done = model.x === finish
    return [
      h.rect("sky", { x: 0, y: 0, width: 480, height: 160, fill: "#102940" }),
      h.text("name", { x: 16, y: 31, font: "bold 20px sans-serif", fill: "#fff7df", value: name }),
      h.rect("track", { x: 0, y: 54, width: 480, height: 60, fill: "#294567" }),
      h.rect("line", { x: finish, y: 54, width: 5, height: 60, fill: "#68ebe2" }),
      h.image("car", { image: h.assets.car, x: h.lerp(m => m.x), y: 68, width: 48, height: 32 }),
      h.text("status", { x: 16, y: 141, font: "16px sans-serif", fill: "#68ebe2",
        value: done ? "Finished! Press Space to race again" : "Go!" })
    ]
  }
})

/** Mount on localhost or HTTPS so Web Crypto can verify the course. */
export const play = (canvas: HTMLCanvasElement) =>
  BrowserHost.run(screen, {}, canvas).pipe(Effect.provide(Asset.layer()))
