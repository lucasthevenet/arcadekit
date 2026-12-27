import { Effect } from "effect"
import { Input, Node, Seat, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Drop, PegDrop, PegDropGame, Released, pegs, scale, scores } from "../../packages/arcadekit/test/fixtures/profiling/profiling.ts"

const accents = ["#74aaff", "#a699fc", "#63ddcd", "#ffd669", "#63ddcd", "#a699fc", "#74aaff"]
const width = 560, height = 420

/** The static artwork is drawn once. Moving bodies are still drawn on every frame. */
const image = backdrop()
function backdrop() {
  const image = document.createElement("canvas")
  image.width = width * 2
  image.height = height * 2
  const ctx = image.getContext("2d")!
  ctx.scale(2, 2)
  const sky = ctx.createRadialGradient(280, 195, 35, 280, 145, 320)
  sky.addColorStop(0, "#1b3446")
  sky.addColorStop(1, "#102030")
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = "#bcdcff20"
  for (let x = 5; x < width; x += 10) {
    for (let y = 5; y < height; y += 10) ctx.fillRect(x, y, 1, 1)
  }
  for (const { x, y } of pegs) {
    ctx.save()
    ctx.translate(x * scale, y * scale)
    for (const [r, offset, color] of [
      [8, 2, "#0a1829"], [6, 0, "#52677b"], [5, 0, "#95acc2"], [4.5, -1, "#dfebff"], [2, -2, "#ffffff"]
    ] as const) {
      ctx.beginPath()
      ctx.arc(0, offset, r, 0, Math.PI * 2)
      ctx.fillStyle = color
      ctx.fill()
    }
    ctx.restore()
  }
  ctx.textAlign = "center"
  ctx.font = "bold 17px monospace"
  for (const [i, value] of scores.entries()) {
    const x = i * 80, color = accents[i]!
    const glow = ctx.createLinearGradient(0, 360, 0, 418)
    glow.addColorStop(0, color + "00")
    glow.addColorStop(1, color + "42")
    ctx.fillStyle = glow
    ctx.fillRect(x + 3, 360, 74, 58)
    ctx.fillStyle = color
    ctx.fillRect(x + 3, 416, 74, 4)
    ctx.fillText(String(value), x + 40, 400)
    ctx.beginPath()
    ctx.roundRect(x + 15, 14, 50, 8, 4)
    ctx.fillStyle = "#081520"
    ctx.fill()
    ctx.fillStyle = color
    ctx.fillRect(x + 22, 16, 36, 2)
    if (i) {
      ctx.fillStyle = "#596c7e"
      ctx.fillRect(x - 2, 362, 4, 58)
    }
  }
  return image
}

/** A tap drops one marble where it lands, and the space key drops one over the middle. */
export const Pad = Input.actions("Trial", {
  Aim: Input.axis(),
  Tap: Input.button(),
  Middle: Input.button()
})
export const PadKeys = Input.bind(Pad, {
  Aim: [Input.pointer("x")],
  Tap: [Input.pointerDown()],
  Middle: [Input.key("Space")]
})

/** A marble is an entity and no node, so the board draws all of them. */
class BoardView extends Node.Service<BoardView>()("BoardView", {
  make: (game: Node.Observed<typeof PegDrop>) => Canvas.paint(h => Effect.map(game.marbles, marbles => [
    h.image("board", { image, x: 0, y: 0, width, height }),
    ...marbles.flatMap(({ entity, pose }) => {
      const x = pose.x * scale, y = pose.y * scale
      const key = String(entity.index)
      const color = ["#69efd2", "#ffad6a", "#ffe572"][entity.index % 3]!
      return [
        h.circle("halo" + key, { x, y, radius: 15, fill: color + "21" }),
        h.circle("ball" + key, { x, y, radius: 8.5, fill: color }),
        h.circle("glint" + key, { x: x - 2.5, y: y - 3, radius: 2.5, fill: "#ffffffcc" })
      ]
    })
  ]))
}) {}

/** A page that goes on with a saved board. The counters say how many drops the board itself reported. */
class Trial extends Node.Service<Trial>()("Trial", {
  make: Effect.fnUntraced(function*({ resume }: { readonly resume: string }) {
    const match = yield* Session.add("Board", PegDropGame, { at: Session.here({ resume }) })
    yield* Node.follow(PegDrop, BoardView, { in: match })
    const inputs = yield* Node.state(0), bursts = yield* Node.state(0)
    yield* Node.connect(Seat.anyone.pressed(Pad.Tap), Effect.fnUntraced(function*({ by }) {
      const { Aim } = yield* Seat.of(by).read(Pad)
      yield* Seat.of(Seat.first).tell(new Drop({ x: (Aim + 1) * 5.6, burst: false }))
    }))
    yield* Node.connect(Seat.anyone.pressed(Pad.Middle), () => Seat.of(Seat.first).tell(new Drop({ x: 5.6, burst: false })))
    // The trial keeps the board full by itself, whatever the player does. The first burst comes soon after the start.
    const burst = Seat.of(Seat.first).tell(new Drop({ x: 5.6, burst: true }))
    yield* Node.after("50 millis", burst)
    yield* Node.every("1.5 seconds", burst)
    yield* Node.connect(match.heard(Released), ({ burst }) => (burst ? bursts : inputs).update(n => n + 1))
    return { match, inputs: inputs.get, bursts: bursts.get }
  })
}) {}

export const Board = Browser.surface(Trial, { size: [width, height], label: "Pegboard" })
