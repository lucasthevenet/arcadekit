import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Controls, hz, Theater } from "./timeline.ts"

function path(c: CanvasRenderingContext2D, fill: string, d: string) {
  c.fillStyle = fill
  c.fill(new Path2D(d))
}
function disc(c: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string) {
  c.beginPath()
  c.arc(x, y, r, 0, Math.PI * 2)
  c.fillStyle = fill
  c.fill()
}
/** Paint the crossing at one moment. `time` drives the water and the boat's sway, `t` everything the timeline moves. */
function draw(c: CanvasRenderingContext2D, t: Record<"x" | "y" | "moon" | "night" | "lights" | "sail", number>, time: number) {
  const gradient = c.createLinearGradient(0, 0, 0, 290)
  gradient.addColorStop(0, "#c66e82")
  gradient.addColorStop(1, "#ffcb88")
  c.fillStyle = gradient
  c.fillRect(0, 0, 900, 440)
  c.globalAlpha = t.night
  c.fillStyle = "#142343"
  c.fillRect(0, 0, 900, 440)
  for (let i = 0; i < 90; i++) disc(c, i * 263 % 900, (i * i * 61 + 9) % 202, i % 3 * .52 + .55, "#fff7d0")
  c.globalAlpha = 1
  disc(c, 210, 137 + t.night * 200, 59, "#fff1bd")
  const y = 317 - t.moon * 215
  disc(c, 612, y, 78, "#fefac018")
  disc(c, 612, y, 59, "#fefac028")
  disc(c, 612, y, 43, "#fff0c8")
  path(c, "#56517a","M0 179L131 80L235 193L392 96L630 242L768 124L900 212V294H0Z")
  path(c, "#353858","M0 92L207 246L317 166L445 226L540 164L690 227L861 107L900 144V304H0Z")
  path(c, "#192944","M0 148Q360 320 564 253T900 169V300H0Z")
  c.fillStyle = "#47738a"
  c.fillRect(0, 285, 900, 155)
  c.globalAlpha = t.night
  c.fillStyle = "#0b3551"
  c.fillRect(0, 285, 900, 155)
  for (let i = 0; i < 26; i++) {
    const w = 4 + i * 3.7
    c.fillStyle = i % 2 ? "#ffe4ad90" : "#e5ecf444"
    c.fillRect(612 - w / 2 + 16 * Math.cos(i * 13 + time * .05), 293 + 6 * i, w, 3)
  }
  c.globalAlpha = 1
  c.fillStyle = "#aeeef73d"
  for (let i = 0; i < 78; i++) c.fillRect(i * 127 % 890 + 9 * Math.sin(i + time * .04), 290 + i * 29 % 145, 12 + i % 31, 2)
  for (let i = 0; i < 5; i++) {
    c.save()
    c.translate(696 + i * 47, 286)
    const h = 26 + i * 7 % 22
    c.fillStyle = "#142036"
    c.fillRect(-20, -h, 40, h)
    path(c, "#6a3850", `M-26 ${-h}L0 ${-h-21}L26 ${-h}Z`)
    c.globalAlpha = t.lights
    for (const j of [-12, 4]) {
      c.fillStyle = "#ffdb81"
      c.fillRect(j, -h+8, 8, 12)
      c.fillStyle = "#ffdc8044"
      c.fillRect(j-2, 7, 8, 28)
    }
    c.restore()
  }
  c.save()
  c.translate(t.x, 341 + t.y + 3 * Math.sin(time / 13))
  c.rotate(.03 * Math.sin(time / 20))
  path(c, "#0a1f36","M-92-6L96-6L70 26H-60Z")
  path(c, "#e56246","M-91-7H95L88 2H-82Z")
  c.fillStyle = "#221f38"
  c.fillRect(-4, -148, 6, 145)
  path(c, "#f35f53","M0-146L42-134L0-124Z")
  c.scale(.04 + .96 * t.sail, 1)
  path(c, "#fff5d8","M-10-134Q-80-80-76-16H-10Z")
  path(c, "#edb989","M8-123L79-19H8Z")
  c.restore()
}

/** The page: the theater, and the lake that it plays on. */
class Lake extends Node.Service<Lake>()("Lake", {
  make: Effect.fnUntraced(function*() {
    const theater = yield* Theater.add("Theater")
    const { values, at } = theater.crossing
    yield* Canvas.paint(h => Effect.map(Effect.all([Effect.all(values), at]), ([values, at]) =>
      h.paint("lake", ctx => draw(ctx, values, at * hz))))
    return theater
  })
}) {}
const picture = Browser.surface(Lake, { size: [900, 440], label: "A sailboat crossing a mountain lake at moonrise" })

const LakeView = Browser.node(Lake, Effect.fnUntraced(function*(h, theater) {
  const { crossing } = theater, { duration } = crossing
  const at = yield* crossing.at, playing = yield* crossing.playing, over = (yield* crossing.left) === 0
  return h.main(
    h.header(h.h1("Moonrise Crossing"), h.output.attrs({ id: "cue", "aria-live": "polite" }).children(yield* theater.cue)),
    h.viewport(picture),
    h.div(
      h.input.attrs({ id: "seek", type: "range", "aria-label": "Timeline", min: "0", max: String(Math.round(duration * hz)) })
        .value(String(Math.round(at * hz))).on("input", ({ value }) => theater.seek(Number(value))),
      h.output.attr("id", "time").children(at.toFixed(1) + " / " + duration.toFixed(1) + " s")
    ),
    h.footer(
      h.button.attr("id", "toggle").on("click", Controls.Toggle)
        .children(playing ? "Pause" : over ? "Play" : "Resume"),
      h.button.attr("id", "reset").on("click", Controls.Replay).children("Replay"),
      h.button.attr("id", "skip").disabled(over).on("click", Controls.Skip).children("Skip to harbor")
    )
  )
}))

const input = Layer.merge(
  Input.layer(Input.bind(Controls, { Toggle: [], Replay: [], Skip: [] })),
  Layer.provide(Input.layerStore({ key: "timeline" }), KeyValueStore.layerMemory)
)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(LakeView, document.getElementById("game")!, { swallow: [] }))
    .pipe(Effect.provide([input, Canvas.configure({ pixelRatio: 2 }).layer]))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
