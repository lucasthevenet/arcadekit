import { Effect, Schema } from "effect"
import { Html, HtmlSubscription } from "effect/ui/html"
import { Browser, BrowserHost, Canvas, Renderer } from "arcadekit/browser"
import { Cancel, Cast, islands, Reset, Skybloom, Spells, validTarget, type Island, type Model } from "./abilities.ts"
import { garden, height, width } from "./skybloom-art.ts"

type Spell = typeof Spells.id.Type
type Frame = Renderer.Frame<typeof Skybloom.spec>
const names = ["left", "middle", "right"]
const spells = ["Rain", "Sunbeam", "Bloom"] as const
const hz = Skybloom.spec.clock.hz

const Target = Schema.Literals(islands)
const Actions = Schema.Union(Skybloom.spec.actions)
const Aim = Schema.TaggedStruct("Aim", { target: Target })
const Grown = Schema.TaggedStruct("Grown", { target: Target })
const request = (id: Spell, target: Island): typeof Spells.request.Type =>
  id === "Bloom" ? { _tag: "Bloom" } : { _tag: id, target }

function spell(m: Model, selected: Island, id: Spell) {
  const { active, resources, timers } = m.spells
  const cast = active?.request
  const target = m.trees[selected]
  const done = m.bloomedAt !== null
  const blooming = cast?._tag === "Bloom"
  const status = Spells.status(m.spells, id)
  const valid = validTarget(m, request(id, selected))
  const running = cast?._tag === id
  const disabled = !valid || !status.ready
  let label = "Ready", progress = 0
  if (done) label = "Complete"
  else if (running && active) {
    const spec = Spells.get(id)
    const frames = (spec.windup ?? 0) + (spec.channel ? (spec.channel.pulses - 1) * spec.channel.every : 0) + 1
    progress = active.elapsed / frames
    label = active.elapsed <= (spec.windup ?? 0) ? "Casting…" : "Channeling…"
  } else if (id === "Bloom" && resources.light < 9) label = blooming ? "Casting…" : "Needs 9 light"
  else if (!valid) label = id === "Rain" ? "Watered" : target.growth === 3 ? "Grown" : "Water first"
  else if (active) label = "Casting " + cast!._tag
  else if (status.failure && "remaining" in status.failure && status.failure.remaining) {
    const delay = Math.max(status.cooldown, status.shared, m.spells.recovery, status.charges === 0 ? status.recharge : 0)
    label = "Ready in " + (Math.ceil(delay * 10 / hz) / 10).toFixed(1) + "s"
  } else if (id === "Rain") label = status.charges === 1 ? "1 charge" : "2 charges"
  else if (id === "Sunbeam") label = "3 pulses"
  else label = "Spend 9 light"
  if (id === "Rain" && timers.Rain.recharge) {
    progress = 1 - timers.Rain.recharge / Spells.get("Rain").charges!.recharge!
  }
  return { disabled, label, progress, running }
}

