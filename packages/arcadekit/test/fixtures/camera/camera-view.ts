import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Seat } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { colors, Eye, Pad, PadKeys, park, parts, Rover, size } from "./camera.ts"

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

/** The park with every rover in it. */
const rovers = (all: Effect.Effect<readonly { readonly color: string; readonly rover: typeof Rover.Service }[]>) => Canvas.paint(h =>
  Effect.gen(function*() {
    const seen = yield* Effect.forEach(yield* all, ({ color, rover }) => Effect.map(
      Effect.all([rover.shown, rover.goal, rover.heading]), ([at, goal, heading]) => ({ color, at, goal, heading })
    ))
    return h.paint("park", ctx => {
      ctx.drawImage(forest, 0, 0)
      for (const { goal, color, at, heading } of seen) {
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
  }))

type Driven = Effect.Success<Parameters<typeof rovers>[0]>
type Part = typeof parts.map
interface SideProps {
  readonly part: Part
  readonly color: string
  readonly start: Vec2.Vec2
  readonly zoom: Node.Reading<number>
  readonly all: Effect.Effect<Driven>
}
/** What is seen of the park beside one rover. */
class Side extends Node.Service<Side>()("Side", {
  make: Effect.fnUntraced(function*({ part, color, start, zoom, all }: SideProps) {
    yield* Draw2D.viewport(part)
    const rover = yield* Rover.add("Rover", { start })
    yield* rovers(all)
    return { part, color, rover, camera: yield* Eye.add("Eye", { rover, zoom }) }
  })
}) {}

/** All of the park, with what each side shows of it. */
class ParkMap extends Node.Service<ParkMap>()("ParkMap", {
  make: Effect.fnUntraced(function*({ sides }: { readonly sides: Effect.Effect<readonly (typeof Side.Service)[]> }) {
    yield* Draw2D.viewport(parts.map)
    yield* Canvas.paint(h => Effect.map(Effect.flatMap(sides, Effect.forEach(({ color, rover, camera }) => Effect.map(
      Effect.all([rover.shown, camera.visible]), ([at, visible]) => ({ color, at, visible })
    ))), marks => h.paint("marks", ctx => {
      ctx.drawImage(forest, 0, 0)
      for (const { color, at, visible: { min, max } } of marks) {
        ctx.strokeStyle = color
        ctx.lineWidth = 26
        ctx.strokeRect(min.x, min.y, max.x - min.x, max.y - min.y)
        dot(ctx, at.x, at.y, 61, "#142f2d")
        dot(ctx, at.x, at.y, 44, color)
      }
    })))
    return { part: parts.map, camera: yield* Draw2D.Camera.add("Camera", { limits: park, zoom: "fit" }) }
  })
}) {}

const inside = ({ x, y, width, height }: Part, at: Vec2.Vec2) => at.x >= x && at.y >= y && at.x < x + width && at.y < y + height

/** The page and its picture. Nothing here is simulated or saved. */
class Park extends Node.Service<Park>()("Park", {
  make: Effect.fnUntraced(function*() {
    const zoom = yield* Node.state(1), active = yield* Node.state(0)
    yield* Draw2D.Rect.add("Ground", { x: 0, y: 0, width: size[0], height: size[1], fill: "#142f2d" })
    const sides = yield* Node.group("Sides", Side)
    // Every side is a picture of its own, so what lies over them is one too.
    yield* Node.box("Frame", Draw2D.layer, Draw2D.Rect.add("Edge", { x: 365, y: 345, width: 230, height: 120, fill: "#142f2d" }))
    const map = yield* ParkMap.add("Map", { sides: sides.all })
    const open = Effect.fnUntraced(function*(split: boolean) {
      yield* sides.free()
      for (const [i, part] of (split ? parts.halves : parts.whole).entries()) {
        yield* sides.spawn({ part, color: colors[i]!, start: Vec2.make(440 + 900 * i, 465), zoom: zoom.get, all: sides.all })
      }
      yield* active.set(0)
    })
    yield* open(true)
    const selected = Effect.map(Effect.all([sides.all, active.get]), ([all, at]) => all[at]!)

    yield* Node.connect(Seat.anyone.pressed(Pad.Tap), Effect.fnUntraced(function*() {
      const at = yield* Browser.pointer
      if (!at) return
      // The map lies over the sides.
      if (inside(map.part, at)) return yield* (yield* selected).rover.drive(yield* map.camera.screenToWorld(at))
      for (const [index, { part, rover, camera }] of (yield* sides.all).entries()) {
        if (!inside(part, at)) continue
        yield* active.set(index)
        return yield* rover.drive(yield* camera.screenToWorld(at))
      }
    }))
    yield* Node.connect(Seat.anyone.pressed(Pad.Split), Effect.fnUntraced(function*() {
      yield* open((yield* sides.all).length === 1)
    }))
    yield* Node.connect(Seat.anyone.pressed(Pad.Shake), Effect.fnUntraced(function*() {
      yield* (yield* selected).camera.shake({ amplitude: 14, duration: "500 millis" })
    }))
    return {
      zoom: zoom.get, zoomTo: zoom.set, active: active.get, split: Effect.map(sides.all, all => all.length > 1),
      at: Effect.flatMap(selected, ({ rover }) => rover.at)
    }
  })
}) {}
const picture = Browser.surface(Park, { size, label: "Park with two rovers and a shared map" })

const ParkView = Browser.node(Park, Effect.fnUntraced(function*(h, page) {
  const at = yield* page.at
  return h.main(
    h.header(
      h.h1("Twin Trails"),
      h.output(`${(yield* page.active) ? "Blue" : "Red"} · ${Math.round(at.x)}, ${Math.round(at.y)}`)
    ),
    h.viewport(picture),
    h.nav(
      h.button.attr("id", "mode").on("click", Pad.Split).children((yield* page.split) ? "Solo view" : "Split view"),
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
