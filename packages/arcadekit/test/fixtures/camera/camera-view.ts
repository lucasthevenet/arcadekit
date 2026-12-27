import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { map, Pad, PadKeys, surface, type Trail, TwinTrails } from "./camera.ts"

const forest = document.createElement("canvas")
forest.width = 1920
forest.height = 960
const g = forest.getContext("2d")!
g.fillStyle = "#91c96a"
g.fillRect(0, 0, forest.width, forest.height)
function dot(c: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  c.fillStyle = color
  c.beginPath()
  c.arc(x, y, r, 0, 2 * Math.PI)
  c.fill()
}

let seed = 17
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
for (let i = 0; i < 1600; i++) {
  const x = rand() * 1920, y = rand() * 960
  dot(g, x, y, rand() * 16, "#82bf67")
  dot(g, x + 6, y, 2, "#ffed94")
}
const path = new Path2D("M-40 740 C300 740 520 240 900 380 S1280 620 1470 360 S1800 100 1970 360 M910 -40 Q1100 470 660 1000")
for (const [width, color] of [[90, "#c9d775"], [77, "#d7ac6e"], [68, "#ffe2a2"]] as const) {
  g.strokeStyle = color
  g.lineWidth = width
  g.stroke(path)
}
g.setLineDash([9, 12])
g.lineWidth = 4
g.strokeStyle = "#eabe83"
g.stroke(path)
g.setLineDash([])
g.lineWidth = 130
for (let i = 0; i < 800; i++) {
  const x = rand() * 1920, y = rand() * 960, r = 12 + rand() * 26
  if (g.isPointInStroke(path, x, y)) continue
  dot(g, x + 6, y + 9, r, "#34563948")
  dot(g, x, y, r, "#16624d")
  dot(g, x - 2, y - 6, r * .87, rand() < .4 ? "#46a353" : "#28895a")
  dot(g, x - r * .3, y - r * .58, r * .39, "#6dbd57")
}

function paint(ctx: CanvasRenderingContext2D, trails: readonly Trail[]) {
  ctx.fillStyle = "#142f2d"
  ctx.fillRect(0, 0, 960, 480)
  for (const { camera } of trails) Canvas.withCamera(ctx, camera, () => {
    ctx.drawImage(forest, 0, 0)
    for (const { goal, color, at, heading } of trails) {
      dot(ctx, goal.x, goal.y, 11, "#fff")
      dot(ctx, goal.x, goal.y, 8, color)
      ctx.save()
      ctx.translate(at.x, at.y)
      ctx.rotate(heading)
      ctx.fillStyle = "#123333"
      ctx.fillRect(-18, -18, 36, 36)
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.roundRect(-23, -14, 46, 28, 9)
      ctx.fill()
      ctx.fillStyle = "#245252"
      ctx.fillRect(0, -11, 9, 22)
      for (const y of [-8, 8]) dot(ctx, 19, y, 3, "#fffbc9")
      ctx.restore()
    }
  })
  ctx.fillStyle = "#142f2d"
  ctx.fillRect(365, 345, 230, 120)
  Canvas.withCamera(ctx, map, () => { ctx.drawImage(forest, 0, 0) })
  for (const { camera, color, at } of trails) {
    const p = map.worldToScreen(at)
    const a = map.worldToScreen(camera.visible.min), b = map.worldToScreen(camera.visible.max)
    ctx.strokeStyle = color
    ctx.lineWidth = 3
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y)
    dot(ctx, p.x, p.y, 7, "#142f2d")
    dot(ctx, p.x, p.y, 5, color)
  }
}

/** The page and its picture. Both cameras see both rovers, so one paint draws the park once for each camera. */
class Park extends Node.Service<Park>()("Park", {
  make: Effect.fnUntraced(function*() {
    const page = yield* TwinTrails.add("Trails")
    yield* Canvas.paint(h => Effect.map(page.trails, trails => h.paint("park", ctx => paint(ctx, trails))))
    return page
  })
}) {}
const picture = Browser.surface(Park, { size: [surface.width, surface.height], label: "Park with two rovers and a shared map" })

const ParkView = Browser.node(Park, Effect.fnUntraced(function*(h, page) {
  const trails = yield* page.trails, active = yield* page.active
  const { at } = trails[active]!
  return h.main(
    h.header(
      h.h1("Twin Trails"),
      h.output(`${active ? "Blue" : "Red"} · ${Math.round(at.x)}, ${Math.round(at.y)}`)
    ),
    h.viewport(picture),
    h.nav(
      h.button.attr("id", "mode").on("click", Pad.Split).children(trails.length === 1 ? "Split view" : "Solo view"),
      h.button.attr("id", "shake").on("click", Pad.Shake).children("Shake camera"),
      h.label("Zoom ", h.input.attrs({ type: "range", min: "0.6", max: "2", step: "0.1" }).value(String(yield* page.zoom))
        .on("input", ({ value }) => page.zoomTo(Number(value))))
    ),
    h.p("Tap a trail to drive. Tap the map to send the selected rover farther away.")
  )
}))

const bindings = Layer.provide(Input.layerStore({ key: "camera" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(ParkView, document.getElementById("game")!, { swallow: [] }).pipe(Effect.provide(Input.layer(PadKeys))))
    .pipe(Effect.provide([bindings, Canvas.layer]))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
