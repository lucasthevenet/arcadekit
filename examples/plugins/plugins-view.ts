import { Effect } from "effect"
import { festival, Height, Wind } from "./plugins.ts"

const output = document.querySelector("output")!
const status = document.querySelector("div")!
const wind = document.querySelector<HTMLButtonElement>("#wind")!
const load = document.querySelector<HTMLButtonElement>("#load")!
const kite = document.querySelector("#kite")!, line = document.querySelector("#line")!
for (let i = 0; i < 180; i++) {
  const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle")
  dot.setAttribute("cx", String((i * 2437) % 820))
  dot.setAttribute("cy", String(309 + (i * 173) % 79))
  dot.setAttribute("r", String(i % 4 + 1))
  dot.setAttribute("fill", i % 3 ? "#ed7252" : "#ffe09b")
  document.querySelector("#flowers")!.append(dot)
}
let strong = false, current = festival(1), state = current.scene.initial({})
let saved = "", build = ""
wind.onclick = () => {
  strong = !strong
  wind.textContent = strong ? "Gentler wind" : "Stronger wind"
  current = festival(strong ? 4 : 1)
  state = current.scene.initial({})
  status.textContent = current.plan.manifest.map(p => p.id + " v" + p.version).join(" → ")
}
document.querySelector<HTMLButtonElement>("#save")!.onclick = () => {
  saved = current.scene.checkpoint(state)
  build = current.plan.build
  load.disabled = false
  status.textContent = "Saved at tick " + state.tick
}
load.onclick = () => {
  if (build !== current.plan.build) {
    status.textContent = "Wind configuration changed. Switch back to restore."
    return
  }
  state = Effect.runSync(current.scene.restore(saved))
  status.textContent = "Restored tick " + state.tick
}
let last = 0
function loop(now: number) {
  last = Math.max(last, now - 80)
  while (now - last >= 1000 / 60) {
    state = current.scene.step(state).state
    last += 1000 / 60
  }
  const x = 536 + state.world.resource(Wind) * 16, y = state.world.resource(Height)
  kite.setAttribute("transform", `translate(${x} ${y}) rotate(${(x - 510) * .32})`)
  line.setAttribute("d", `M280 380 Q300 315 ${x} ${y}`)
  output.value = (strong ? "Strong" : "Gentle") + " · " + current.plan.build.slice(0, 8)
  requestAnimationFrame(loop)
}
requestAnimationFrame(loop)
