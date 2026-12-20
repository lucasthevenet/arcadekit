import { Effect } from "effect"
import { WorkerHost } from "arcadekit/worker"
import { Current, draw, Turn } from "./worker.ts"

declare const WORKER_SOURCE: string
const canvas = document.querySelector("canvas")!
const output = document.querySelector("output")!
const status = document.querySelector("aside")!
const pause = document.querySelector<HTMLButtonElement>("#pause")!
let paused = false, turn = false, dive = 0
pause.onclick = () => {
  paused = !paused
  pause.textContent = paused ? "Resume" : "Pause"
}
canvas.onclick = document.querySelector<HTMLButtonElement>("#turn")!.onclick = () => { turn = true }
for (const [id, value] of [["up", -1], ["down", 1]] as const) {
  const button = document.querySelector<HTMLButtonElement>("#" + id)!
  button.onpointerdown = e => { button.setPointerCapture(e.pointerId); dive = value }
  button.onlostpointercapture = () => { dive = 0 }
}
window.onkeydown = e => {
  if (e.code === "ArrowUp" || e.code === "ArrowDown") { dive = e.code === "ArrowDown" ? 1 : -1; e.preventDefault() }
}
window.onkeyup = e => { if (e.code === "ArrowUp" || e.code === "ArrowDown") dive = 0 }
window.onblur = () => { dive = 0 }
const frame = Effect.callback<number>(resume => {
  const id = requestAnimationFrame(time => resume(Effect.succeed(time)))
  return Effect.sync(() => cancelAnimationFrame(id))
})
const program = Effect.scoped(Effect.gen(function*() {
  const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }))
  yield* Effect.addFinalizer(() => Effect.sync(() => URL.revokeObjectURL(url)))
  const offscreen = canvas.transferControlToOffscreen?.()
  const worker = yield* WorkerHost.open(Current, new Worker(url), { props: {} }, offscreen ? { canvas: offscreen } : {})
  let result = worker.initial
  status.textContent = offscreen ? "Worker simulation + OffscreenCanvas" : "Worker simulation + Canvas"
  let last = yield* frame
  while (true) {
    if (!offscreen) draw(canvas.getContext("2d")!, result.buffer!)
    const turns = new Float32Array(result.buffer!)[1]!
    output.value = `Tick ${result.tick} · ${turns} ${turns === 1 ? "turn" : "turns"}`
    const now = yield* frame
    if (paused) { last = now; continue }
    last = Math.max(last, now - 120)
    while (now - last >= 1000 / 30) {
      const messages = turn ? [new Turn()] : []
      turn = false
      result = yield* worker.step({ input: { dive }, messages }, result.buffer)
      last += 1000 / 30
    }
  }
}))
const fiber = Effect.runFork(program.pipe(Effect.catch(failure => Effect.sync(() => {
  status.textContent = failure.detail
}))))
window.addEventListener("pagehide", () => fiber.interruptUnsafe())
