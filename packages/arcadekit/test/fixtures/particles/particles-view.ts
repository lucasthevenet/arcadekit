import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Seat } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import type { Particles } from "arcadekit/particles"
import { bloom } from "./particles.ts"

const width = 860, height = 430

/** Drag across the sky to lead the ribbon. A tap scatters sparks where it lands. The page's buttons do the rest. */
const Pad = Input.actions("Bloom", {
  Touch: Input.button(),
  X: Input.axis(),
  Y: Input.axis(),
  Burst: Input.button(),
  Pause: Input.button(),
  Clear: Input.button()
})
const PadKeys = Input.bind(Pad, {
  Touch: [Input.pointerDown()],
  X: [Input.pointer("x")],
  Y: [Input.pointer("y")],
  Burst: [],
  Pause: [],
  Clear: []
})
const pointed = ({ X, Y }: { readonly X: number; readonly Y: number }) =>
  Vec2.make((X + 1) / 2 * width, (Y + 1) / 2 * height)

const warmup = 38

/** The whole page. Nothing of it is sent or played back, so its pools can change in place. */
class NightBloom extends Node.Service<NightBloom>()("NightBloom", {
  make: Effect.fnUntraced(function*() {
    const { sparks, trail } = bloom()
    const advance = (tick: number, held?: Vec2.Vec2) => {
      const point = held ?? Vec2.make(430 + 273 * Math.sin(tick * .024), 179 + 108 * Math.sin(tick * .048))
      sparks.step(point)
      trail.step(point)
      if (!held && tick % 70 === 0) sparks.burst(point, 330)
    }
    for (let tick = 0; tick < warmup; tick++) advance(tick)

    const tick = yield* Node.state(warmup)
    const paused = yield* Node.state(matchMedia("(prefers-reduced-motion: reduce)").matches)
    const counts = yield* Node.state({ count: sparks.count, dropped: sparks.dropped })
    /** Change the pools, then say how many sparks there are. */
    const change = (edit: () => void) => Effect.suspend(() => {
      edit()
      return counts.set({ count: sparks.count, dropped: sparks.dropped })
    })
    yield* Node.connect(Seat.anyone.pressed(Pad.Touch), Effect.fnUntraced(function*({ by }) {
      const at = pointed(yield* Seat.of(by).read(Pad))
      yield* change(() => {
        trail.reset()
        sparks.burst(at, 250)
      })
    }))
    yield* Node.connect(Seat.anyone.pressed(Pad.Burst), () => change(() => {
      sparks.burst(Vec2.make(width / 2, height / 2), 500)
    }))
    yield* Node.connect(Seat.anyone.pressed(Pad.Pause), () => paused.update(was => !was))
    yield* Node.connect(Seat.anyone.pressed(Pad.Clear), () => Effect.andThen(tick.set(1), change(() => {
      sparks.reset()
      trail.reset()
    })))
    yield* Node.process(Effect.gen(function*() {
      if (yield* paused.get) return
      const now = yield* tick.get
      let held: Vec2.Vec2 | undefined
      for (const player of yield* Seat.all) {
        const pad = yield* Seat.of(player).read(Pad)
        if (pad.Touch) held = pointed(pad)
      }
      yield* change(() => advance(now, held))
      yield* tick.set(now + 1)
    }))
    yield* Canvas.paint(h => h.paint("sky", ctx => paint(ctx, { sparks, trail })))
    return { paused: paused.get, counts: counts.get }
  })
}) {}
const sky = Browser.surface(NightBloom, { size: [width, height], label: "Field of glowing sparks" })

const row = {} as Particles.Quad
const stars = Array.from({ length: 230 }, (_, i) => [
  i * 1837.7 % 860, i ** 2 * 3.789 % 430, .35 + i % 4 * .22
] as const)
const colors = new Map<number, string>()

function paint(ctx: CanvasRenderingContext2D, { sparks, trail }: ReturnType<typeof bloom>) {
  const sky = ctx.createRadialGradient(465, 185, 5, 430, 200, 480)
  sky.addColorStop(0, "#2d1c57")
  sky.addColorStop(1, "#060d23")
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = "#c8e8ff"
  for (const [x, y, r] of stars) ctx.fillRect(x, y, r, r)
  ctx.save()
  ctx.globalCompositeOperation = "lighter"
  ctx.fillStyle = "#6fd9ff"
  trail.forEach((x, y, strength) => {
    ctx.beginPath()
    ctx.arc(x, y, strength * 8, 0, 2 * Math.PI)
    ctx.globalAlpha = strength
    ctx.fill()
  })
  for (let i = 0; i < sparks.count; i++) {
    sparks.write(row, i)
    if (!colors.has(row.tint)) colors.set(row.tint, "#" + row.tint.toString(16).padStart(6, "0"))
    ctx.fillStyle = colors.get(row.tint)!
    ctx.save()
    ctx.translate(row.x + row.width / 2, row.y + row.height / 2)
    ctx.rotate(row.rotation)
    ctx.globalAlpha = row.alpha * .065
    ctx.beginPath()
    ctx.arc(0, 0, row.width * 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = row.alpha
    ctx.fillRect(-row.width, -1, row.width * 2, 2)
    ctx.restore()
  }
  ctx.restore()
}

const NightBloomView = Browser.node(NightBloom, Effect.fnUntraced(function*(h, bloom) {
  const { count, dropped } = yield* bloom.counts, paused = yield* bloom.paused
  return h.div(
    h.header(h.h1("Night Bloom"), h.output(`${count} sparks · ${dropped} dropped`)),
    h.viewport(sky),
    h.nav(
      h.button.attr("id", "burst").on("click", Pad.Burst).children("Bloom"),
      h.button.attr("id", "pause").on("click", Pad.Pause).children(paused ? "Resume" : "Pause"),
      h.button.attr("id", "clear").on("click", Pad.Clear).children("Clear")
    )
  )
}))

const bindings = Layer.provide(Input.layerStore({ key: "particles" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(NightBloomView, document.getElementById("ui")!, { swallow: [] }).pipe(Effect.provide(Input.layer(PadKeys))))
    .pipe(Effect.provide([bindings, Canvas.layer]))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
