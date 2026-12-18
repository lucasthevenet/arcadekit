import { Effect, Exit, Scope } from "effect"
import { Tick } from "arcadekit"
import { Flight, finish, flightChecks, gates, hz, openFlight, type Mode } from "./testing.ts"
import { course } from "./testing-art.ts"

const element = (id: string) => document.getElementById(id)!
const canvas = document.querySelector("canvas")!
const draw = course(canvas)
const fly = element("fly") as HTMLButtonElement
const check = element("check") as HTMLButtonElement
const profile = element("link") as HTMLSelectElement
const tight = element("tight") as HTMLInputElement
const summary = element("summary")
const report = document.querySelector("aside")!
const clock = Tick.driver(Flight.spec.clock)
const tally = gates.map(() => element("tally").appendChild(document.createElement("i")))
const mode = () => profile.value as Mode
function launch() {
  const scope = Scope.makeUnsafe()
  const flight = Effect.runSync(openFlight(mode()).pipe(Scope.provide(scope)))
  return { flight, close: () => Effect.runSync(Scope.close(scope, Exit.void)) }
}
let run = launch()
let auto = true, pressed = false, pointer: number | undefined, frame = 0
const finished = () => run.flight.state.tick === finish
function restart(demo: boolean) {
  run.close()
  run = launch()
  auto = demo
  clock.reset()
  element("finish").hidden = true
  element("status").textContent = auto ? "Autopilot" : "Flying"
  element("status").dataset.mode = auto ? "demo" : "pilot"
  element("score").textContent = "0"
  tally.forEach(item => { item.className = "" })
}

function update(now: number) {
  const { steps, alpha } = clock.advance(now)
  const { flight } = run
  for (let i = 0; i < steps && !finished(); i++) {
    const previous = flight.state.model
    const { model, tick } = Effect.runSync(flight.step(auto ? "auto" : pressed || pointer !== undefined))
    if (model.passed !== previous.passed) {
      tally[previous.passed]!.className = model.score > previous.score ? "hit" : "miss"
      element("score").textContent = String(model.score)
    }
    const ms = Math.round((tick - flight.echo.tick) * 1000 / hz)
    element("lag").textContent = ms + " ms"
    if (finished() && !auto) {
      element("finish").hidden = false
      element("result").textContent = `${model.score} of ${gates.length} hoops`
      element("status").textContent = "Finish"
    }
  }
  draw(flight.state, flight.echo, finished() ? 0 : alpha)
  if (auto && finished()) restart(true)
  frame = requestAnimationFrame(update)
}

function choose() {
  const climb = pressed || pointer !== undefined
  if (climb && (auto || finished())) restart(false)
  fly.setAttribute("aria-pressed", String(climb))
}
for (const control of [canvas, fly]) {
  control.onpointerdown = event => {
    if (pointer !== undefined) return
    control.setPointerCapture(event.pointerId)
    pointer = event.pointerId
    choose()
  }
  control.onlostpointercapture = event => {
    if (event.pointerId === pointer) {
      pointer = undefined
      choose()
    }
  }
}
window.onkeydown = event => {
  if (event.metaKey || event.altKey || event.ctrlKey || event.repeat) return
  if (event.code === "KeyR") restart(true)
  if (event.code !== "Space" || event.target instanceof HTMLInputElement ||
    event.target instanceof HTMLSelectElement || event.target instanceof HTMLButtonElement && event.target !== fly) return
  event.preventDefault()
  pressed = true
  choose()
}
window.onkeyup = event => {
  if (event.code === "Space") {
    pressed = false
    choose()
  }
}
window.onblur = () => { pressed = false; pointer = undefined; choose() }
element("reset").onclick = profile.onchange = () => {
  restart(true)
  canvas.focus({ preventScroll: true })
}
check.onclick = async () => {
  check.disabled = tight.disabled = profile.disabled = true
  report.dataset.result = "running"
  summary.textContent = "Running generated flights…"
  try {
    const result = await Effect.runPromise(flightChecks(mode(), tight.checked))
    summary.textContent = result.text
    report.dataset.result = result.ok ? "passed" : "found"
    if (result.ok) delete report.dataset.replay
    else report.dataset.replay = result.replay
  } catch (error) {
    report.dataset.result = "error"
    summary.textContent = String(error)
  } finally {
    check.disabled = tight.disabled = profile.disabled = false
  }
}
frame = requestAnimationFrame(update)
window.addEventListener("pagehide", () => {
  cancelAnimationFrame(frame)
  run.close()
})
