/**
 * What the standalone page runs: the painted garden and the keeper's HUD around it.
 *
 * Which island the keeper is aiming at is this machine's, so a visit, which is a node of the page, keeps it beside the
 * session, and moves the aim on when a sunbeam finishes a tree. The visit also paints the garden, because the picture
 * shows the aim.
 */
import { Effect, Fiber, Layer, Option } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Seat, Session } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import {
  asked, Controls, type Garden, type Island, islands, Keeper, Pulsed, SkybloomGame, Spells, spells, validTarget, type Spell
} from "./abilities.ts"
import { garden, height, width } from "./skybloom-art.ts"

const paint = garden()
const motion = matchMedia("(prefers-reduced-motion: reduce)")

/** One visit to the garden: the session, and where the keeper of this machine is aiming. */
class Visit extends Node.Service<Visit>()("Visit", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Skybloom", Session.local(SkybloomGame))
    const selected = yield* Node.state<Island>(0)
    const garden = match.read(sky => sky.garden)
    /** Aiming is refused while Bloom is opening the garden. */
    const aim = Effect.fnUntraced(function*(at: Island) {
      const now = Option.getOrUndefined(yield* garden)
      if (now && now.bloomedAt === null && now.spells.active?.request._tag !== "Bloom") yield* selected.set(at)
    })
    yield* Node.connect(Seat.anyone.pressed(Controls.Aim), ({ data: { at } }) => aim(at))
    yield* Node.connect(Seat.anyone.pressed(Controls.Left), () =>
      Effect.flatMap(selected.get, at => aim(islands[(at + 2) % 3]!)))
    yield* Node.connect(Seat.anyone.pressed(Controls.Right), () =>
      Effect.flatMap(selected.get, at => aim(islands[(at + 1) % 3]!)))
    for (const id of spells) {
      yield* Node.connect(Seat.anyone.pressed(Controls[id]), () =>
        Effect.flatMap(selected.get, at => Seat.of(Seat.first).press(Keeper.Cast({ request: asked(id, at) }))))
    }
    yield* Node.connect(Seat.anyone.pressed(Controls.Stop), Effect.fnUntraced(function*() {
      const active = Option.map(yield* garden, now => now.spells.active?.request._tag)
      if (Option.contains(active, "Sunbeam")) yield* Seat.of(Seat.first).press(Keeper.Cancel)
    }))
    // A sunbeam that finished its tree moves the aim to the next sapling that still needs one.
    yield* Node.connect(match.heard(Pulsed), Effect.fnUntraced(function*({ pulse: { request } }) {
      if (request._tag !== "Sunbeam" || (yield* selected.get) !== request.target) return
      const { trees } = Option.getOrThrow(yield* garden)
      if (trees[request.target]!.growth < 3) return
      const next = islands.find(at => trees[at]!.growth < 3)
      if (next !== undefined) yield* selected.set(next)
    }))
    yield* Canvas.paint(Effect.fnUntraced(function*(h) {
      const now = Option.getOrUndefined(yield* match.predicted(sky => sky.garden)), at = yield* selected.get
      return now ? h.paint("islands", ctx => paint(ctx, now, h.alpha, at, motion.matches)) : null
    }))
    return { match, selected: selected.get }
  })
}) {}

/** Starting over is a new visit, with a garden of its own. */
class Skykeeper extends Node.Service<Skykeeper>()("Skykeeper", {
  make: Effect.fnUntraced(function*() {
    const visits = yield* Node.group("Visits", Visit)
    yield* visits.spawn()
    yield* Node.connect(Seat.anyone.pressed(Controls.Restart), () => Effect.andThen(visits.free(), visits.spawn()))
  })
}) {}

const GardenPanel = Browser.surface(Visit, { size: [width, height] })

const names = ["left", "middle", "right"]
const hz = 60

/** How one spell button reads: whether it can be cast now, what it says and how far its bar has run. */
function spell(m: Garden, selected: Island, id: Spell) {
  const { active, resources, timers } = m.spells
  const cast = active?.request
  const target = m.trees[selected]!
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

const VisitView = Browser.node(Visit, Effect.fnUntraced(function*(h, visit) {
  const m = Option.getOrUndefined(yield* visit.match.predicted(sky => sky.garden)), selected = yield* visit.selected
  if (!m) return h.p("Waking the garden…")
  const { active, resources } = m.spells
  const cast = active?.request
  const target = m.trees[selected]!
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
          .on("click", Controls.Restart).children(icon("Reset", 24))
      )
    ),
    h.div.class("islands").children(islands.map(i => {
      const tree = m.trees[i]!
      const label = names[i] + " island, " + (done ? "blooming"
        : tree.wateredAt === null ? "dry"
        : tree.growth === 3 ? "grown"
        : "watered, growth " + tree.growth + " of 3")
      return h.button.attrs({
        id: "island" + i,
        "aria-label": label,
        "aria-pressed": !done && !blooming && selected === i ? "true" : "false"
      }).disabled(done || blooming).on("click", Controls.Aim({ at: i }))
    })),
    h.div.class("message").children(
      h.span.attrs({ id: "hint", role: "status" }).children(hint),
      h.button.attrs({ id: "cancel", hidden: cast?._tag === "Sunbeam" ? undefined : "" })
        .on("click", Controls.Stop).children("Cancel"),
      h.button.attrs({ id: "again", hidden: done ? undefined : "" })
        .on("click", Controls.Restart).children("Play again")
    ),
    h.div.class("spells").children(spells.map((id, i) => {
      const { disabled, label, progress, running } = spell(m, selected, id)
      return h.button.class("spell", running && "casting").attr("id", id).disabled(disabled)
        .style({ "--progress": progress.toFixed(3) })
        .on("click", Controls[id])
        .children(
          icon(id),
          h.span(h.strong(id), h.small.attr("id", id + "State").children(label)),
          h.kbd(String(i + 1))
        )
    }))
  )
}))

const SkykeeperView = Browser.node(Skykeeper, h => h.div.class("visits").children(...h.nodes(VisitView)))

/** Mount the page and run it until the tab goes away. */
export const start = () => {
  const screen = Browser.run(SkykeeperView, document.getElementById("ui")!, { input: [Controls, SkybloomGame] })
  const fiber = Effect.runFork(Effect.scoped(Effect.provide(screen, [
    Canvas.configure({ pixelRatio: 2 }).layer,
    Layer.provide(Input.layerBindings({ key: "abilities" }), KeyValueStore.layerMemory)
  ])))
  window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
}
