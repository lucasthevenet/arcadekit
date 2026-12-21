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

const LobbyView = scene(Lobby).make({
  view: h => h.container(
    h.text.key("title").set({ x: 24, y: 34, value: "Wind Relay", fontSize: 32, fontWeight: "bold" }),
    h.text.key("start").set({ x: 24, y: 102, value: "Enter to run", fontSize: 16, fill: 0x7cedcf })
  )
})

const RaceView = scene(Race).make({
  view: (h, model) => h.container.on("keydown", key("Space", new Boost())).children(
    h.rect.key("track").set({ x: 24, y: 78, width: 432, height: 4, fill: 0x527692 }),
    h.circle.key("runner").set({ x: 24 + h.viewport.lerp(m => m.distance) * 4.32, y: 80, radius: 9, fill: 0x7cedcf }),
    h.text.key("boost").set({ x: 24, y: 26, value: `Space to boost  ·  ${model.charges} left`, fontSize: 16, fontWeight: "bold" })
  )
})

const PauseView = scene(Pause).make({
  view: h => h.container(
    h.rect.key("dim").set({ x: 0, y: 0, width: SIZE[0], height: SIZE[1], fill: 0x071c2b, fillAlpha: 0.86 }),
    h.text.key("resume").set({ x: 24, y: 66, value: "Paused  ·  Enter to resume", fontSize: 23, fontWeight: "bold" })
  )
})

const ResultsView = scene(Results).make({
  view: h => h.container(
    h.text.key("time").set({ x: 24, y: 34, value: `Finished in ${h.props.ticks} ticks`, fontSize: 32, fontWeight: "bold", fill: 0x7cedcf }),
    h.text.key("return").set({ x: 24, y: 102, value: "Enter to return", fontSize: 16 })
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
      child && h.container.key(name).on("keydown", key(code, message)).children(child)
    return h.stage(
      h.layer.key("game").children(
        h.rect.key("surface").set({ x: 0, y: 0, width: SIZE[0], height: SIZE[1], fill: 0x102a43 }),
        bind("lobby", h.children.lobby(LobbyView), "Enter", new Start({ runId: "practice" })),
        bind("race", h.children.race(RaceView), "KeyP", new PauseRun())
      ),
      h.layer.key("hud").children(
        model._tag === "Racing" && !model.paused &&
          h.text.key("pause").set({ x: 24, y: 120, value: "P to pause", fontSize: 14, fill: 0xc1d6e8 })
      ),
      h.layer.key("menu").children(
        bind("pause", h.children.pause(PauseView), "Enter", new Continue()),
        bind("results", h.children.results(ResultsView), "Enter", new ReturnHome())
      )
    )
  }
})

export interface Timings { view: number[]; render: number[] }

/** One synchronous step, flush and render per animation frame. Interrupt the fiber to unmount. */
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
    const ui = yield* Pixi.mount(RelayScreen.component, project(current, previous, 1), stage, {
      onEmit: event => { inbox.push(event as Presentation.Input) }
    })
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return
      ui.key(event.code)
      event.preventDefault()
    }
    canvas.ownerDocument.addEventListener("keydown", onKey)
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      canvas.ownerDocument.removeEventListener("keydown", onKey)
      renderer.destroy(false)
    }))
    const win = canvas.ownerDocument.defaultView!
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
      const t0 = performance.now()
      ui.root.setProps(project(current, previous, timing.alpha))
      ui.drain()
      const t1 = performance.now()
      renderer.render(stage)
      const t2 = performance.now()
      if (timings) { timings.view.push(t1 - t0); timings.render.push(t2 - t1) }
      const w = win as unknown as { relay?: unknown }
      w.relay = { scene: current.current.name, tick: current.tick, stats: ui.stats, nodes: count(stage) }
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
