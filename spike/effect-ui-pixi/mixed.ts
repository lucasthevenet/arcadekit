// Throwaway spike: one effect/ui mount whose HTML tree holds a Pixi component under a <canvas>.
// A composite Host routes each node to the DOM host or the Pixi host.
import * as P from "pixi.js"
import { Effect, Layer, Schema } from "effect"
import { Renderer } from "effect/ui"
import { BrowserHost, Html } from "effect/ui/html"
import * as Pixi from "./pixi-ui.ts"

const Dot = Pixi.component({ name: "Dot", model: Schema.Struct({}), props: Schema.Struct({ x: Schema.Number }), message: Schema.Never }).make({
  init: () => ({}),
  update: $ => $.model,
  view: h => Pixi.container("dot", Pixi.circle("dot", { x: h.props.x, y: 60, radius: 20, fill: 0xff3060 }))
})

const Shell = Html.component({
  name: "Shell", model: Schema.Struct({}), props: Schema.Struct({ x: Schema.Number, label: Schema.String }), message: Schema.Never
}).make({
  init: () => ({}),
  update: $ => $.model,
  view: h => h.main(
    h.p.attrs({ id: "hud" }).children("HTML HUD: " + h.props.label),
    h.canvas.attrs({ width: "320", height: "120" }).children(Dot(h, { props: { x: h.props.x } }))
  )
})

const pixiTags = new Set(["stage", "layer", "container", "rect", "circle", "text"])
type Any = Node | P.Container

function composite(document: Document) {
  const dom = BrowserHost.makeHost(document) as Renderer.Host<Node>
  const pixi = Pixi.makeHost()
  const stages = new Map<HTMLCanvasElement, { stage: P.Container; renderer?: P.WebGLRenderer | undefined }>()
  const canvasOf = new Map<P.Container, HTMLCanvasElement>()
  const isPixi = (node: unknown): node is P.Container => node instanceof P.Container
  function stageFor(canvas: HTMLCanvasElement) {
    let entry = stages.get(canvas)
    if (!entry) {
      const made: { stage: P.Container; renderer?: P.WebGLRenderer | undefined } = { stage: new P.Container() }
      stages.set(canvas, made)
      canvasOf.set(made.stage, canvas)
      // Renderer setup is async. Until it resolves, the stage is built but not drawn.
      const renderer = new P.WebGLRenderer()
      renderer.init({ canvas, width: canvas.width, height: canvas.height, background: 0x102a43, preserveDrawingBuffer: true })
        .then(() => { made.renderer = renderer; renderer.render(made.stage) })
      return made.stage
    }
    return entry.stage
  }
  const host: Renderer.Host<Any> = {
    ...dom as unknown as Renderer.Host<Any>,
    elements: ["html", "pixi"],
    createElement(tag, props, parent) {
      if (pixiTags.has(tag) && (isPixi(parent) || parent instanceof HTMLCanvasElement)) return pixi.host.createElement(tag, props, parent as never)
      return dom.createElement(tag, props, parent as Node)
    },
    // No parent here: a blank Pixi view gets a DOM text node, which the canvas keeps as fallback content.
    createText: text => dom.createText(text),
    setAttr: (node, ...rest) => isPixi(node) ? undefined : dom.setAttr(node, ...rest),
    setProp: (node, name, value) => isPixi(node) ? pixi.host.setProp(node, name, value) : dom.setProp(node, name, value),
    insertBefore(parent, node, ref) {
      if (isPixi(node)) {
        const target = parent instanceof HTMLCanvasElement ? stageFor(parent) : parent as P.Container
        return pixi.host.insertBefore(target, node, ref as never)
      }
      if (isPixi(parent)) return // A DOM text node inside a Pixi tree draws nothing.
      return dom.insertBefore(parent, node, ref as Node | undefined)
    },
    remove: node => isPixi(node) ? pixi.host.remove(node) : dom.remove(node),
    parentOf(node) {
      if (!isPixi(node)) return dom.parentOf(node)
      return node.parent ? canvasOf.get(node.parent) ?? node.parent : undefined
    },
    nextOf: node => isPixi(node) ? pixi.host.nextOf(node) : dom.nextOf(node),
    setEvents: (node, ...rest) => isPixi(node) ? pixi.host.setEvents(node, ...rest) : dom.setEvents(node, ...rest),
    commit() {
      dom.commit?.()
      pixi.host.commit!()
      for (const { stage, renderer } of stages.values()) renderer?.render(stage)
    }
  }
  return host
}

const container = document.querySelector("#app")!
Effect.runFork(Effect.scoped(Effect.gen(function*() {
  const root = yield* Renderer.mount(Shell, { x: 40, label: "start" }, container).pipe(
    Effect.provide(Layer.mergeAll(Renderer.layer(composite(document)), Layer.succeed(Html.Host, BrowserHost.htmlHost)))
  )
  ;(window as unknown as { move: (x: number, label: string) => void }).move = (x, label) => root.setProps({ x, label })
  return yield* Effect.never
})).pipe(Effect.catchCause(cause => Effect.sync(() => console.error(String(cause))))))
