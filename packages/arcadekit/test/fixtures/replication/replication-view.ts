/**
 * The page Lantern Reef runs: the sonar panel, the HTML around it, and the node that joins the room.
 *
 * With a `<meta name="reef-server">` the page dives in a room, and never runs the survey: it draws the chart that the room
 * sends for its own pilot, and sends its steering back. Without one the same page runs the survey itself.
 */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Seat, Session, Tick } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { Transport } from "arcadekit/transport"
import {
  ChartView, DiveKeys, FindSync, height, hz, OrderSync, ReefGame, room, ScoreSync, SubSync, type Treasure, width
} from "./replication.ts"
import { find, ocean, sonar, specimen, submarine } from "./replication-art.ts"

interface Charted {
  readonly reef: Replica.Watched<typeof ChartView.nodes>
}
/** The order of this page's own pilot, which is the only one that it is shown. */
const own = ({ reef }: Charted) => Effect.map(reef.all(OrderSync), ([order]) => order)

/** What everything in the sonar can ask for: the time on the chart, which pilot this is, and what they are looking for. */
class Sonar extends Node.Contract<Sonar, {
  readonly time: Effect.Effect<number>
  readonly own: Effect.Effect<number | undefined>
  readonly target: Effect.Effect<Treasure | undefined>
}>()("Sonar") {}
const SonarPanel = Node.implement(Sonar, {
  make: Effect.fnUntraced(function*({ reef }: Charted) {
    const time = Effect.map(reef.tick, tick => tick / hz)
    yield* Canvas.paint(h => Effect.map(time, time => h.paint("reef", ctx => ocean(ctx, time))))
    yield* Seat.follow(SubSync, Ring, { in: reef })
    yield* Node.follow(FindSync, Spotted, { in: reef })
    yield* Node.follow(SubSync, Diver, { in: reef })
    const order = own({ reef })
    return { time, own: Effect.map(order, order => order?.slot), target: Effect.map(order, order => order?.target) }
  })
})
type Sub = Node.Observed<typeof SubSync>
/** On its way from the last chart to the newest. */
const placed = ({ x, y }: Sub) => Effect.all({ x: Node.between(x), y: Node.between(y) })
class Ring extends Node.Service<Ring>()("Ring", {
  make: (sub: Sub) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const at = yield* placed(sub), time = yield* (yield* Sonar).time
    return h.paint("ring", ctx => sonar(ctx, at, time))
  }))
}) {}
class Spotted extends Node.Service<Spotted>()("Spotted", {
  make: ({ x, y, kind }: Node.Observed<typeof FindSync>) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const { time, target } = yield* Sonar, at = yield* Effect.all({ x, y }), what = yield* kind, now = yield* time, wanted = yield* target
    return h.paint("find", ctx => find(ctx, at, what, what === wanted, now))
  }))
}) {}
class Diver extends Node.Service<Diver>()("Diver", {
  make: (sub: Sub) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const at = yield* placed(sub), { time, own } = yield* Sonar, now = yield* time, mine = yield* own
    const { slot, facing } = yield* Effect.all({ slot: sub.slot, facing: sub.facing })
    return h.paint("sub", ctx => submarine(ctx, { slot, facing }, at, slot === mine, now))
  }))
}) {}
const panel = Browser.surface(SonarPanel, {
  size: [width, height], label: "Submarine survey. Steer with the arrow keys or drag inside the sonar ring."
})

/** The specimen this pilot is looking for, drawn beside its name. */
class Wanted extends Node.Service<Wanted>()("Wanted", {
  make: (charted: Charted) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const order = yield* own(charted)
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
      ? Replica.watch("Reef", ChartView, { game: ReefGame, at: Session.here({ fill: 1 }), playing })
      : Replica.watch("Reef", ChartView, { at: Session.room(room), playing, lead: 7 })
    yield* SonarPanel.add("Sonar", { reef })
    yield* Wanted.add("Wanted", { reef })
    return {
      watching: watching.get, change: watching.update(now => !now), link: reef.link, order: own({ reef }),
      scores: Effect.map(reef.all(ScoreSync), ([scores]) => scores),
      visible: Effect.zipWith(reef.all(SubSync), reef.all(FindSync), (subs, finds) => subs.length + finds.length)
    }
  })
}) {}

const DiveScreen = Browser.node(Dive, Effect.fnUntraced(function*(h, dive) {
  const scores = yield* dive.scores
  if (!scores) {
    return h.p.class("waiting").children((yield* dive.link).status === "lost" ? "Reload to dive again." : "Finding the reef…")
  }
  const order = yield* dive.order
  return h.div.attr("data-role", order === undefined ? "spectator" : order.slot === 0 ? "amber" : "aqua").children(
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
        h.span("Amber ", h.b.attr("id", "amber").children(String(scores.amber))),
        h.span("Aqua ", h.b.attr("id", "aqua").children(String(scores.aqua)))
      )
    ),
    h.div.class("sea").children(...h.nodes(panel)),
    h.div.class("guide").children(
      h.span.attr("id", "help").children(
        order
          ? "Drag the sonar or use WASD and the arrows. Find five targets for a point."
          : "Only the submarines and the scores are public."
      ),
      h.span(h.b.attr("id", "visible").children(String(yield* dive.visible)), " visible")
    )
  )
}))

class Deck extends Node.Service<Deck>()("Deck", {
  make: Effect.gen(function*() { return { dive: yield* Dive.add("Dive") } })
}) {}

const DeckView = Browser.node(Deck, Effect.fnUntraced(function*(h, { dive }) {
  const link = yield* dive.link, order = yield* dive.order
  const state = link.status === "connecting" ? "Connecting"
    : link.status !== "live" ? "Disconnected"
    : order === undefined ? "Spectating"
    : order.slot === 0 ? "Amber pilot"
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
        h.button.attr("id", "switch").disabled((yield* dive.scores) === undefined).on("click", dive.change)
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
