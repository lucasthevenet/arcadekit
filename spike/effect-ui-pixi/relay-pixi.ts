// Throwaway spike: Wind Relay on an effect/ui Pixi host. Children are components in the parent's tree.
import * as P from "pixi.js"
import { Effect, type Scope } from "effect"
import type { View } from "effect/ui"
import { type Scene, Session, Tick } from "arcadekit"
import type { Presentation } from "arcadekit/ui"
import { Boost, Race } from "../../examples/race/race.ts"
import { Continue, Lobby, Pause, PauseRun, Results, ReturnHome, Start, WindRelay } from "../../examples/relay/relay.ts"
import * as Pixi from "./pixi-ui.ts"
import { project, scene } from "./arcade-pixi.ts"

const SIZE = [480, 160] as const
const key = <M>(code: string, message: M) => (event: { readonly code: string }) => event.code === code ? message : undefined

const { stage, layer, container, on, rect, circle, text } = Pixi

const LobbyView = scene(Lobby).make({
  view: () => container("lobby",
    text("title", { x: 24, y: 34, value: "Wind Relay", fontSize: 32, fontWeight: "bold" }),
    text("start", { x: 24, y: 102, value: "Enter to run", fontSize: 16, fill: 0x7cedcf })
  )
})

const RaceView = scene(Race).make({
  view: (h, model) => on("race", { keydown: key("Space", new Boost()) },
    rect("track", { x: 24, y: 78, width: 432, height: 4, fill: 0x527692 }),
    circle("runner", { x: 24 + h.viewport.lerp(m => m.distance) * 4.32, y: 80, radius: 9, fill: 0x7cedcf }),
    text("boost", { x: 24, y: 26, value: `Space to boost  ·  ${model.charges} left`, fontSize: 16, fontWeight: "bold" })
  )
})

const PauseView = scene(Pause).make({
  view: () => container("pause",
    rect("dim", { x: 0, y: 0, width: SIZE[0], height: SIZE[1], fill: 0x071c2b, fillAlpha: 0.86 }),
    text("resume", { x: 24, y: 66, value: "Paused  ·  Enter to resume", fontSize: 23, fontWeight: "bold" })
  )
})

const ResultsView = scene(Results).make({
  view: h => container("results",
    text("time", { x: 24, y: 34, value: `Finished in ${h.props.ticks} ticks`, fontSize: 32, fontWeight: "bold", fill: 0x7cedcf }),
    text("return", { x: 24, y: 102, value: "Enter to return", fontSize: 16 })
  )
})

/**
 * Three layers. A placement is null while its child is absent or sleeping, so the pause menu,
 * results and their key bindings appear and disappear with their child scenes.
 */
export const RelayScreen = scene(WindRelay).make({
  view: (h, model) => {
    // A placement wrapped with its parent-level bindings. Both vanish with the child.
    type Msg = Scene.Intent<typeof WindRelay["spec"]>
    const bind = <R>(name: string, child: View.Child<Msg, R> | null, code: string, message: Msg) =>
      child && on(name, { keydown: key(code, message) }, child)
    return stage("stage",
      layer("game",
        rect("surface", { x: 0, y: 0, width: SIZE[0], height: SIZE[1], fill: 0x102a43 }),
        bind("lobby", h.children.lobby(LobbyView), "Enter", new Start({ runId: "practice" })),
        bind("race", h.children.race(RaceView), "KeyP", new PauseRun())
      ),
      layer("hud",
        model._tag === "Racing" && !model.paused &&
          text("pause", { x: 24, y: 120, value: "P to pause", fontSize: 14, fill: 0xc1d6e8 })
      ),
      layer("menu",
        bind("pause", h.children.pause(PauseView), "Enter", new Continue()),
        bind("results", h.children.results(ResultsView), "Enter", new ReturnHome())
      )
    )
  }
})

export interface Timings { view: number[]; render: number[] }

/** One step and setProps per animation frame; the flush and render follow on the microtask. Interrupt the fiber to unmount. */
export function play(canvas: HTMLCanvasElement, timings?: Timings): Effect.Effect<never, never, Scope.Scope> {
  return Effect.gen(function*() {
    const renderer = new P.WebGLRenderer()
    yield* Effect.promise(() => renderer.init({
      canvas, width: SIZE[0], height: SIZE[1], resolution: 2, autoDensity: true,
      background: 0x000000, antialias: true, preserveDrawingBuffer: true
    }))
    const stage = new P.Container()
    const match = yield* Session.open(WindRelay, {}).pipe(Effect.orDie)
    const clock = Tick.driver(WindRelay.spec.clock)
    let current = yield* match.read(s => s).pipe(Effect.orDie)
    let previous = current
    const inbox: Presentation.Input[] = []
    const win = canvas.ownerDocument.defaultView!
    const w = win as unknown as { relay?: unknown }
    // Render on commit: effect/ui flushes on a microtask after setProps, then calls the host's commit.
    let t0 = 0, commits = 0
    const commitsPerFrame: Record<number, number> = {}
    // The first commit runs inside mount, before `ui` is assigned.
    let ui: { readonly stats: Pixi.Stats } | undefined
    const mounted = yield* Pixi.mount(RelayScreen.component, project(current, previous, 1), stage, {
      onEmit: event => { inbox.push(event) },
      onCommit: () => {
        commits++
        const t1 = performance.now()
        renderer.render(stage)
        const t2 = performance.now()
        if (timings && t0 > 0) { timings.view.push(t1 - t0); timings.render.push(t2 - t1) }
        t0 = 0
        w.relay = { scene: current.current.name, tick: current.tick, stats: ui?.stats, nodes: count(stage), commitsPerFrame }
      }
    })
    ui = mounted
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return
      mounted.key(event.code)
      event.preventDefault()
    }
    canvas.ownerDocument.addEventListener("keydown", onKey)
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      canvas.ownerDocument.removeEventListener("keydown", onKey)
      renderer.destroy(false)
    }))
    let handle = 0
    const frame = (time: number) => {
      // UI messages carry the instance that rendered them. A paused or retired instance drops them.
      for (const { id, message } of inbox.splice(0)) {
        const target = current.scenes.find(s => s.id === id)
        if (target?.status === "active") Effect.runSync(match.send(target.scene as never, message as never, { instance: id }) as Effect.Effect<unknown, unknown>)
      }
      const timing = clock.advance(time)
      for (let i = 0; i < timing.steps; i++) {
        previous = current
        current = Effect.runSync(match.step() as Effect.Effect<{ state: typeof current }, unknown>).state
      }
      // Flushes since the previous animation frame: the one this frame's setProps scheduled, plus any a key caused.
      commitsPerFrame[commits] = (commitsPerFrame[commits] ?? 0) + 1
      commits = 0
      t0 = performance.now()
      mounted.root.setProps(project(current, previous, timing.alpha))
      handle = win.requestAnimationFrame(frame)
    }
    handle = win.requestAnimationFrame(frame)
    yield* Effect.addFinalizer(() => Effect.sync(() => win.cancelAnimationFrame(handle)))
    return yield* Effect.never
  })
}

function count(node: P.Container): number {
  let n = 1
  for (const child of node.children) n += count(child)
  return n
}

const canvas = document.querySelector("canvas")
if (canvas) {
  const timings: Timings = { view: [], render: [] }
  ;(window as unknown as { relayTimings: Timings }).relayTimings = timings
  Effect.runFork(Effect.scoped(play(canvas, timings)))
}
