import { Effect } from "effect"
import { type Game, Input } from "arcadekit"
import { BrowserHost, Canvas } from "arcadekit/browser"
import { Turn, type Court } from "./pong.ts"

export function courtView(canvas: HTMLCanvasElement): Game.View<Court, Canvas.CanvasUnavailable> {
  const score = document.querySelector<HTMLElement>("#score")!
  const mode = document.querySelector<HTMLElement>("#mode")!
  mode.textContent = "Practice"

  return BrowserHost.view(canvas, {
    layout: {},
    onPress: { Space: new Turn() },
    triggers: [Input.press(Input.mouse(), new Turn()), Input.press(Input.touch(), new Turn())],
    mount: Effect.gen(function*() {
      const ctx = canvas.getContext("2d")
      if (!ctx) return yield* Effect.fail(new Canvas.CanvasUnavailable())
      canvas.focus()
      const strip = ctx.createLinearGradient(0, 0, 800, 360)
      strip.addColorStop(0, "#114651")
      strip.addColorStop(0.5, "#14243f")
      strip.addColorStop(1, "#482f51")
      return (session: Court, { commands }: BrowserHost.ViewFrame<{}, Turn>) => Effect.gen(function*() {
        for (const action of commands) yield* Effect.ignore(session.player.send(action))
        const { model: m, tick } = yield* session.read(s => s)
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
        canvas.dataset.tick = String(tick)
        score.textContent = "You " + m.you + "  /  CPU " + m.cpu
      })
    })
  })
}
