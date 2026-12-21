// Throwaway spike, round 3: HTML screens over canvas views (shape C). This file is arcadekit's side:
// the screen constructor, the viewport seam, the overlay input rules and the frame loop that feeds both roots.
import * as P from "pixi.js"
import { Context, Effect, Schema, type Scope } from "effect"
import type { TypeLambda } from "effect/HKT"
import { Mount, Renderer, type View } from "effect/ui"
import { BrowserHost as HtmlHost, Html } from "effect/ui/html"
import { type Scene, Session, Tick } from "arcadekit"
import { Presentation } from "arcadekit/ui"
import * as Pixi from "./pixi-ui.ts"
import { project, type Frame } from "./arcade-pixi.ts"
import { componentOf, type Sized } from "./arcade-view.ts"

/** An HTML layer over a viewport's canvas, in the canvas's logical pixels. Later overlays stack above earlier ones. */
export interface Overlay<out M, out R = never> {
  readonly _tag: "Overlay"
  readonly modal: boolean
  readonly label: string | undefined
  readonly content: View.Content<M, R>
}
// An absent child placement is null. Its overlay is absent too, so a modal never blocks input with nothing on screen.
/** A HUD-style overlay. Game keys still reach the canvas, except keys typed into its controls. */
export function overlay<M, R = never>(content: View.Content<M, R>): Overlay<M, R>
export function overlay<M, R = never>(content: View.Content<M, R> | null): Overlay<M, R> | null
export function overlay<M, R>(content: View.Content<M, R> | null): Overlay<M, R> | null {
  return content && { _tag: "Overlay", modal: false, label: undefined, content }
}
/** While present, a modal overlay turns off the canvas's game input and makes the overlays under it inert. */
export function modal<M, R = never>(label: string, content: View.Content<M, R>): Overlay<M, R>
export function modal<M, R = never>(label: string, content: View.Content<M, R> | null): Overlay<M, R> | null
export function modal<M, R>(label: string, content: View.Content<M, R> | null): Overlay<M, R> | null {
  return content && { _tag: "Overlay", modal: true, label, content }
}

export interface ViewportOptions {
  readonly label?: string
  /** CSS pixels per logical pixel. The overlay keeps logical coordinates at any scale. */
  readonly scale?: number
}

/** `h.viewport`: the only place a canvas view enters an HTML screen. */
export type Place<D extends Scene.Spec, M> = <R = never, R2 = never>(
  view: Sized<D, R>, options: ViewportOptions, ...overlays: ReadonlyArray<Overlay<M, R2> | false | null | undefined>
) => View.Content<M, R | R2 | Viewports>

interface Seam extends TypeLambda {
  readonly type: this["Target"] extends infer D extends Scene.Spec ? Place<D, Scene.Intent<D>> : never
}

/** What the frame loop and a mounted viewport share. */
interface Surface {
  readonly id: number
  readonly root: { readonly setProps: (frame: Frame) => void }
  readonly stage: P.Container
  readonly stats: Pixi.Stats
  readonly counter: { commits: number }
}
export interface InputStats { game: number; overlay: number; modal: number }
/** Spike instrumentation: when the HTML root commits relative to the frame and to the Pixi root. */
export interface FrameProbe { setAt: number; htmlCommits: number; htmlMs: number[]; htmlBeforePixi: Record<number, number> }

export class Viewports extends Context.Service<Viewports, {
  readonly frame: (id: number) => Frame | undefined
  readonly send: (event: Presentation.Input) => void
  readonly add: (surface: Surface) => Effect.Effect<void, never, Scope.Scope>
  readonly input: InputStats
  readonly probe: FrameProbe
}>()("spike/Viewports") {}

// Keys whose browser default scrolls the page. Every other default, Tab included, is left alone.
const scrolls = new Set(["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown"])
const CSS = `
[data-arcade-overlay] :is(a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]) { pointer-events: auto }
[data-arcade-modal] { pointer-events: auto }`

