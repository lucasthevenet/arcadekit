import { Tick } from "arcadekit"
import { Catch, Paint, Starfall, period, rounds } from "./timers.ts"

const get = (id: string) => document.getElementById(id)!
const tiles = Array.from(document.querySelectorAll<HTMLButtonElement>(".tile"))
const driver = Tick.driver(Starfall.spec.clock)
let state = Starfall.initial({})
let running = false
const messages: Array<Catch | Paint> = []
function render() {
  const m = state.model
  get("score").textContent = String(m.score)
  get("round").textContent = m.round + " / " + rounds
  get("meter").style.width = (1 - state.tick % period / period) * 100 + "%"
  document.body.dataset.sky = String(m.sky)
  tiles.forEach((b, i) => {
    b.classList.toggle("lit", m.star === i)
    b.disabled = !running
    b.setAttribute("aria-label", (i === m.star ? "Star" : "Sky") + " " + (i + 1))
  })
  get("veil").hidden = running
  get("title").textContent = m.finished ? m.score + " of " + rounds + " stars" : state.tick ? "Paused" : "Catch the stars"
  get("go").textContent = m.finished ? "Play again" : state.tick ? "Resume" : "Start"
  get("pause").toggleAttribute("disabled", !running)
  get("sky").toggleAttribute("disabled", !running)
}
function frame(now: number) {
  if (running) {
    const { steps } = driver.advance(now)
    for (let i = 0; i < steps && running; i++) {
      state = Starfall.step(state, { messages: messages.splice(0).map(Starfall.local) }).state
      if (state.model.finished) running = false
    }
    if (steps) render()
  }
  requestAnimationFrame(frame)
}
function pause() {
  if (!running) return
  running = false
  messages.length = 0
  render()
}
get("go").onclick = () => {
  if (state.model.finished) state = Starfall.initial({})
  driver.reset()
  running = true
  render()
}
get("pause").onclick = pause
get("sky").onclick = () => messages.push(new Paint())
tiles.forEach((b, cell) => { b.onclick = () => messages.push(new Catch({ cell })) })
document.addEventListener("visibilitychange", () => { if (document.hidden) pause() })
window.addEventListener("keydown", e => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.code === "Escape") pause()
  const i = "qwerasdfzxcv".indexOf(e.key.toLowerCase())
  if (running && i >= 0) tiles[i]!.click()
})
render()
requestAnimationFrame(frame)
