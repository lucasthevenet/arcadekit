/**
 * Lumen Court: a ball, two paddles and a score. Each is a node with a state of its own, and the court is made of them.
 *
 * The court is drawn on a canvas, and the page around it is HTML. Both are views of the same nodes.
 */
import { Effect } from "effect"
import { Input, Node, Node2D } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"

const width = 800, height = 360
const middle = { x: width / 2, y: height / 2 }

/** One press reverses the paddle, however long it is held. */
export const Pad = Input.actions("Court", {
  Turn: Input.button([Input.key("Space"), Input.press()])
})

// ---------------------------------------------------------------------------------------------------------------------
// The game
// ---------------------------------------------------------------------------------------------------------------------

/** It flies on its own, bounces off the walls and says when it leaves the court. */
export class Ball extends Node.Service<Ball>()("Ball", {
  make: Effect.fnUntraced(function*() {
    const place = yield* Node2D.place(middle)
    /** Units a second. */
    const velocity = yield* Node.state({ x: 300, y: 180 })
    const out = yield* Node.signal<"left" | "right">()

    yield* Node.process(Effect.gen(function*() {
      const dt = yield* Node.delta, { x: dx, y: dy } = yield* velocity.get
      yield* place.update(at => ({ ...at, x: at.x + dx * dt, y: at.y + dy * dt }))
      const { x, y } = yield* place.get
      if (y < 12 && dy < 0 || y > height - 12 && dy > 0) yield* velocity.set({ x: dx, y: -dy })
      if (x < 0) yield* out.emit("left")
      if (x > width) yield* out.emit("right")
    }))
    return {
      at: place.get, velocity: velocity.get, out,
      /** Send it off from where it is. */
      hit: velocity.set,
      /** Put it back in the middle, on its way to one side. */
      serve: (to: "left" | "right") =>
        Effect.andThen(place.set({ ...middle, angle: 0 }), velocity.set({ x: to === "left" ? -300 : 300, y: 180 }))
    }
  })
}) {}

/** It sends back a ball that touches it. The node above it decides where it goes. */
export class Paddle extends Node.Service<Paddle>()("Paddle", {
  make: Effect.fnUntraced(function*({ x, ball }: { readonly x: number; readonly ball: typeof Ball.Service }) {
    const place = yield* Node2D.place({ x, y: middle.y })
    const y = Effect.map(place.get, at => at.y)

    yield* Node.process(Effect.gen(function*() {
      const at = yield* ball.at, { x: dx } = yield* ball.velocity, off = at.y - (yield* y)
      const coming = dx < 0 ? x < middle.x : x > middle.x
      // The further from the middle of the paddle, the steeper the ball flies back.
      if (coming && Math.abs(at.x - x) < 16 && Math.abs(off) <= 53) yield* ball.hit({ x: dx < 0 ? 360 : -360, y: off * 6 })
    }))
    return { y, moveTo: (y: number) => place.set({ x, y: Math.max(52, Math.min(height - 52, y)), angle: 0 }) }
  })
}) {}

/** Yours sweeps up and down by itself. It turns at the ends, and whenever you press. */
export class You extends Node.Service<You>()("You", {
  make: Effect.fnUntraced(function*({ ball }: { readonly ball: typeof Ball.Service }) {
    const paddle = yield* Paddle.add("Paddle", { x: 44, ball })
    const direction = yield* Node.state(1)
    const turn = direction.update(way => -way)

    yield* Node.connect(Node.pressed(Pad.Turn), () => turn)
    yield* Node.process(Effect.gen(function*() {
      const next = (yield* paddle.y) + (yield* direction.get) * 240 * (yield* Node.delta)
      yield* paddle.moveTo(next)
      if ((yield* paddle.y) !== next) yield* turn
    }))
    return { y: paddle.y }
  })
}) {}

/** The other one follows the ball, and is a little slower than it. */
export class Cpu extends Node.Service<Cpu>()("Cpu", {
  make: Effect.fnUntraced(function*({ ball }: { readonly ball: typeof Ball.Service }) {
    const paddle = yield* Paddle.add("Paddle", { x: width - 44, ball })

    yield* Node.process(Effect.gen(function*() {
      const y = yield* paddle.y, step = 156 * (yield* Node.delta)
      yield* paddle.moveTo(y + Math.max(-step, Math.min(step, (yield* ball.at).y - y)))
    }))
    return { y: paddle.y }
  })
}) {}

