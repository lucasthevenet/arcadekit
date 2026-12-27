import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Node2D, Tick } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import type { Animation } from "arcadekit/animation"
import { Vec2 } from "arcadekit/math"
import { Cart, Pad, PadKeys, rails, sheet, stars, type start } from "./sprites.ts"

function surface(width: number, height: number) {
  const image = document.createElement("canvas")
  image.width = width
  image.height = height
  return image.getContext("2d")!
}
const atlas = surface(sheet.width, sheet.height)
function paint(g: CanvasRenderingContext2D, color: string, ...boxes: [number, number, number, number][]) {
  g.fillStyle = color
  for (const b of boxes) g.fillRect(...b)
}
paint(atlas, "#452449", [0, 0, 16, 5], [2, 5, 4, 5], [10, 5, 4, 5], [18, 6, 12, 7], [20, 13, 3, 3], [26, 13, 3, 3])
paint(atlas, "#ef8153", [0, 1, 16, 1], [3, 5, 2, 4], [11, 5, 2, 4], [18, 6, 12, 5])
paint(atlas, "#ffe4a1", [17, 6, 14, 2], [20, 10, 5, 1], [21, 2, 7, 4], [21, 0, 2, 2], [26, 0, 2, 2])
paint(atlas, "#452449", [24, 3, 1, 2], [27, 3, 1, 2])
paint(atlas, "#ffe768", [39, 1, 2, 14], [33, 7, 14, 2], [37, 5, 6, 6])
paint(atlas, "white", [39, 5, 2, 6], [37, 7, 6, 2])
paint(atlas, "#422544", [50, 0, 12, 16], [48, 2, 16, 12])
paint(atlas, "#ffe3aa", [51, 1, 10, 14], [49, 3, 14, 10])
paint(atlas, "#422544", [52, 2, 8, 12], [50, 4, 12, 8])
const font = surface(80, 12)
font.fillStyle = "white"
font.font = "bold 11px monospace"
const glyphs = Object.fromEntries(Array.from("0123456789", (ch, i) => {
  font.fillText(ch, 8 * i, 10)
  return [ch, [i * 8, 0, 8, 12] as Animation.Region]
}))
const ridge = surface(320, 160)
for (let x = 0; x < 320; x++) {
  const y = Math.round(94 + Math.cos(x * Math.PI / 40) * 14 + Math.sin(x * Math.PI / 80) * 23)
  paint(ridge, "#b46484", [x, y, 1, 160], [x, y - 6, 1, 2])
  paint(ridge, "#784678", [x, y + 24, 1, 160])
}
const sun = new Path2D()
sun.arc(234, 55, 39, 0, Math.PI * 2)

const image = atlas.canvas
interface Ridden {
  readonly run: Effect.Effect<ReturnType<typeof start>>
}

/** The rails with what is on them, seen from beside the cart. */
class Track extends Node.Service<Track>()("Track", {
  make: Effect.fnUntraced(function*({ run }: Ridden) {
    yield* Draw2D.layer
    const camera = yield* Lookout.add("Lookout", { run })
    yield* Canvas.paint(Effect.fnUntraced(function*(h) {
      const { distance: x, y } = yield* run
      return h.group("track", { smoothing: false },
        h.tilemap("rails", { image, grid: rails, region: id => sheet.frame(id - 1), visible: yield* camera.visible }),
        h.group("light", { filter: "brightness(1.1)" }, h.batch("stars", {
          image, sprites: stars.filter(s => s.x >= x + 48 && s.x < x + 320).map(s => ({
            ...s, region: sheet.frame(2), width: 16, height: 16
          }))
        })),
        h.sprite("cart", { image, region: sheet.frame(1), x: x + 48, y, width: 16, height: 16 }))
    }))
  })
}) {}
class Lookout extends Node.Service<Lookout>()("Lookout", {
  make: Effect.fnUntraced(function*({ run }: Ridden) {
    yield* Node2D.bind(Effect.map(run, ({ distance }) => ({ x: distance + 160, y: 80 })))
    return yield* Draw2D.Camera.add("Camera", {})
  })
}) {}

class Score extends Node.Service<Score>()("Score", {
  make: Effect.fnUntraced(function*({ run }: Ridden) {
    yield* Draw2D.layer
    yield* Canvas.paint(h => Effect.map(run, ({ score }) => h.group("score", { smoothing: false },
      h.nineSlice("frame", { image, region: sheet.frame(3), insets: [5, 5, 5, 5], x: 8, y: 7, width: 46, height: 20 }),
      h.sprite("symbol", { image, region: sheet.frame(2), x: 12, y: 9, width: 16, height: 16 }),
      h.bitmapText("digits", { image: font.canvas, glyphs, value: String(score).padStart(2, "0"), lineHeight: 12, x: 30, y: 11 }))))
  })
}) {}

/** The page: the cart, and the valley it rides through. */
class Valley extends Node.Service<Valley>()("Valley", {
  make: Effect.fnUntraced(function*() {
    const cart = yield* Cart.add("Cart")
    yield* Canvas.paint(h => Effect.map(cart.run, ({ distance }) => h.group("valley", { smoothing: false },
      h.paint("sky", ctx => {
        const sky = ctx.createLinearGradient(0, 0, 0, 160)
        sky.addColorStop(0, "#7c539e")
        sky.addColorStop(.65, "#ffad85")
        sky.addColorStop(1, "#fdce87")
        ctx.fillStyle = sky
        ctx.fillRect(0, 0, 320, 160)
      }),
      h.group("sun", { mask: sun },
        ...Array.from({ length: 11 }, (_, i) => h.rect(String(i), {
          fill: "#ffda90", x: 190, y: 16 + i * 8, width: 80, height: i < 5 ? 8 : 6
        }))),
      h.parallax("mountains", {
        image: ridge.canvas, x: 0, y: 0, width: 320, height: 160, scroll: Vec2.make(distance, 0), factor: Vec2.make(.25, 0)
      }))))
    yield* Track.add("Track", cart)
    yield* Score.add("Score", cart)
    return cart
  })
}) {}
const picture = Browser.surface(Valley, { size: [320, 160], label: "A cat riding a cart on two tracks at sunset" })

const labels = { Waiting: "Start ride", Riding: "Pause", Paused: "Resume", Arrived: "Ride again" }

const ValleyView = Browser.node(Valley, Effect.fnUntraced(function*(h, cart) {
  const run = yield* cart.run, status = yield* cart.status
  return h.main(
    h.header(
      h.h1("Cloud Cart"),
      h.output(`${status === "Arrived" ? "Arrived" : run.y === 48 ? "High rail" : "Low rail"} · ${run.score} / 20 stars`)
    ),
    h.viewport(picture),
    h.nav(
      h.button.attr("id", "play").on("click", Pad.Play).children(labels[status]),
      h.button.attr("id", "hop").on("click", Pad.Hop).children("Switch rail ↑↓")
    ),
    h.p("Catch all 20 stars. Tap the sky or use the arrow keys to change tracks.")
  )
}))

const bindings = Layer.provide(Input.layerStore({ key: "sprites" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(ValleyView, document.getElementById("game")!, { clock: Tick.fixed(100), swallow: ["ArrowUp", "ArrowDown"] }).pipe(Effect.provide(Input.layer(PadKeys))))
    .pipe(Effect.provide([bindings, Canvas.layer]))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
