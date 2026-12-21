// Throwaway spike: N interpolated rects per frame through (a) the effect/ui Pixi host and
// (b) the current @arcadekit/pixi adapter. One side per page load: #side=ui|adapter&n=2000.
import * as P from "pixi.js"
import { Effect, Schema } from "effect"
import { Scene, Tick } from "arcadekit"
import { Pixi as Adapter } from "@arcadekit/pixi"
import * as Pixi from "./pixi-ui.ts"
import { scene } from "./arcade-pixi.ts"

const params = new URLSearchParams(location.hash.slice(1))
const side = params.get("side") ?? "ui"
const N = Number(params.get("n") ?? 2000)
const FRAMES = Number(params.get("frames") ?? 360)
const WARMUP = Number(params.get("warmup") ?? 60)
const keyed = params.get("keyed") !== "false"
const W = 800, H = 600

const Bench = Scene.define({
  name: "Bench", model: Schema.Struct({ tick: Schema.Int }), clock: Tick.fixed(60)
}).logic({ init: () => ({ tick: 0 }), step: $ => $.evolve({ tick: n => n + 1 }) })

// Each rect orbits its own centre. Both sides read the same positions from the model's tick.
const cx = new Float64Array(N), cy = new Float64Array(N), r = new Float64Array(N)
const w = new Float64Array(N), phase = new Float64Array(N)
const fill: number[] = [], keys: string[] = []
for (let i = 0; i < N; i++) {
  const a = Math.sin(i * 12.9898) * 43758.5453
  const u = a - Math.floor(a)
  cx[i] = 40 + ((i * 97) % (W - 80)); cy[i] = 40 + ((i * 61) % (H - 80))
  r[i] = 8 + u * 30; w[i] = 0.02 + u * 0.06; phase[i] = u * 6.283
  fill.push(0x40a0ff + ((i * 2654435761) & 0x3f3f3f)); keys.push(String(i))
}
const X = (i: number, tick: number) => cx[i]! + r[i]! * Math.cos(tick * w[i]! + phase[i]!)
const Y = (i: number, tick: number) => cy[i]! + r[i]! * Math.sin(tick * w[i]! + phase[i]!)
const ids = Array.from({ length: N }, (_, i) => i)

let viewMs = 0, viewStart = 0
type Model = { readonly tick: number }

// Plain View.Element records from the vocabulary's typed constructors. No builders.
const UiView = scene(Bench).make({
  view: h => {
    const start = viewStart = performance.now()
    const lerp = h.viewport.lerp
    const rects = ids.map(i => Pixi.rect(keyed ? keys[i] : undefined, {
      x: lerp(m => X(i, m.tick)), y: lerp(m => Y(i, m.tick)), width: 6, height: 6, fill: fill[i]!
    }))
    const out = Pixi.stage("stage", rects)
    viewMs = performance.now() - start
    return out
  }
})

let beforeRender = 0
let adapterStage: P.Container | undefined
const AdapterView = Adapter.configure({ beforeRender: stage => { beforeRender = performance.now(); adapterStage = stage } }).scene(Bench).make({
  size: [W, H],
  view: h => {
    const start = performance.now()
    const rects = ids.map(i => h.rect(keys[i]!, {
      x: h.lerp(m => X(i, m.tick)), y: h.lerp(m => Y(i, m.tick)), width: 6, height: 6, fill: fill[i]!
    }))
    viewMs = performance.now() - start
    return rects
  }
})

function state(tick: number) {
  return { model: { tick }, props: {}, children: undefined, players: [], tick } as const
}

interface Result {
  side: string; n: number; keyed: boolean; frames: number
  view: number[]; reconcile: number[]; render: number[]; total: number[]; interval: number[]; gap: number[]
  check: Record<string, unknown>
}

const canvas = document.querySelector("canvas")!
const out: Result = { side, n: N, keyed, frames: FRAMES, view: [], reconcile: [], render: [], total: [], interval: [], gap: [], check: {} }
const win = window as unknown as { bench?: { done: boolean; result?: Result; error?: string } }
win.bench = { done: false }

