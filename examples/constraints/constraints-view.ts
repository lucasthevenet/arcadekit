import { Effect, Fiber } from "effect"
import { Tick } from "arcadekit"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { bellWalk, pin, view } from "./constraints.ts"

const get = (id: string) => document.getElementById(id)!
const play = Effect.gen(function*() {
  const scene = yield* bellWalk
  const driver = Tick.driver(scene.spec.clock)
  const start = scene.initial({})
  let state = start
  const controller = new AbortController()
  const { signal } = controller
  const held = new Set<string>()
  const left = () => held.has("ArrowLeft") || held.has("KeyA") || held.has("left")
  const right = () => held.has("ArrowRight") || held.has("KeyD") || held.has("right")
  const reset = () => { state = start; driver.reset(); held.clear() }
  for (const id of ["left", "right"]) {
    const b = get(id)
    b.addEventListener("pointerdown", e => { b.setPointerCapture(e.pointerId); held.add(id) }, { signal })
    b.addEventListener("lostpointercapture", () => held.delete(id), { signal })
  }
  get("reset").addEventListener("click", reset, { signal })
  window.addEventListener("keydown", e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (e.code === "KeyR") reset()
    if (["KeyA", "KeyD", "ArrowLeft", "ArrowRight"].includes(e.code)) {
      e.preventDefault()
      held.add(e.code)
    }
  }, { signal })
  window.addEventListener("keyup", e => held.delete(e.code), { signal })
  window.addEventListener("blur", () => { held.clear(); driver.reset() }, { signal })

  let raf = 0
  function draw(now: number) {
    const { steps } = driver.advance(now)
    const walk = Number(right()) - Number(left())
    for (let i = 0; i < steps; i++) state = scene.step(state, { input: { walk } }).state
    const rows = state.world.rows(view)
    const hero = rows.find(row => row.body.kind === "kinematic")!.pose
    const bell = rows.find(row => row.body.kind === "dynamic")!.pose
    const x = 100 * hero.x, y = 410 - 100 * hero.y
    get("hero").setAttribute("transform", `translate(${x} ${y}) scale(${walk < 0 ? -1 : 1} 1)`)
    get("bell").setAttribute("transform", `rotate(${-bell.angle * 180 / Math.PI} ${100 * pin.x} ${410 - 100 * pin.y})`)
    get("hero").classList.toggle("stride", !!walk && state.tick % 20 < 10)
    get("rings").textContent = String(state.model)
    get("note").textContent = state.model ? "Bell rung! Walk back to catch its return swing." : "Climb both steps and ring the bell."
    raf = requestAnimationFrame(draw)
  }
  yield* Effect.addFinalizer(() => Effect.sync(() => { controller.abort(); cancelAnimationFrame(raf) }))
  raf = requestAnimationFrame(draw)
  return yield* Effect.never
}).pipe(Effect.provide(Rapier2D.layer({ events: true, substeps: 2 })))
const fiber = Effect.runFork(Effect.scoped(play))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
