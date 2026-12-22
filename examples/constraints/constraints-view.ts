/** A page that draws its own SVG: it samples the devices, ticks the session and reads the commit after each frame. */
import { Effect, Fiber } from "effect"
import { Actions, Session, Tick } from "arcadekit"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { bellWalk, Hike, pin, view } from "./constraints.ts"

const get = (id: string) => document.getElementById(id)!
const play = Effect.gen(function*() {
  const { BellWalk, BellWalkLogic } = yield* bellWalk
  const open = () => Session.run(Session.local(BellWalkLogic))
  const driver = Tick.driver(Tick.fixed(60))
  const devices = Actions.sampler({ actions: [Hike] })
  let session = open()
  const controller = new AbortController()
  const { signal } = controller
  const release = () => { devices.clear(); driver.reset() }
  const reset = () => { session = open(); release() }
  // The two buttons stand in for the keys, so the rules read one action whichever the player uses.
  for (const [id, code] of [["left", "ArrowLeft"], ["right", "ArrowRight"]] as const) {
    const button = get(id)
    button.addEventListener("pointerdown", e => {
      button.setPointerCapture(e.pointerId)
      devices.key(code, true)
    }, { signal })
    button.addEventListener("lostpointercapture", () => devices.key(code, false), { signal })
  }
  get("reset").addEventListener("click", reset, { signal })
  window.addEventListener("keydown", e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (e.code === "KeyR") reset()
    if (["KeyA", "KeyD", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault()
    devices.key(e.code, true)
  }, { signal })
  window.addEventListener("keyup", e => devices.key(e.code, false), { signal })
  window.addEventListener("blur", release, { signal })

  let walk = 0
  const loop = Effect.gen(function*() {
    const { steps } = driver.advance(yield* frame)
    for (let i = 0; i < steps; i++) {
      const sampled = devices.sample()
      walk = Actions.read(sampled, Hike.walk)
      yield* session.tick({ 0: sampled })
    }
    const rows = session.world(BellWalk)!.rows(view)
    const { rings } = session.model(BellWalk)!
    const hero = rows.find(row => row.body.kind === "kinematic")!.pose
    const bell = rows.find(row => row.body.kind === "dynamic")!.pose
    const x = 100 * hero.x, y = 410 - 100 * hero.y
    get("hero").setAttribute("transform", `translate(${x} ${y}) scale(${walk < 0 ? -1 : 1} 1)`)
    get("bell").setAttribute("transform", `rotate(${-bell.angle * 180 / Math.PI} ${100 * pin.x} ${410 - 100 * pin.y})`)
    get("hero").classList.toggle("stride", walk !== 0 && session.state.tick % 20 < 10)
    get("rings").textContent = String(rings)
    get("note").textContent = rings ? "Bell rung! Walk back to catch its return swing." : "Climb both steps and ring the bell."
  })
  yield* Effect.addFinalizer(() => Effect.sync(() => controller.abort()))
  return yield* Effect.forever(loop)
}).pipe(Effect.provide(Rapier2D.layer({ substeps: 2 })))

/** The time of the next animation frame. */
const frame = Effect.callback<number>(resume => {
  const id = requestAnimationFrame(now => resume(Effect.succeed(now)))
  return Effect.sync(() => cancelAnimationFrame(id))
})

const fiber = Effect.runFork(Effect.scoped(play))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
