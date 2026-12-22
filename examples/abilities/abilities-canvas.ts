/**
 * What the standalone page runs: the painted garden, the keeper's HUD around it, and the tree that joins them.
 *
 * The canvas belongs to the local scene, because what it draws includes the island the keeper is aiming at. It
 * reads the garden itself through the session below.
 */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions } from "arcadekit"
import { Canvas, Screen } from "arcadekit/browser"
import {
  Again, Aim, asked, type Island, islands, Keys, nothing, Skybloom, Spells, spells, Stop, Throw, validTarget,
  type Model, type Spell, GardenLogic
} from "./abilities.ts"
import { garden, height, width } from "./skybloom-art.ts"

const names = ["left", "middle", "right"]
const hz = 60

/** How one spell button reads: whether it can be cast now, what it says and how far its bar has run. */
function spell(m: Model, selected: Island, id: Spell) {
  const { active, resources, timers } = m.spells
  const cast = active?.request
  const target = m.trees[selected]
  const done = m.bloomedAt !== null
  const blooming = cast?._tag === "Bloom"
  const status = Spells.status(m.spells, id)
  const valid = validTarget(m, asked(id, selected))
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

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)")

const paint = garden()
const motion = reduced()

export const GardenPanel = Canvas.configure({ pixelRatio: 2 }).scene(GardenLogic).make({
  size: [width, height],
  // The run's own clock: a garden that started over draws from its first tick, not the page's.
  view: (h, seen) =>
    h.paint("islands", ctx =>
      paint(ctx, h.get(Skybloom) ?? nothing, { tick: h.tick - seen.opened, alpha: h.alpha }, seen.selected,
        motion.matches))
})

export const GardenView = Screen.scene(GardenLogic).make({
  view: (h, seen) => {
    const m = h.get(Skybloom) ?? nothing
    const selected = seen.selected
    const { active, resources } = m.spells
    const cast = active?.request
    const target = m.trees[selected]
    const done = m.bloomedAt !== null
    const blooming = cast?._tag === "Bloom"
    const hint = done ? "Garden restored! All three trees are in bloom."
      : blooming ? "Bloom is opening every flower…"
      : cast?._tag === "Sunbeam" ? "Channeling Sunbeam over the " + names[cast.target] + " island…"
      : resources.light === 9 ? "Your sunlight is full. Cast Bloom to wake the garden."
      : target.growth === 3 ? "Choose another island to grow its tree."
      : target.wateredAt === null ? "Cast Rain to water the highlighted sapling."
      : "Cast Sunbeam to grow the watered sapling."
    const icon = (name: string, size = 64) =>
      h.svg.attrs({ viewBox: "0 0 " + size + " " + size, "aria-hidden": "true" })
        .children(h.use.attr("href", "#icon" + name))
    return h.div.class("hud", done && "won").children(
      h.viewport(GardenPanel, { label: "Three floating islands. Select an island and cast a spell." }),
      h.header(
        h.div.class("logo").children(icon("Logo", 60), h.h1("Skybloom")),
        h.div.class("stats").children(
          h.div.class("meter").attr("aria-label", "Sunlight").children(
            icon("Sunbeam"),
            h.span("Sunlight"),
            h.div.class("pips").children(
              Array.from({ length: 9 }, (_, i) => h.i.attr("id", "pip" + i).class(i < resources.light && "lit"))
            ),
            h.span(h.span.attr("id", "light").children(String(resources.light)), " / 9")
          ),
          h.button.attrs({ id: "reset", title: "Restart (R)", "aria-label": "Restart" })
            .on("click", new Again()).children(icon("Reset", 24))
        )
      ),
      h.div.class("islands").children(islands.map(i => {
        const tree = m.trees[i]
        const label = names[i] + " island, " + (done ? "blooming"
          : tree.wateredAt === null ? "dry"
          : tree.growth === 3 ? "grown"
          : "watered, growth " + tree.growth + " of 3")
        return h.button.attrs({
          id: "island" + i,
          "aria-label": label,
          "aria-pressed": !done && !blooming && selected === i ? "true" : "false"
        }).disabled(done || blooming).on("click", new Aim({ at: i }))
      })),
      h.div.class("message").children(
        h.span.attrs({ id: "hint", role: "status" }).children(hint),
        h.button.attrs({ id: "cancel", hidden: cast?._tag === "Sunbeam" ? undefined : "" })
          .on("click", new Stop()).children("Cancel"),
        h.button.attrs({ id: "again", hidden: done ? undefined : "" })
          .on("click", new Again()).children("Play again")
      ),
      h.div.class("spells").children(spells.map((id, i) => {
        const { disabled, label, progress, running } = spell(m, selected, id)
        return h.button.class("spell", running && "casting").attr("id", id).disabled(disabled)
          .style({ "--progress": progress.toFixed(3) })
          .on("click", new Throw({ id }))
          .children(
            icon(id),
            h.span(h.strong(id), h.small.attr("id", id + "State").children(label)),
            h.kbd(String(i + 1))
          )
      }))
    )
  }
})

const bindings = Layer.provide(Actions.layerBindings({ key: "abilities" }), KeyValueStore.layerMemory)

/** Mount the page and run it until the tab goes away. */
export const start = () => {
  const screen = Screen.run(GardenView, document.getElementById("ui")!, { actions: [Keys] })
  const fiber = Effect.runFork(Effect.scoped(Effect.provide(screen, bindings)))
  window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
}