export class Score extends Node.Service<Score>()("Score", {
  make: Effect.fnUntraced(function*() {
    const you = yield* Node.state(0), cpu = yield* Node.state(0)
    return { you: you.get, cpu: cpu.get, point: (to: "you" | "cpu") => (to === "you" ? you : cpu).update(n => n + 1) }
  })
}) {}

export class Court extends Node.Service<Court>()("LumenCourt", {
  make: Effect.fnUntraced(function*() {
    const score = yield* Score.add("Score")
    const ball = yield* Ball.add("Ball")
    const you = yield* You.add("You", { ball })
    const cpu = yield* Cpu.add("Cpu", { ball })

    // The next ball flies away from whoever missed this one.
    yield* Node.connect(ball.out, Effect.fnUntraced(function*(side) {
      yield* score.point(side === "left" ? "cpu" : "you")
      yield* ball.serve(side === "left" ? "right" : "left")
    }))
    return { score, ball, you, cpu }
  })
}) {}

export const CourtGame = Node.simulation(Court, { input: [Pad] })

// ---------------------------------------------------------------------------------------------------------------------
// How it looks
// ---------------------------------------------------------------------------------------------------------------------

// A view draws a node around its own origin. The canvas puts it where the node is, between the last two ticks, so it
// glides at the rate of the display.
const BallView = Canvas.node(Ball, h => h.paint("ball", ctx => {
  ctx.shadowColor = "#ffde87"
  ctx.shadowBlur = 16
  ctx.fillStyle = "#fff9cd"
  ctx.beginPath()
  ctx.arc(0, 0, 9, 0, 2 * Math.PI)
  ctx.fill()
}))

const PaddleView = Canvas.node(Paddle, h => h.paint("paddle", ctx => {
  ctx.fillStyle = h.pose.x < middle.x ? "#94ffdb" : "#ff9f90"
  ctx.beginPath()
  ctx.roundRect(-7, -44, 14, 88, 7)
  ctx.fill()
}))

const PointsView = Canvas.node(Score, Effect.fnUntraced(function*(h, score) {
  const you = yield* score.you, cpu = yield* score.cpu
  return h.paint("points", ctx => {
    ctx.font = "bold 60px system-ui"
    ctx.textAlign = "center"
    ctx.globalAlpha = 0.45
    ctx.fillStyle = "#94ffdb"
    ctx.fillText(String(you), 302, 80)
    ctx.fillStyle = "#ff9f90"
    ctx.fillText(String(cpu), 498, 80)
  })
}))

const CourtView = Canvas.node(Court, { size: [width, height] }, h => [
  h.paint("floor", ctx => {
    ctx.canvas.dataset["tick"] = String(h.tick)
    ctx.canvas.dataset["alpha"] = h.alpha.toFixed(2)
    const strip = ctx.createLinearGradient(0, 0, width, height)
    strip.addColorStop(0, "#114651")
    strip.addColorStop(0.5, "#14243f")
    strip.addColorStop(1, "#482f51")
    ctx.fillStyle = strip
    ctx.fillRect(0, 0, width, height)
    ctx.strokeStyle = "#ffffff30"
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(middle.x, middle.y, 77, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = "#ffffff40"
    for (let y = 0; y < height; y += 16) ctx.fillRect(399, y, 2, 7)
  }),
  ...h.nodes(PointsView, PaddleView, BallView)
])

/** The page around the court. The canvas and this HTML are two views of one node. */
const CourtScreen = Browser.node(Court, Effect.fnUntraced(function*(h, { score }) {
  const you = yield* score.you, cpu = yield* score.cpu
  return h.div(
    h.header(
      h.div(h.small("Solo  /  First to the ball"), h.h1("Lumen Court")),
      h.output("Practice")
    ),
    h.viewport(CourtView, { label: "Lumen Court. Tap or press Space to reverse your paddle." }),
    h.footer(
      h.p("Tap the court or press Space to reverse your paddle."),
      h.strong.attr("id", "score").children(`You ${you}  /  CPU ${cpu}`)
    )
  )
}))

/** The whole page is this one game, so it needs no node of its own. */
export const WebCourt = Browser.game(CourtGame, CourtScreen)