/** Owns the canvas: one Pixi renderer, one Pixi root, and the game-input rules for the overlay beside it. */
const Canvas = Mount.make("arcade/viewport", { args: { view: Schema.Any, id: Schema.Number, scale: Schema.Number } },
  (canvas: HTMLCanvasElement, { view, id, scale }) => Effect.scoped(Effect.gen(function*() {
    const viewports = yield* Viewports
    const doc = canvas.ownerDocument
    const win = doc.defaultView!
    const overlay = canvas.nextElementSibling!
    if (!doc.getElementById("arcade-overlay-css")) doc.head.append(Object.assign(doc.createElement("style"), { id: "arcade-overlay-css", textContent: CSS }))
    const [width, height]: readonly [number, number] = view.size
    const renderer = new P.WebGLRenderer()
    yield* Effect.promise(() => renderer.init({
      canvas, width, height, resolution: scale * win.devicePixelRatio, autoDensity: false,
      background: 0x000000, antialias: true, preserveDrawingBuffer: true
    }))
    yield* Effect.addFinalizer(() => Effect.sync(() => renderer.destroy(false)))
    const stage = new P.Container()
    // Counts from the mount's own first commit, so the first animation frame sees it.
    const counter = { commits: 0 }
    const pixi = yield* Pixi.mount(componentOf(view), viewports.frame(id)!, stage, {
      onEmit: viewports.send,
      onCommit: () => {
        counter.commits++
        const { probe } = viewports
        probe.htmlBeforePixi[probe.htmlCommits] = (probe.htmlBeforePixi[probe.htmlCommits] ?? 0) + 1
        renderer.render(stage)
      }
    })
    // Public effect/ui hook: runs after each commit of the HTML tree this mount sits in.
    yield* Renderer.onFlush({
      after: () => {
        const { probe } = viewports
        probe.htmlCommits++
        if (probe.setAt > 0) probe.htmlMs.push(performance.now() - probe.setAt)
        probe.setAt = 0
      }
    })
    yield* viewports.add({ id, root: pixi.root, stage, stats: pixi.stats, counter })
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return
      // Rule 1: keys typed into an overlay control stay in the overlay.
      if (event.target instanceof win.Node && overlay.contains(event.target)) return void viewports.input.overlay++
      // Rule 2: a modal overlay turns off this canvas's game input while it is present. A plain overlay does not.
      if (overlay.querySelector(":scope > [data-arcade-modal]")) return void viewports.input.modal++
      viewports.input.game++
      pixi.key(event.code)
      if (scrolls.has(event.code)) event.preventDefault()
    }
    doc.addEventListener("keydown", onKey)
    yield* Effect.addFinalizer(() => Effect.sync(() => doc.removeEventListener("keydown", onKey)))
    return yield* Effect.never
  })))

// A different view object gets a fresh canvas, so its graphics context is released with the old one.
const serials = new WeakMap<object, number>()
let serial = 0
const identity = (view: object) => serials.get(view) ?? (serials.set(view, ++serial), serial)

function seam(h: Html.H<any>, snapshot: Presentation.Snapshot) {
  return (view: Sized<Scene.Spec, unknown>, options: ViewportOptions, ...overlays: ReadonlyArray<Overlay<unknown, unknown> | false | null | undefined>) => {
    const [width, height] = view.size
    const scale = options.scale ?? 1
    const top = overlays.findLastIndex(o => o && o.modal)
    return h.div.key("viewport/" + snapshot.id + "/" + identity(view)).attr("data-arcade-viewport", "")
      .style({ position: "relative", width: width * scale + "px", height: height * scale + "px" }).children(
        h.canvas.attr("aria-label", options.label ?? snapshot.logic.spec.name)
          .style({ display: "block", width: "100%", height: "100%" })
          .onMount(Canvas({ view, id: snapshot.id, scale })),
        // Sized to the canvas in its logical pixels. pointer-events: none, so the canvas gets every click its controls don't take.
        h.div.attr("data-arcade-overlay", "").style({
          position: "absolute", left: "0", top: "0", width: width + "px", height: height + "px",
          transform: `scale(${scale})`, transformOrigin: "0 0", pointerEvents: "none"
        }).children(overlays.map((o, i) => o && h.div.key(String(i))
          .attrs({
            ...(o.modal && { role: "dialog", "aria-modal": "true", "aria-label": o.label ?? "", "data-arcade-modal": "" }),
            // A modal blocks input to what is under it, here as in a canvas menu layer.
            ...(i < top && { inert: "" })
          })
          .style({ position: "absolute", inset: "0" })
          .children(o.content)))
      )
  }
}

