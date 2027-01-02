/**
 * The page Lantern Reef runs: the sonar panel, the HTML around it, and the node that joins the room.
 *
 * With a `<meta name="reef-server">` the page dives in a room, and never runs the survey: it draws the chart that the room
 * sends for its own pilot, and sends its steering back. Without one the same page runs the survey itself.
 */
import { Effect, Fiber, Layer, Option } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Seat, Session, Tick } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { Replica } from "arcadekit/replication"
import { Transport } from "arcadekit/transport"
import { type Chart, ChartView, DiveKeys, height, hz, room, survey, width } from "./replication.ts"
import { ocean, type Point, specimen } from "./replication-art.ts"

/** This peer's own submarine, which is the one entity it may interpolate between two charts. */
const own = (chart: Chart) => {
  const found = chart.entities.find(row => row.id === chart.player?.id)?.value
  return found?._tag === "Sub" ? found : undefined
}

/** What the picture of a dive is made from: the newest chart, or nothing before the first one. */
interface Charted {
  readonly chart: Node.Reading<Chart | undefined>
}

class Sonar extends Node.Service<Sonar>()("Sonar", {
  make: ({ chart }: Charted) => {
    const at = Node.between(
      Effect.map(chart, (chart): Point | undefined => chart && own(chart)),
      (from, to, t) => from && to ? Vec2.lerp(from, to, t) : to
    )
    return Canvas.paint(Effect.fnUntraced(function*(h) {
      const now = yield* chart, sub = yield* at
      return now ? h.paint("reef", ctx => ocean(ctx, now, now.tick / hz, sub)) : null
    }))
  }
}) {}
const sonar = Browser.surface(Sonar, {
  size: [width, height], label: "Submarine survey. Steer with the arrow keys or drag inside the sonar ring."
})

/** The specimen this pilot is looking for, drawn beside its name. */
class Wanted extends Node.Service<Wanted>()("Wanted", {
  make: ({ chart }: Charted) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const order = (yield* chart)?.owner
    return order ? h.paint("icon", ctx => {
      ctx.translate(20, 20)
      specimen(ctx, order.target)
    }) : null
  }))
}) {}
const wanted = Browser.surface(Wanted, { size: [40, 40], label: "Current specimen" })

/** The room this page dives in, or none, which is a survey of its own. */
const endpoint = document.querySelector<HTMLMetaElement>('meta[name="reef-server"]')?.content

class Dive extends Node.Service<Dive>()("Dive", {
  make: Effect.fnUntraced(function*() {
    /** Somebody who watches has no station, so the seat of this page does not play. */
    const watching = yield* Node.state(false)
    const playing = Effect.map(watching.get, watching => watching ? [] : [Seat.first])
    const reef = yield* endpoint === undefined
      // The station stays while this page watches, so its pilot goes on from what they had found.
      ? Replica.add("Reef", survey, { at: Session.here({ fill: 1 }), playing })
      : Replica.add("Reef", ChartView, { at: Session.room(room), playing, lead: 7 })
    const chart = Effect.map(reef.shown.first, Option.getOrUndefined)
    yield* Sonar.add("Sonar", { chart })
    yield* Wanted.add("Wanted", { chart })
    return { watching: watching.get, change: watching.update(now => !now), link: reef.link, chart }
  })
}) {}

const DiveScreen = Browser.node(Dive, Effect.fnUntraced(function*(h, dive) {
  const chart = yield* dive.chart
  if (!chart) {
    return h.p.class("waiting").children((yield* dive.link).status === "lost" ? "Reload to dive again." : "Finding the reef…")
  }
  const pilot = own(chart), order = chart.owner
  return h.div.attr("data-role", pilot === undefined ? "spectator" : pilot.slot === 0 ? "amber" : "aqua").children(
    h.div.class("strip").children(
      h.div.attr("id", "mission").children(
        ...h.nodes(wanted),
        h.div(
          h.small.attr("id", "label").children(order ? "Your target" : "Public view"),
          h.strong.attr("id", "target").children(order ? order.target : "Fleet")
        ),
        h.div.class("steps").attr("aria-hidden", "true").children(
          [0, 1, 2, 3, 4].map(i => h.i.class(i < (order?.count ?? 0) && "lit"))
        ),
        h.b.attr("id", "progress").children(order ? `${order.count}/5` : "")
      ),
      h.div.class("score").attr("aria-label", "Completed sets").children(
        h.span("Amber ", h.b.attr("id", "amber").children(String(chart.shared.amber))),
        h.span("Aqua ", h.b.attr("id", "aqua").children(String(chart.shared.aqua)))
      )
    ),
    h.div.class("sea").children(...h.nodes(sonar)),
    h.div.class("guide").children(
      h.span.attr("id", "help").children(
        order
          ? "Drag the sonar or use WASD and the arrows. Find five targets for a point."
          : "Only the submarines and the scores are public."
      ),
      h.span(h.b.attr("id", "visible").children(String(chart.entities.length)), " visible")
    )
  )
}))

class Deck extends Node.Service<Deck>()("Deck", {
  make: Effect.gen(function*() { return { dive: yield* Dive.add("Dive") } })
}) {}

const DeckView = Browser.node(Deck, Effect.fnUntraced(function*(h, { dive }) {
  const link = yield* dive.link, chart = yield* dive.chart, pilot = chart && own(chart)
  const state = link.status === "connecting" ? "Connecting"
    : link.status !== "live" ? "Disconnected"
    : pilot === undefined ? "Spectating"
    : pilot.slot === 0 ? "Amber pilot"
    : "Aqua pilot"
  return h.div.children(
    h.header(
      h.h1(
        h.svg.attrs({ viewBox: "0 0 48 48", "aria-hidden": "true", class: "mark" }).children(
          h.circle.attrs({ cx: "24", cy: "24", r: "21" }),
          h.circle.attrs({ cx: "24", cy: "24", r: "15", opacity: ".5" }),
          h.path.attr("d", "M24 0v7m0 34v7M0 24h7m34 0h7"),
          h.path.attrs({ d: "M12 36l8-16 16-8-8 16z", fill: "currentColor" }),
          h.circle.attrs({ cx: "24", cy: "24", r: "3", fill: "#072531" })
        ),
        "Lantern Reef"
      ),
      h.div.class("session").children(
        h.span.attrs({ id: "status", role: "status", "data-ready": String(link.status === "live") }).children(state),
        h.button.attr("id", "switch").disabled(chart === undefined).on("click", dive.change)
          .children((yield* dive.watching) ? "Join dive" : "Spectate")
      )
    ),
    h.section(...h.nodes(DiveScreen))
  )
}))

const served = Layer.succeed(Session.Transport, {
  connect: () => {
    const url = new URL(endpoint!, location.href)
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
    return Transport.connect(url)
  }
})

const bindings = Layer.provide(Input.layerStore({ key: "reef" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(DeckView, document.getElementById("reef")!, { clock: Tick.fixed(hz) }).pipe(Effect.provide(Input.layer(DiveKeys))))
    .pipe(Effect.provide([bindings, served, Canvas.layer]))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
