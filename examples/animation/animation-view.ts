import { Effect } from "effect"
import { Session, Tick } from "arcadekit"
import { clock, deliveries, end, flight, Jump, Pip, Post, PostLogic, sheet } from "./animation.ts"

/** The ledge is hand-drawn SVG, so the page drives the session itself and draws between its ticks. */
const el = (id: string) => document.getElementById(id)!
const driver = Tick.driver(clock)
let game = Session.run(Session.local(PostLogic), { dt: clock.dt })
let queued = false
let started = false
const layers = Array.from(document.querySelectorAll<SVGSVGElement>(".pose"))
function draw(alpha: number) {
  const tick = game.state.tick
  const model = game.model(Post)
  if (model === undefined) return
  const active = started && tick < end
  const poses = Pip.sample(model.pip, alpha)
  layers.forEach((layer, i) => {
    const pose = poses[i]
    layer.style.opacity = String(pose?.weight ?? 0)
    if (pose) layer.setAttribute("viewBox", sheet.frame(pose.frame).join(" "))
  })
  const current = Math.floor(tick / flight)
  const caught = Math.floor(model.last / flight) === current
  el("mail").style.opacity = active && !caught ? "1" : "0"
  el("mail").setAttribute("transform", `translate(${750 - (tick % flight + alpha) * 10} 118)`)
  el("zone").classList.toggle("ready", active && !caught && Math.abs(tick % flight - 26) <= 7)
  el("bonus").style.opacity = model.last > 0 && tick - model.last < 18 ? "1" : "0"
  el("info").textContent = tick === end ? "Delivered " + model.score + " of " + deliveries + " letters" :
    "Mailbag   " + model.score + " / " + deliveries
  el("go").textContent = !started ? "Start" : active ? "Flap" : "Play again"
}
function act() {
  if (started && game.state.tick < end) queued = true
  else {
    // A session is the whole run, so playing again opens a new one.
    game = Session.run(Session.local(PostLogic), { dt: clock.dt })
    driver.reset()
    started = true
  }
}
el("go").onclick = el("stage").onclick = act
window.addEventListener("keydown", e => {
  if (e.code !== "Space" || e.ctrlKey || e.metaKey) return
  e.preventDefault()
  if (!e.repeat) act()
})
function frame(now: number) {
  const { steps, alpha } = driver.advance(now)
  if (started) for (let i = 0; i < steps && game.state.tick < end; i++) {
    if (queued) game.send("0", Post.name, new Jump())
    Effect.runSync(game.tick())
    queued = false
  }
  draw(alpha)
  requestAnimationFrame(frame)
}
draw(0)
requestAnimationFrame(frame)
