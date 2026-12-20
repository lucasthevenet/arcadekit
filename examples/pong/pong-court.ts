import { Input, type Scene } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { PongLogic, Turn } from "./pong.ts"

const Court = Canvas.scene(PongLogic).make({
  size: [800, 360],
  profiles: [{
    name: "Controls",
    onPress: { Space: new Turn() },
    triggers: [Input.press(Input.mouse(), new Turn()), Input.press(Input.touch(), new Turn())]
  }],
  view: (h, model) => h.paint("court", ctx => court(ctx, model, h.tick))
})

export const WebPong = Browser.scene(PongLogic).make({
  view: (h, model) => h.div(
    h.header(
      h.div(h.small("Solo  /  First to the ball"), h.h1("Lumen Court")),
      h.output("Practice")
    ),
    h.viewport(Court, { label: "Lumen Court. Tap or press Space to reverse your paddle." }),
    h.footer(
      h.p("Tap the court or press Space to reverse your paddle."),
      h.strong.attrs({ id: "score" }).children(`You ${model.you}  /  CPU ${model.cpu}`)
    )
  )
})

function court(ctx: CanvasRenderingContext2D, m: Scene.Model<typeof PongLogic.spec>, tick: number) {
  ctx.canvas.dataset.tick = String(tick)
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
  for (const [x, y, points, color] of [[44, m.left, m.you, "#94ffdb"], [756, m.right, m.cpu, "#ff9f90"]] as const) {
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
  ctx.arc(m.x, m.y, 9, 0, 2 * Math.PI)
  ctx.fill()
  ctx.shadowBlur = 0
}