// The chosen island is local to this player. Only Cast carries a target into the simulation.
const Garden = Html.component({
  name: "Garden", props: Skybloom.spec.model, model: Target,
  message: Schema.Union([Aim, Grown, Actions]), events: Schema.Union([Target, Actions])
}).make({
  init: () => 0,
  onPropsChange: (m, previous) => {
    const last = previous.spells.active?.request
    if (last?._tag === "Sunbeam" && !m.spells.active && m.trees[last.target].growth === 3) {
      return Grown.make({ target: last.target })
    }
  },
  update: ($, message) => {
    switch (message._tag) {
      case "Aim": return $.set(message.target).emit(message.target)
      case "Grown": {
        const next = islands.find(i => $.props.trees[i].growth < 3)
        return $.model === message.target && next !== undefined ? $.set(next).emit(next) : $
      }
      case "Reset": return $.set(0).emit(0, message)
      default: return $.emit(message)
    }
  },
  subscriptions: ({ model, props }) => [
    HtmlSubscription.onDocument("keydown", e => {
      if (e.repeat || e.alt || e.meta || e.ctrl || e.composing || e.editable) return
      const active = props.spells.active?.request
      if (e.code === "KeyR") return new Reset()
      if (e.code === "Escape" && active?._tag === "Sunbeam") return new Cancel()
      if (e.code === "ArrowRight" || e.code === "ArrowLeft") {
        if (props.bloomedAt !== null || active?._tag === "Bloom") return
        return Aim.make({ target: islands[(model + (e.code === "ArrowRight" ? 1 : 2)) % 3]! })
      }
      const id = spells.find((_, i) => e.code === "Digit" + (i + 1))
      if (id && !spell(props, model, id).disabled) return new Cast({ request: request(id, model) })
    }, { preventDefault: true })
  ],
  view: (h, selected) => {
    const m = h.props
    const { active, resources } = m.spells
    const cast = active?.request
    const target = m.trees[selected]
    const done = m.bloomedAt !== null
    const blooming = cast?._tag === "Bloom"
    const hint = done ? "Garden restored! All three trees are in bloom." :
      blooming ? "Bloom is opening every flower…" :
      cast?._tag === "Sunbeam" ? "Channeling Sunbeam over the " + names[cast.target] + " island…" :
      resources.light === 9 ? "Your sunlight is full. Cast Bloom to wake the garden." :
      target.growth === 3 ? "Choose another island to grow its tree." :
      target.wateredAt === null ? "Cast Rain to water the highlighted sapling." :
      "Cast Sunbeam to grow the watered sapling."
    const icon = (name: string, size = 64) => h.svg.attrs({ viewBox: "0 0 " + size + " " + size, "aria-hidden": "true" })
      .children(h.use.attr("href", "#icon" + name))
    return h.div.class("hud", done && "won").children(
      h.header(
        h.div.class("logo").children(icon("Logo", 60), h.h1("Skybloom")),
        h.div.class("stats").children(
          h.div.class("meter").attr("aria-label", "Sunlight").children(
            icon("Sunbeam"), h.span("Sunlight"),
            h.div.class("pips").children(Array.from({ length: 9 }, (_, i) =>
              h.i.attr("id", "pip" + i).class(i < resources.light && "lit")
            )),
            h.span(h.span.attr("id", "light").children(String(resources.light)), " / 9")
          ),
          h.button.attrs({ id: "reset", title: "Restart (R)", "aria-label": "Restart" })
            .on("click", new Reset()).children(icon("Reset", 24))
        )
      ),
      h.div.class("islands").children(islands.map(i => {
        const tree = m.trees[i]
        const label = names[i] + " island, " + (done ? "blooming" : tree.wateredAt === null ? "dry" :
          tree.growth === 3 ? "grown" : "watered, growth " + tree.growth + " of 3")
        return h.button.attrs({
          id: "island" + i, "aria-label": label, "aria-pressed": !done && !blooming && selected === i ? "true" : "false"
        }).disabled(done || blooming).on("click", Aim.make({ target: i }))
      })),
      h.div.class("message").children(
        h.span.attrs({ id: "hint", role: "status" }).children(hint),
        h.button.attrs({ id: "cancel", hidden: cast?._tag === "Sunbeam" ? undefined : "" }).on("click", new Cancel()).children("Cancel"),
        h.button.attrs({ id: "again", hidden: done ? undefined : "" }).on("click", new Reset()).children("Play again")
      ),
      h.div.class("spells").children(spells.map((id, i) => {
        const { disabled, label, progress, running } = spell(m, selected, id)
        return h.button.class("spell", running && "casting").attr("id", id).disabled(disabled)
          .style({ "--progress": progress.toFixed(3) }).on("click", new Cast({ request: request(id, selected) })).children(
            icon(id), h.span(h.strong(id), h.small.attr("id", id + "State").children(label)), h.kbd(String(i + 1))
          )
      }))
    )
  }
})

export const play = Effect.scoped(Effect.gen(function*() {
  const canvas = document.querySelector("canvas")!
  const reduced = matchMedia("(prefers-reduced-motion: reduce)")
  const paint = garden()
  let selected: Island = 0
  const Controls = Browser.scene(Skybloom).make({
    view: (h, m) => Garden(h, {
      props: m,
      onEmit: event => {
        if (typeof event !== "number") return event
        selected = event
      }
    })
  })
  const renderer = Renderer.define<null, Frame, Canvas.CanvasUnavailable>({
    draw: null,
    open: (surface, size) => Effect.gen(function*() {
      const c = surface.getContext("2d")
      if (!c) return yield* Effect.fail(new Canvas.CanvasUnavailable())
      const resize = ([w, h]: Renderer.Size) => {
        surface.width = w
        surface.height = h
        c.setTransform(w / width, 0, 0, h / height, 0, 0)
      }
      resize(size)
      return {
        resize,
        present(batches) {
          for (const batch of batches) for (const frame of batch.nodes) {
            paint(c, frame, selected, reduced.matches)
          }
        }
      }
    })
  })
  const screen = renderer.scene(Skybloom).make({ size: [width * 2, height * 2], view: (_, frame) => frame })
  const host = yield* BrowserHost.mountEffect(screen, {}, canvas)
  yield* BrowserHost.attach(Controls, host, document.getElementById("ui")!)
  yield* host.awaitExit
}))
