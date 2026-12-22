import { Effect, Fiber, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Message, Scene } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import type { Particles } from "arcadekit/particles"
import { bloom } from "./particles.ts"

const width = 860, height = 430

/** The pools are mutable and only for show, so they stay outside the model. The scene changes them with effects. */
const { sparks, trail } = bloom()
function advance(tick: number, held?: Vec2.Vec2) {
  const point = held ?? Vec2.make(430 + 273 * Math.sin(tick * .024), 179 + 108 * Math.sin(tick * .048))
  sparks.step(point)
  trail.step(point)
  if (!held && tick % 70 === 0) sparks.burst(point, 330)
}
const warmup = 38
for (let tick = 0; tick < warmup; tick++) advance(tick)

/** Drag across the sky to lead the ribbon. A tap scatters sparks where it lands. */
const Pad = Input.actions("bloom", {
  touch: Input.button([Input.press({ surface: true })]),
  x: Input.axis([Input.pointer("x", { surface: true })]),
  y: Input.axis([Input.pointer("y", { surface: true })])
})
class Burst extends Message.make("Burst") {}
class Clear extends Message.make("Clear") {}
class Pause extends Message.make("Pause") {}
class Counted extends Message.make("Counted", { input: { count: Schema.Int, dropped: Schema.Int } }) {}

/** Change the pools once this tick commits, and tell the scene what they hold now. */
const change = (edit: () => void) => Effect.sync(() => {
  edit()
  return new Counted({ count: sparks.count, dropped: sparks.dropped })
})
const pointed = ({ x, y }: { readonly x: number; readonly y: number }) =>
  Vec2.make((x + 1) / 2 * width, (y + 1) / 2 * height)

const NightBloom = Scene.local({
  name: "NightBloom",
  model: Schema.Struct({ paused: Schema.Boolean, tick: Schema.Int, count: Schema.Int, dropped: Schema.Int }),
  messages: [Burst, Clear, Pause, Counted],
  input: Pad
})
const NightBloomLogic = NightBloom.logic({
  init: () => ({
    paused: matchMedia("(prefers-reduced-motion: reduce)").matches,
    tick: warmup, count: sparks.count, dropped: sparks.dropped
  }),
  update: {
    Burst: $ => $.run(change(() => { sparks.burst(Vec2.make(width / 2, height / 2), 500) })),
    Clear: $ => $.evolve({ tick: 1 }).run(change(() => {
      sparks.reset()
      trail.reset()
    })),
    Pause: $ => $.evolve({ paused: was => !was }),
    Counted: ($, { count, dropped }) => $.evolve({ count, dropped })
  },
  press: {
    touch($) {
      const at = pointed($.input)
      return $.run(change(() => {
        trail.reset()
        sparks.burst(at, 250)
      }))
    }
  },
  step($) {
    const { tick, paused } = $.model
    if (paused) return $
    const held = $.input.touch ? pointed($.input) : undefined
    return $.evolve({ tick: tick + 1 }).run(change(() => advance(tick, held)))
  }
})

const row = {} as Particles.Quad
const stars = Array.from({ length: 230 }, (_, i) => [
  i * 1837.7 % 860, i ** 2 * 3.789 % 430, .35 + i % 4 * .22
] as const)
const colors = new Map<number, string>()

function paint(ctx: CanvasRenderingContext2D) {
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

const Sky = Canvas.scene(NightBloomLogic).make({ size: [width, height], view: h => h.paint("sky", paint) })

const NightBloomView = Browser.scene(NightBloomLogic).make({
  view: (h, { paused, count, dropped }) => h.div(
    h.header(h.h1("Night Bloom"), h.output(`${count} sparks · ${dropped} dropped`)),
    h.viewport(Sky, { label: "Field of glowing sparks" }),
    h.nav(
      h.button.attr("id", "burst").on("click", new Burst()).children("Bloom"),
      h.button.attr("id", "pause").on("click", new Pause()).children(paused ? "Resume" : "Pause"),
      h.button.attr("id", "clear").on("click", new Clear()).children("Clear")
    )
  )
})

const bindings = Layer.provide(Input.layerBindings({ key: "particles" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(NightBloomView, document.getElementById("ui")!, { actions: [Pad], swallow: [] }))
    .pipe(Effect.provide(bindings))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
