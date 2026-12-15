import { Tick } from "arcadekit"
import { Crossing } from "./timeline.ts"

const c = document.querySelector("canvas")!.getContext("2d")!
c.scale(2, 2)
const get = (id: string) => document.getElementById(id)!
const seek = get("seek") as HTMLInputElement
const driver = Tick.driver(Tick.fixed(60))
let state = Crossing.initial()
seek.max = String(Crossing.duration)
function path(fill: string, d: string) {
  c.fillStyle = fill
  c.fill(new Path2D(d))
}
function disc(x: number, y: number, r: number, fill: string) {
  c.beginPath()
  c.arc(x, y, r, 0, Math.PI * 2)
  c.fillStyle = fill
  c.fill()
}
function draw(alpha: number) {
  const t = Crossing.sample(state, alpha)
  const time = state.tick + (state.status === "Running" ? alpha : 0)
  const gradient = c.createLinearGradient(0, 0, 0, 290)
  gradient.addColorStop(0, "#c66e82")
  gradient.addColorStop(1, "#ffcb88")
  c.fillStyle = gradient
  c.fillRect(0, 0, 900, 440)
  c.globalAlpha = t.night
  c.fillStyle = "#142343"
  c.fillRect(0, 0, 900, 440)
  for (let i = 0; i < 90; i++) disc(i * 263 % 900, (i * i * 61 + 9) % 202, i % 3 * .52 + .55, "#fff7d0")
  c.globalAlpha = 1
  disc(210, 137 + t.night * 200, 59, "#fff1bd")
  const y = 317 - t.moon * 215
  disc(612, y, 78, "#fefac018")
  disc(612, y, 59, "#fefac028")
  disc(612, y, 43, "#fff0c8")
  path("#56517a","M0 179L131 80L235 193L392 96L630 242L768 124L900 212V294H0Z")
  path("#353858","M0 92L207 246L317 166L445 226L540 164L690 227L861 107L900 144V304H0Z")
  path("#192944","M0 148Q360 320 564 253T900 169V300H0Z")
  c.fillStyle = "#47738a"
  c.fillRect(0, 285, 900, 155)
  c.globalAlpha = t.night
  c.fillStyle = "#0b3551"
  c.fillRect(0, 285, 900, 155)
  for (let i = 0; i < 26; i++) {
    const w = 4 + i * 3.7
    c.fillStyle = i % 2 ? "#ffe4ad90" : "#e5ecf444"
    c.fillRect(612 - w / 2 + 16 * Math.cos(i * 13 + time * .05), 293 + 6 * i, w, 3)
  }
  c.globalAlpha = 1
  c.fillStyle = "#aeeef73d"
  for (let i = 0; i < 78; i++) c.fillRect(i * 127 % 890 + 9 * Math.sin(i + time * .04), 290 + i * 29 % 145, 12 + i % 31, 2)
  for (let i = 0; i < 5; i++) {
    c.save()
    c.translate(696 + i * 47, 286)
    const h = 26 + i * 7 % 22
    c.fillStyle = "#142036"
    c.fillRect(-20, -h, 40, h)
    path("#6a3850", `M-26 ${-h}L0 ${-h-21}L26 ${-h}Z`)
    c.globalAlpha = t.lights
    for (const j of [-12, 4]) {
      c.fillStyle = "#ffdb81"
      c.fillRect(j, -h+8, 8, 12)
      c.fillStyle = "#ffdc8044"
      c.fillRect(j-2, 7, 8, 28)
    }
    c.restore()
  }
  c.save()
  c.translate(t.x, 341 + t.y + 3 * Math.sin(time / 13))
  c.rotate(.03 * Math.sin(time / 20))
  path("#0a1f36","M-92-6L96-6L70 26H-60Z")
  path("#e56246","M-91-7H95L88 2H-82Z")
  c.fillStyle = "#221f38"
  c.fillRect(-4, -148, 6, 145)
  path("#f35f53","M0-146L42-134L0-124Z")
  c.scale(.04 + .96 * t.sail, 1)
  path("#fff5d8","M-10-134Q-80-80-76-16H-10Z")
  path("#edb989","M8-123L79-19H8Z")
  c.restore()
  seek.value = String(state.tick)
  get("time").textContent = (time / 60).toFixed(1) + " / " + (Crossing.duration / 60).toFixed(1) + " s"
  get("toggle").textContent = state.status === "Paused" ? "Resume" : state.status === "Running" ? "Pause" : "Play"
  get("skip").toggleAttribute("disabled", state.status === "Finished")
}
function apply(change: ReturnType<typeof Crossing.advance>) {
  state = change.state
  for (const cue of change.cues) get("cue").textContent = cue
}
function reset() { state = Crossing.initial(); driver.reset(); get("cue").textContent = "Departure" }
get("toggle").onclick = () => {
  if (state.status === "Finished") return reset()
  state = state.status === "Running" ? Crossing.pause(state) : Crossing.resume(state)
  driver.reset()
}
get("reset").onclick = reset
get("skip").onclick = () => apply(Crossing.skip(state))
seek.oninput = () => {
  state = Crossing.pause(Crossing.seek(state, seek.valueAsNumber))
  get("cue").textContent = "Preview"
}
function frame(now: number) {
  const { steps, alpha } = driver.advance(now)
  if (steps && state.status === "Running") apply(Crossing.advance(state, steps))
  draw(alpha)
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
