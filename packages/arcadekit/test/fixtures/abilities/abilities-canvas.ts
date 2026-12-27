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
  aimed, Controls, type Garden, Grown, type Island, islands, Keeper, SkybloomGame, type Spell, spells, useful, ControlsKeys, KeeperKeys
} from "./abilities.ts"
import { garden, height, width } from "./skybloom-art.ts"

const paint = garden()
const motion = matchMedia("(prefers-reduced-motion: reduce)")

/** One visit to the garden: the session, and where the keeper of this machine is aiming. */
class Visit extends Node.Service<Visit>()("Visit", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Skybloom", SkybloomGame)
    const selected = yield* Node.state<Island>(0)
    const garden = match.read(sky => sky.garden)
    /** Aiming is refused while Bloom is opening the garden. */
    const aim = Effect.fnUntraced(function*(at: Island) {
      const now = Option.getOrUndefined(yield* garden)
      if (now && now.bloomedAt === null && now.casting?.ability !== "Bloom") yield* selected.set(at)
    })
    yield* Node.connect(Seat.anyone.pressed(Controls.Left), () =>
      Effect.flatMap(selected.get, at => aim(islands[(at + 2) % 3]!)))
    yield* Node.connect(Seat.anyone.pressed(Controls.Right), () =>
      Effect.flatMap(selected.get, at => aim(islands[(at + 1) % 3]!)))
    const { press, tell } = Seat.of(Seat.first)
    const cast = (id: Spell, at: Island) => id === "Bloom" ? press(Keeper.Bloom) : tell(aimed(id, at))
    for (const id of spells) {
      yield* Node.connect(Seat.anyone.pressed(Controls[id]), () =>
        Effect.flatMap(selected.get, at => cast(id, at)))
    }
    yield* Node.connect(Seat.anyone.pressed(Controls.Stop), Effect.fnUntraced(function*() {
      const now = Option.getOrUndefined(yield* garden)
      if (now?.casting?.ability === "Sunbeam") yield* press(Keeper.Cancel)
    }))
    // A sunbeam that finished its tree moves the aim to the next sapling that still needs one.
    yield* Node.connect(match.heard(Grown), Effect.fnUntraced(function*({ target, growth }) {
      if (growth < 3 || (yield* selected.get) !== target) return
      const { trees } = Option.getOrThrow(yield* garden)
      const next = islands.find(at => trees[at]!.growth < 3)
      if (next !== undefined) yield* selected.set(next)
    }))
    yield* Canvas.paint(Effect.fnUntraced(function*(h) {
      const now = Option.getOrUndefined(yield* match.predicted(sky => sky.garden)), at = yield* selected.get
      return now ? h.paint("islands", ctx => paint(ctx, now, h.alpha, at, motion.matches)) : null
    }))
    return { match, selected: selected.get, aim }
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
const inSeconds = (left: number) => "Ready in " + (Math.ceil(left * 10) / 10).toFixed(1) + "s"

/** How one spell button reads: whether it can be cast now, what it says and how far its bar has run. */
function spell(m: Garden, selected: Island, id: Spell) {
  const { casting, light, rain } = m, reason = m.refusals[id], tree = m.trees[selected]!
  const running = casting?.ability === id, valid = useful(m, id, selected)
  const left = reason && "left" in reason ? reason.left : null
  const label = m.bloomedAt !== null ? "Complete"
    : running ? id === "Sunbeam" && casting.at >= .5 ? "Channeling…" : "Casting…"
    : id === "Bloom" && light < 9 ? "Needs 9 light"
    : !valid ? id === "Rain" ? "Watered" : tree.growth === 3 ? "Grown" : "Water first"
    : casting ? "Casting " + casting.ability
    : left !== null ? inSeconds(left)
    : id === "Rain" ? rain.count === 1 ? "1 charge" : "2 charges"
    : id === "Sunbeam" ? "3 pulses" : "Spend 9 light"
  const progress = running && casting.left > 0 ? casting.at / (casting.at + casting.left)
    : id === "Rain" && rain.next !== undefined ? 1 - rain.next / 2.6 : 0
  return { disabled: !valid || reason !== undefined, label, progress, running }
}

const VisitView = Browser.node(Visit, Effect.fnUntraced(function*(h, visit) {
  const m = Option.getOrUndefined(yield* visit.match.predicted(sky => sky.garden)), selected = yield* visit.selected
  if (!m) return h.p("Waking the garden…")
  const { casting, light } = m
  const target = m.trees[selected]!
  const done = m.bloomedAt !== null
  const blooming = casting?.ability === "Bloom"
  const hint = done ? "Garden restored! All three trees are in bloom."
    : blooming ? "Bloom is opening every flower…"
    : casting?.ability === "Sunbeam" ? "Channeling Sunbeam over the " + names[casting.data] + " island…"
    : light === 9 ? "Your sunlight is full. Cast Bloom to wake the garden."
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
            Array.from({ length: 9 }, (_, i) => h.i.attr("id", "pip" + i).class(i < light && "lit"))
          ),
          h.span(h.span.attr("id", "light").children(String(light)), " / 9")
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
      }).disabled(done || blooming).on("click", visit.aim(i))
    })),
    h.div.class("message").children(
      h.span.attrs({ id: "hint", role: "status" }).children(hint),
      h.button.attrs({ id: "cancel", hidden: casting?.ability === "Sunbeam" ? undefined : "" })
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
  const screen = Browser.run(SkykeeperView, document.getElementById("ui")!).pipe(Effect.provide(Input.layer(ControlsKeys, KeeperKeys)))
  const fiber = Effect.runFork(Effect.scoped(Effect.provide(screen, [
    Canvas.configure({ pixelRatio: 2 }).layer,
    Layer.provide(Input.layerStore({ key: "abilities" }), KeyValueStore.layerMemory)
  ])))
  window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
}
