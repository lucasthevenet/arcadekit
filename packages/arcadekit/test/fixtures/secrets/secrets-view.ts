/**
 * The page Lantern Reef runs: the sonar panel, the HTML around it, and the node that joins the room.
 *
 * With a `<meta name="reef-server">` the page dives in a room, which tells it what its own pilot may know. Without one the
 * same page runs the survey itself, and still shows no more than that.
 */
import { Effect, Fiber, Layer, Option } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, type Known, Node, Seat, Session, Tick } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { Transport } from "arcadekit/transport"
import { DiveKeys, height, hz, ReefGame, room, width } from "./secrets.ts"
import { type Chart, ocean, type Point, specimen } from "./secrets-art.ts"

/** The submarine of this page. */
const own = (chart: Chart): Point | undefined => chart.subs.find(({ slot }) => slot === chart.mine)

/** The reef as this page may know it, or nothing before the room has answered. */
const chartOf = (reef: Session.MatchOf<typeof ReefGame>) => Effect.gen(function*() {
  const [me] = yield* reef.mine
  const chart = yield* reef.predicted(Effect.fnUntraced(function*({ pilots, specimens }): Effect.fn.Return<Chart, Known.Unknown> {
    const all = yield* pilots, mine = all.find(({ slot }) => slot === me?.player.slot)
    const setsOf = (slot: number) => all.find(pilot => pilot.slot === slot)?.sets ?? Effect.succeed(0)
    return {
      mine: mine?.slot, order: mine && { target: yield* mine.target, count: (yield* mine.count) % 5 },
      amber: yield* setsOf(0), aqua: yield* setsOf(1), finds: yield* specimens,
      subs: yield* Effect.forEach(all, ({ slot, at, facing }) => Effect.map(Effect.all([at, facing]), ([{ x, y }, facing]) => ({ slot, x, y, facing })))
    }
  }))
  return Option.getOrUndefined(chart)
})

/** What the picture of a dive is made from. */
interface Charted {
  readonly chart: Node.Reading<Chart | undefined>
}

class Sonar extends Node.Service<Sonar>()("Sonar", {
  make: ({ chart }: Charted) => {
    const at = Node.between(
      Effect.map(chart, chart => chart && own(chart)),
      (from, to, t) => from && to ? Vec2.lerp(from, to, t) : to
    )
    return Canvas.paint(Effect.fnUntraced(function*(h) {
      const now = yield* chart, sub = yield* at, time = (yield* Node.tick) / hz
      return now ? h.paint("reef", ctx => ocean(ctx, now, time, sub)) : null
    }))
  }
}) {}
const sonar = Browser.surface(Sonar, {
  size: [width, height], label: "Submarine survey. Steer with the arrow keys or drag inside the sonar ring."
})

/** The specimen this pilot is looking for, drawn beside its name. */
class Wanted extends Node.Service<Wanted>()("Wanted", {
  make: ({ chart }: Charted) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const order = (yield* chart)?.order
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
    // At home the station stays while this page watches, so its pilot goes on from what they had found.
    const reef = yield* Session.add("Reef", ReefGame, { at: endpoint === undefined ? Session.here({ fill: 1 }) : Session.room(room), playing })
    const chart = chartOf(reef)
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
  const { mine, order } = chart
  return h.div.attr("data-role", mine === undefined ? "spectator" : mine === 0 ? "amber" : "aqua").children(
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
        h.span("Amber ", h.b.attr("id", "amber").children(String(chart.amber))),
        h.span("Aqua ", h.b.attr("id", "aqua").children(String(chart.aqua)))
      )
    ),
    h.div.class("sea").children(...h.nodes(sonar)),
    h.div.class("guide").children(
      h.span.attr("id", "help").children(
        order
          ? "Drag the sonar or use WASD and the arrows. Find five targets for a point."
          : "Only the submarines and the scores are public."
      ),
      h.span(h.b.attr("id", "visible").children(String(chart.subs.length + chart.finds.length)), " visible")
    )
  )
}))

class Deck extends Node.Service<Deck>()("Deck", {
  make: Effect.gen(function*() { return { dive: yield* Dive.add("Dive") } })
}) {}

const DeckView = Browser.node(Deck, Effect.fnUntraced(function*(h, { dive }) {
  const link = yield* dive.link, chart = yield* dive.chart, mine = chart?.mine
  const state = link.status === "connecting" ? "Connecting"
    : link.status !== "live" ? "Disconnected"
    : mine === undefined ? "Spectating"
    : mine === 0 ? "Amber pilot"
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