/** Bind an HTML screen to a scene. It has all of Effect UI, plus `h.children` for child screens and `h.viewport` for a canvas. */
export const screen = Presentation.host<Seam>()("screen", Html.component, seam)

function find(frame: Frame, id: number): Frame | undefined {
  if (frame.id === id) return frame
  // project() builds every node as a Frame. Presentation types the children as plain snapshots.
  for (const child of frame.children.values()) {
    const hit = find(child as Frame, id)
    if (hit) return hit
  }
  return undefined
}

/**
 * Run a screen on `target`. One step per animation frame, then one frame object feeds both roots:
 * the HTML root and every mounted viewport's Pixi root. effect/ui flushes each on the following microtask.
 */
export function play<L extends Scene.WithChildren & Scene.Any, R>(app: Presentation.Screen<"screen", L, R, Html.Elements>, props: Scene.Props<L["spec"]>, target: Element) {
  return Effect.gen(function*() {
    const win = target.ownerDocument.defaultView!
    const match = yield* Session.open(app.logic as L & Scene.Runnable<L>, props).pipe(Effect.orDie)
    const clock = Tick.driver(app.logic.spec.clock)
    let current = yield* match.read(s => s).pipe(Effect.orDie)
    let previous = current
    let frame = project(current, previous, 1)
    const inbox: Presentation.Input[] = []
    const surfaces = new Set<Surface>()
    const input: InputStats = { game: 0, overlay: 0, modal: 0 }
    const probe: FrameProbe = { setAt: 0, htmlCommits: 0, htmlMs: [], htmlBeforePixi: {} }
    const html = yield* HtmlHost.mountEffect(app.component, frame, target, { onEmit: event => { inbox.push(event) }, head: false }).pipe(
      Effect.provideService(Viewports, Viewports.of({
        input, probe,
        frame: id => find(frame, id),
        send: event => { inbox.push(event) },
        add: surface => Effect.acquireRelease(Effect.sync(() => { surfaces.add(surface) }), () => Effect.sync(() => { surfaces.delete(surface) }))
      }))
    )
    const commitsPerFrame: Record<number, number> = {}
    const test = win as unknown as { arcade?: unknown }
    let handle = 0
    const step = (time: number) => {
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
      frame = project(current, previous, timing.alpha)
      probe.htmlCommits = 0
      probe.setAt = performance.now()
      html.setProps(frame)
      for (const surface of surfaces) {
        // Flushes since the previous animation frame: the one this frame's setProps scheduled, plus any a key caused.
        const { counter } = surface
        commitsPerFrame[counter.commits] = (commitsPerFrame[counter.commits] ?? 0) + 1
        counter.commits = 0
        const props = find(frame, surface.id)
        if (props) surface.root.setProps(props)
      }
      test.arcade = {
        scene: current.current.name, tick: current.tick, input, commitsPerFrame, probe,
        scenes: current.scenes.map(s => ({ name: s.scene.spec.name, status: s.status, model: (s.state as { model: unknown }).model })),
        surfaces: [...surfaces].map(s => ({ nodes: count(s.stage), stats: s.stats }))
      }
      handle = win.requestAnimationFrame(step)
    }
    handle = win.requestAnimationFrame(step)
    yield* Effect.addFinalizer(() => Effect.sync(() => win.cancelAnimationFrame(handle)))
    return yield* Effect.never
  })
}

function count(node: P.Container): number {
  let n = 1
  for (const child of node.children) n += count(child)
  return n
}
