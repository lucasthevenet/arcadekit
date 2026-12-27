/**
 * Lumen Court: a ball, two paddles and a score. Each is a node with a state of its own, and the court is made of them.
 *
 * The court is drawn on a canvas by nodes of the page that follow those of the game. The page around it is HTML.
 */
import { Effect } from "effect"
import { Input, Node, Node2D, Session } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"

const width = 800, height = 360
const middle = { x: width / 2, y: height / 2 }

/** One press reverses the paddle, however long it is held. */
export const Pad = Input.actions("Court", {
  Turn: Input.button()
})
export const PadKeys = Input.bind(Pad, { Turn: [Input.key("Space"), Input.pointerDown()] })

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

    yield* Node.connect(Input.pressed(Pad.Turn), () => turn)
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
    return { score, ball, you, cpu, tick: Node.tick }
  })
}) {}

export const CourtGame = Node.simulation(Court, { input: [Pad], players: 1 })

// ---------------------------------------------------------------------------------------------------------------------
// How it looks
// ---------------------------------------------------------------------------------------------------------------------

// A node of the page follows each node of the game. It draws around its own origin, and the renderer puts it where the
// game node is, between the last two ticks, so it glides at the rate of the display.
class BallView extends Node.Service<BallView>()("BallView", {
  make: (_: Node.Observed<typeof Ball>) => Canvas.paint(h => h.paint("ball", ctx => {
    ctx.shadowColor = "#ffde87"
    ctx.shadowBlur = 16
    ctx.fillStyle = "#fff9cd"
    ctx.beginPath()
    ctx.arc(0, 0, 9, 0, 2 * Math.PI)
    ctx.fill()
  }))
}) {}

class PaddleView extends Node.Service<PaddleView>()("PaddleView", {
  make: (_: Node.Observed<typeof Paddle>) => Canvas.paint(h => Effect.map(Node2D.pose, ({ x }) => h.paint("paddle", ctx => {
    ctx.fillStyle = x < middle.x ? "#94ffdb" : "#ff9f90"
    ctx.beginPath()
    ctx.roundRect(-7, -44, 14, 88, 7)
    ctx.fill()
  })))
}) {}

class PointsView extends Node.Service<PointsView>()("PointsView", {
  make: (score: Node.Observed<typeof Score>) => Canvas.paint(Effect.fnUntraced(function*(h) {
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
}) {}

/** What is added first is drawn first, so the ball flies over the paddles and both over the points. */
class CourtView extends Node.Service<CourtView>()("CourtView", {
  make: Effect.fnUntraced(function*(court: Node.Observed<typeof Court>) {
    yield* Canvas.paint(h => Effect.map(court.tick, tick => h.paint("floor", ctx => {
      ctx.canvas.dataset["tick"] = String(tick)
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
    })))
    yield* Node.follow(Score, PointsView)
    yield* Node.follow(Paddle, PaddleView)
    yield* Node.follow(Ball, BallView)
  })
}) {}

/** The page: the match, and the picture that follows it. */
class Game extends Node.Service<Game>()("Game", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Match", CourtGame)
    yield* Node.follow(Court, CourtView, { in: match })
    return { match }
  })
}) {}
const picture = Browser.surface(Game, { size: [width, height] })

const Points = Browser.node(Court, Effect.fnUntraced(function*(h, { score }) {
  const you = yield* score.you, cpu = yield* score.cpu
  return h.strong.attr("id", "score").children(`You ${you}  /  CPU ${cpu}`)
}))

/** The HTML around the court. The surface and this are two views of one node. */
export const WebCourt = Browser.node(Game, (h, { match }) => h.div(
  h.header(
    h.div(h.small("Solo  /  First to the ball"), h.h1("Lumen Court")),
    h.output("Practice")
  ),
  h.viewport(picture, { label: "Lumen Court. Tap or press Space to reverse your paddle." }),
  h.footer(
    h.p("Tap the court or press Space to reverse your paddle."),
    h.session(match, Points)
  )
))
