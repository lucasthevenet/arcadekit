/**
 * The Peg Drop page: the board on a canvas, the score beside it, and the inspector over both.
 *
 * The page is a local scene and the marbles are a session, so the panel's clock, checkpoint and profile all belong
 * to the board. The collision overlay is drawn over the canvas the viewport opened, which is why the page says
 * which canvas and how big it is in logical units.
 */
import { Cause, Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions, Message, Scene, Session } from "arcadekit"
import { Canvas, Screen } from "arcadekit/browser"
import { Inspect } from "arcadekit/inspector"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Drop, marbles, pegDrop, pegs, scale, scores, settings } from "./profiling.ts"

const panel = document.getElementById("ui")!
const size = [560, 420] as const
const colors = ["#7baaff", "#bd9bff", "#59eccb", "#ffc15b", "#59eccb", "#bd9bff", "#7baaff"]

/** The pegs, the slots and the dot grid never move, so they are painted once into an offscreen canvas. */
const board = document.createElement("canvas")
board.width = 1120
board.height = 840
const ctx = board.getContext("2d")!
ctx.scale(2, 2)
const background = ctx.createLinearGradient(0, 0, 0, 420)
background.addColorStop(0, "#1e2e46")
background.addColorStop(1, "#0e1829")
ctx.fillStyle = background
ctx.fillRect(0, 0, 560, 420)
for (let x = 5; x < 560; x += 10) {
  for (let y = 5; y < 420; y += 10) {
    ctx.fillStyle = "#638bb535"
    ctx.fillRect(x, y, 1, 1)
  }
}
for (const { x, y } of pegs) {
  ctx.save()
  ctx.translate(x * scale, y * scale)
  for (const [radius, offset, fill] of [
    [8, 2, "#0b1324"], [6.5, 0, "#3c536f"], [5, 0, "#89a6c4"], [4.5, -1, "#d5e4f5"], [2, -2, "#fff"]
  ] as const) {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.arc(0, offset, radius, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}
ctx.textAlign = "center"
ctx.font = "bold 20px monospace"
scores.forEach((value, i) => {
  const x = i * 80, color = colors[i]!
  const fill = ctx.createLinearGradient(0, 360, 0, 420)
  fill.addColorStop(0, color + "00")
  fill.addColorStop(1, color + "46")
  ctx.fillStyle = fill
  ctx.fillRect(x + 2, 360, 76, 60)
  ctx.fillStyle = color
  ctx.fillRect(x + 5, 414, 70, 4)
  ctx.fillText(String(value), x + 40, 402)
  if (i) {
    ctx.fillStyle = "#64799b"
    ctx.fillRect(x - 2, 362, 4, 58)
  }
})

/** The page's own button and the space key ask for the same thing. */
export class Burst extends Message.make("Burst") {}

/** A tap on the board drops one marble where it landed; space, or the button, drops twenty. */
export const Pad = Actions.actions("pegdrop", {
  aim: Actions.axis([Actions.pointer("x", { surface: true })]),
  drop: Actions.button([Actions.press({ surface: true })]),
  burst: Actions.button([Actions.key("Space")])
})

const Arcade = Scene.local({
  name: "Arcade",
  model: Schema.Struct({ score: Schema.Int, landed: Schema.Int }),
  input: Pad,
  messages: [Burst],
  shares: ({ model }) => model
})

export const play = Effect.gen(function*() {
  const physics = yield* Rapier2D.make(settings)
  const { PegDrop, PegDropLogic } = pegDrop(physics)

  const Board = Canvas.configure({ pixelRatio: 2 }).scene(PegDropLogic).make({
    size,
    view(h) {
      const nodes = [h.image("board", { image: board, x: 0, y: 0, width: 560, height: 420 })]
      for (const { entity, pose } of h.world.rows(marbles)) {
        const x = pose.x * scale, y = pose.y * scale
        const key = "ball" + entity.index
        nodes.push(
          h.circle(key + "-halo", { x, y, radius: 14, fill: "#ffbc4726" }),
          h.circle(key, { x, y, radius: 8.5, fill: "#de7122" }),
          h.circle(key + "-gold", { x, y: y - 1, radius: 7.5, fill: "#ffc15b" }),
          h.circle(key + "-light", { x: x - 2, y: y - 3, radius: 3, fill: "#fff7c9" })
        )
      }
      return nodes
    }
  })

  const Stage = Screen.scene(PegDropLogic).make({
    view: h => h.viewport(Board, { label: "Pegboard. Tap to drop a marble or press space for a burst." })
  })

  /** The pointer axis reads -1 to 1 across the surface; the board is 11.2 units wide. */
  const aimed = (aim: number) => Math.max(.4, Math.min(10.8, (aim + 1) / 2 * 11.2))

  const ArcadeLogic = Arcade.logic({
    uses: [Scene.optional(PegDrop)],
    children: () => ({ board: Session.local(PegDropLogic, { seats: 1 }) }),
    init: () => ({ score: 0, landed: 0 }),
    update: { Burst: $ => $.send(PegDrop, new Drop({ x: 5.6, burst: true })) },
    press: {
      drop: $ => $.send(PegDrop, new Drop({ x: aimed($.input.aim), burst: false })),
      burst: $ => $.send(PegDrop, new Drop({ x: 5.6, burst: true }))
    },
    on: {
      PegDrop: {
        Scored: ($, { points }) => $.evolve({ score: score => score + points, landed: landed => landed + 1 })
      }
    }
  })

  const ArcadeView = Screen.scene(ArcadeLogic).make({
    view: (h, model) =>
      h.div(
        h.header(
          h.div(
            h.div.attrs({ class: "label" }).children(h.i(), " ARCADEKIT ", h.b("/"), " PROFILING"),
            h.h1("Peg ", h.em("Drop"))
          ),
          h.div.attrs({ class: "score" }).children(
            h.span("LIVE SCORE"),
            h.output.attrs({ id: "score" }).children(String(model.score).padStart(6, "0"))
          )
        ),
        h.div.attrs({ class: "board" }).children(h.children.board(Stage)),
        h.section(
          h.div(
            h.strong("Tap the board to drop a marble."),
            h.p.attrs({ id: "hint" }).children("Aim for the gold slot. Press ", h.kbd("Space"), " for a burst.")
          ),
          h.button.attrs({ id: "burst", type: "button" }).on("click", new Burst()).children(
            h.svg.attrs({ viewBox: "0 0 24 24", width: "22", height: "22", fill: "currentColor", "aria-hidden": "true" })
              .children(
                h.circle.attrs({ cx: "6", cy: "8", r: "4" }),
                h.circle.attrs({ cx: "17", cy: "6", r: "4" }),
                h.circle.attrs({ cx: "13", cy: "17", r: "4" })
              ),
            "Burst ×20"
          )
        )
      )
  })

  const handle = yield* Screen.attach(ArcadeView, panel, { actions: [Pad] })
  yield* Inspect.mount(handle, {
    open: innerWidth >= 940,
    tab: "profile",
    maxTicks: 240,
    collisions: {
      surface: () => {
        const canvas = panel.querySelector("canvas")
        return canvas === null ? undefined : { canvas, size }
      },
      project: ({ x, y }) => ({ x: x * scale, y: y * scale })
    }
  })
  yield* Screen.drive(handle, panel)
}).pipe(Effect.provide(Layer.provide(Actions.layerBindings({ key: "pegdrop" }), KeyValueStore.layerMemory)))

const run = Effect.runFork(Effect.scoped(play).pipe(Effect.catchCause(cause =>
  Effect.sync(() => {
    if (Cause.hasInterruptsOnly(cause)) return
    console.error(cause)
    panel.textContent = "Game unavailable"
  })
)))
window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })
