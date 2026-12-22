/**
 * Lumen Court on the scene tree: one simulation scene, a canvas view for the court and an HTML view around it.
 *
 * The same logic serves both views. The court is drawn with the 2D canvas renderer and placed inside the HTML tree,
 * so a single host owns the clock, the input and the surface.
 */
import { Schema } from "effect"
import { Actions, Message, Scene, Session } from "arcadekit"
import { Canvas, Screen } from "arcadekit/browser"

export class Turn extends Message.player("Turn") {}

const serve = { x: 400, y: 180, dx: 5, dy: 3 }

/** Reversing the paddle is a press, so the court reads it as an action rather than a DOM event. */
export const Pad = Actions.actions("court", {
  turn: Actions.button([Actions.key("Space"), Actions.press()])
})

export const Court = Scene.simulation({
  name: "LumenCourt",
  messages: [Turn],
  input: { turn: Pad.turn },
  model: Schema.Struct({
    x: Schema.Finite, y: Schema.Finite, dx: Schema.Finite, dy: Schema.Finite,
    left: Schema.Finite, right: Schema.Finite, direction: Schema.Int, you: Schema.Int, cpu: Schema.Int
  })
})

export const CourtLogic = Court.logic({
  init: () => ({ ...serve, left: 180, right: 180, direction: 1, you: 0, cpu: 0 }),
  update: { Turn: $ => $.evolve({ direction: direction => -direction }) },
  step: $ => {
    const m = $.model
    const turned = $.input.turn ? -m.direction : m.direction
    const clamp = (v: number) => Math.max(52, Math.min(308, v))
    const left = clamp(m.left + turned * 4)
    const direction = left === 52 ? 1 : left === 308 ? -1 : turned
    const right = clamp(m.right + Math.max(-2.6, Math.min(2.6, m.y - m.right)))
    const x = m.x + m.dx, y = m.y + m.dy
    let dx = m.dx
    let dy = y < 12 || y > 348 ? -m.dy : m.dy
    if (m.x > 60 && x <= 60 && Math.abs(y - left) <= 53) {
      dx = 6
      dy = (y - left) / 10
    }
    if (m.x < 740 && x >= 740 && Math.abs(y - right) <= 53) {
      dx = -6
      dy = (y - right) / 10
    }
    const moved = { ...m, left, right, direction, x, y, dx, dy }
    return x < 0 || x > 800
      ? { ...moved, ...serve, dx: x < 0 ? 5 : -5, you: m.you + Number(x > 800), cpu: m.cpu + Number(x < 0) }
      : moved
  }
})

/** The court itself. `h.lerp` reads the ball between the last two commits so it glides at the display rate. */
export const CourtView = Canvas.scene(CourtLogic).make({
  size: [800, 360],
  view: (h, model) => h.paint("court", ctx => {
    ctx.canvas.dataset["tick"] = String(h.tick)
    ctx.canvas.dataset["alpha"] = h.alpha.toFixed(2)
    const strip = ctx.createLinearGradient(0, 0, 800, 360)
    strip.addColorStop(0, "#114651")
    strip.addColorStop(0.5, "#14243f")
    strip.addColorStop(1, "#482f51")
    ctx.fillStyle = strip
    ctx.fillRect(0, 0, 800, 360)
    ctx.strokeStyle = "#ffffff30"
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(400, 180, 77, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = "#ffffff40"
    for (let i = 0; i < 360; i += 16) ctx.fillRect(399, i, 2, 7)
    ctx.font = "bold 60px system-ui"
    ctx.textAlign = "center"
    const sides = [[44, model.left, model.you, "#94ffdb"], [756, model.right, model.cpu, "#ff9f90"]] as const
    for (const [x, y, points, color] of sides) {
      ctx.fillStyle = color
      ctx.globalAlpha = 0.45
      ctx.fillText(String(points), x === 44 ? 302 : 498, 80)
      ctx.globalAlpha = 1
      ctx.beginPath()
      ctx.roundRect(x - 7, y - 44, 14, 88, 7)
      ctx.fill()
    }
    ctx.shadowColor = "#ffde87"
    ctx.shadowBlur = 16
    ctx.fillStyle = "#fff9cd"
    ctx.beginPath()
    ctx.arc(h.lerp(m => m.x), h.lerp(m => m.y), 9, 0, 2 * Math.PI)
    ctx.fill()
    ctx.shadowBlur = 0
  })
})

/** The page around the court. The canvas and this HTML are two views of one scene. */
export const CourtScreen = Screen.scene(CourtLogic).make({
  view: (h, model) => h.div(
    h.header(
      h.div(h.small("Solo  /  First to the ball"), h.h1("Lumen Court")),
      h.output("Practice")
    ),
    h.viewport(CourtView, { label: "Lumen Court. Tap or press Space to reverse your paddle." }),
    h.footer(
      h.p("Tap the court or press Space to reverse your paddle."),
      h.strong.attrs({ id: "score" }).children(`You ${model.you}  /  CPU ${model.cpu}`)
    )
  )
})

/** A tree's root is a local scene. It holds the one session this game plays. */
export const Table = Scene.local({ name: "Table" })
export const TableLogic = Table.logic({ children: () => ({ court: Session.local(CourtLogic) }) })

export const WebCourt = Screen.scene(TableLogic).make({
  view: h => h.main.children(h.children.court(CourtScreen))
})
