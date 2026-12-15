import { BrowserHost } from "arcadekit/browser"
import { Three } from "@arcadekit/three"
import { Effect } from "effect"
import { glow, Mill, hill, detail } from "./lighting.ts"

const canvas = document.querySelector("canvas")!
const output = document.querySelector("output")!
const button = document.querySelector("button")!
const distance = document.querySelector("input")!
let night = false
button.onclick = () => {
  night = !night
  button.textContent = night ? "Sunrise" : "Sunset"
}
const screen = Three.configure({
  graph: glow, shadows: true, preserveDrawingBuffer: true,
  beforeRender(_scene, _camera, renderer) {
    renderer.setClearColor(night ? 0x111834 : 0x87c4d9)
    const text = (night ? "Night" : "Day") + " · " + detail(+distance.value) + " detail"
    if (text !== output.value) output.value = text
  }
}).scene(Mill).make({
  size: [768, 432],
  view: (h, frame) => hill(h, frame.lerp(m => m.angle), night, +distance.value)
})
Effect.runPromise(BrowserHost.run(screen, {}, canvas)).catch(error => {
  output.value = "WebGL 2 unavailable"
  console.error(error)
})