async function setup(): Promise<(time: number, tick: number, alpha: number) => void> {
  if (side === "ui") {
    const renderer = new P.WebGLRenderer()
    await renderer.init({ canvas, width: W, height: H, background: 0, antialias: false, preserveDrawingBuffer: false })
    const stage = new P.Container()
    const snapshot = (tick: number, alpha: number) => ({
      id: 1, logic: Bench, state: state(tick), previous: state(Math.max(0, tick - 1)), alpha,
      status: "active" as const, hosted: false, pending: false, children: new Map()
    })
    // Render on commit: setProps schedules effect/ui's flush on a microtask, and the host's commit renders.
    let t0 = 0, commits = 0, tick = 0, alpha = 0
    const seen: Record<number, number> = {}
    out.check.commitsPerFrame = seen
    const probeAt = N >> 1
    const onCommit = () => {
      commits++
      const t1 = performance.now()
      renderer.render(stage)
      const t2 = performance.now()
      if (t0 > 0) record(t0, t1, t2)
      t0 = 0
      const probe = stage.children[0]?.children[probeAt]
      out.check.children = stage.children[0]?.children.length
      out.check.probe = probe && [probe.x, probe.y]
      out.check.expected = [X(probeAt, tick - 1) + alpha * (X(probeAt, tick) - X(probeAt, tick - 1)), Y(probeAt, tick - 1) + alpha * (Y(probeAt, tick) - Y(probeAt, tick - 1))]
    }
    const ui = await new Promise<{ root: { setProps: (props: ReturnType<typeof snapshot>) => void }; stats: Pixi.Stats }>(resolve => {
      Effect.runFork(Effect.scoped(Effect.gen(function*() {
        resolve(yield* Pixi.mount(UiView.component, snapshot(0, 0), stage, { onCommit }))
        return yield* Effect.never
      })))
    })
    out.check.mountStats = { ...ui.stats }
    return (_time, nextTick, nextAlpha) => {
      // How many flushes ran between the previous animation frame and this one.
      if (measuring) seen[commits] = (seen[commits] ?? 0) + 1
      commits = 0
      tick = nextTick
      alpha = nextAlpha
      t0 = performance.now()
      ui.root.setProps(snapshot(tick, alpha))
      out.check.stats = ui.stats
    }
  }
  const device = await new Promise<{ draw: (id: number, frame: never, time: number) => void }>((resolve, reject) => {
    Effect.runFork(Effect.scoped(Effect.gen(function*() {
      resolve(yield* (AdapterView.open(canvas) as Effect.Effect<never, unknown, never>))
      return yield* Effect.never
    })).pipe(Effect.catchCause(cause => Effect.sync(() => reject(cause)))))
  })
  return (time, tick, alpha) => {
    const model = { tick }, prior = { tick: Math.max(0, tick - 1) }
    const frame = {
      ...state(tick), slots: [], size: [W, H], alpha, dropped: 0, backlog: 0,
      lerp: (read: (m: Model) => number) => { const a = read(prior); return a + alpha * (read(model) - a) }
    }
    const t0 = performance.now()
    device.draw(0, frame as never, time)
    const t2 = performance.now()
    record(t0, beforeRender, t2)
    const probe = adapterStage?.children[0]?.children[N >> 1]
    out.check.children = adapterStage?.children[0]?.children.length
    out.check.probe = probe && [probe.x, probe.y]
    out.check.expected = [X(N >> 1, tick - 1) + alpha * (X(N >> 1, tick) - X(N >> 1, tick - 1)), Y(N >> 1, tick - 1) + alpha * (Y(N >> 1, tick) - Y(N >> 1, tick - 1))]
  }
}

let measuring = false
function record(t0: number, t1: number, t2: number) {
  if (!measuring) return
  out.view.push(viewMs)
  out.reconcile.push(t1 - t0 - viewMs)
  out.render.push(t2 - t1)
  out.total.push(t2 - t0)
  // Host only: setProps to the start of the scene's view, i.e. the microtask wait and the wrapper component.
  if (side === "ui") out.gap.push(viewStart - t0)
}

setup().then(draw => {
  const clock = Tick.driver(Bench.spec.clock)
  let tick = 1, frames = 0, last = 0
  const frame = (time: number) => {
    if (frames === WARMUP && !measuring) {
      // Hold here so the driver can collect garbage and read the heap before measuring.
      measuring = true
      clock.reset()
      win.bench = { done: false, warm: true } as never
      ;(window as unknown as { resume: () => void }).resume = () => requestAnimationFrame(frame)
      return
    }
    const timing = clock.advance(time)
    tick += timing.steps
    if (measuring && frames > WARMUP) out.interval.push(time - last)
    last = time
    draw(time, tick, timing.alpha)
    frames++
    if (frames < WARMUP + FRAMES) requestAnimationFrame(frame)
    else win.bench = { done: true, result: out }
  }
  requestAnimationFrame(frame)
}, error => { win.bench = { done: true, error: String(error) } })
