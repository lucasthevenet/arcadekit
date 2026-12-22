/**
 * The page Lantern Reef runs: the sonar panel, the HTML around it, and the root that joins the room.
 *
 * The root selects `Session.replica`, so this page never runs the survey. It draws the chart the authority sends for
 * its own member and sends its steering back. Asking to watch is a child that wants no station in the match, and a
 * different child, so the room seats the page afresh.
 */
import { Effect, Fiber, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Message, Scene, Session, Tick } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Chart, Dive, height, hz, ReefLogic, room, signature, survey, width, type Chart as Charted } from "./replication.ts"
import { ocean, specimen } from "./replication-art.ts"

/** This peer's own submarine, which is the one entity it may interpolate between two charts. */
const own = (chart: Charted) => {
  const found = chart.entities.find(row => row.id === chart.player)?.value
  return found?._tag === "Sub" ? found : undefined
}

/** The contract of the scene a chart arrives under, which is how the deck above it reads the chart. */
const charted = Chart.contract

export const Sonar = Canvas.scene(Chart).make({
  size: [width, height],
  view: (h, chart) => {
    const mine = own(chart)
    const at = mine && { x: h.lerp(m => own(m)?.x ?? mine.x), y: h.lerp(m => own(m)?.y ?? mine.y) }
    return h.paint("reef", ctx => ocean(ctx, chart, chart.tick / hz, at))
  }
})

/** The specimen this pilot is looking for, drawn beside its name. */
export const Specimen = Canvas.scene(Chart).make({
  size: [40, 40],
  view: (h, chart) =>
    h.paint("icon", ctx => {
      if (!chart.owner) return
      ctx.translate(20, 20)
      specimen(ctx, chart.owner.target)
    })
})

export const ChartScreen = Browser.scene(Chart).make({
  view: (h, chart) => {
    const pilot = own(chart)
    const order = chart.owner
    return h.div.attr("data-role", pilot === undefined ? "spectator" : pilot.slot === 0 ? "amber" : "aqua").children(
      h.div.class("strip").children(
        h.div.attr("id", "mission").children(
          h.viewport(Specimen, { label: "Current specimen" }),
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
      h.div.class("sea").children(
        h.viewport(Sonar, { label: "Submarine survey. Steer with the arrow keys or drag inside the sonar ring." })
      ),
      h.div.class("guide").children(
        h.span.attr("id", "help").children(
          order
            ? "Drag the sonar or use WASD and the arrows. Find five targets for a point."
            : "Only the submarines and the scores are public."
        ),
        h.span(h.b.attr("id", "visible").children(String(chart.entities.length)), " visible")
      )
    )
  }
})

/** Watch instead of dive, or dive instead of watch. Either one wants a different station, so the room is asked again. */
export class Switch extends Message.player("Switch") {}

export const Deck = Scene.local({
  name: "Deck", model: Schema.Struct({ watching: Schema.Boolean }), messages: [Switch]
})

export const DeckLogic = Deck.logic({
  uses: [Scene.optional(charted)],
  init: () => ({ watching: false }),
  update: { Switch: $ => $.evolve({ watching: watching => !watching }) },
  // A different key is a different node, so the link this page holds closes and the room seats it afresh.
  children: ({ model }) => ({
    reef: Session.replica(Chart, {
      room, seats: model.watching ? 0 : 1, key: model.watching ? "watch" : "dive", lead: 7
    })
  })
})

export const DeckView = Browser.scene(DeckLogic).make({
  view: (h, model) => {
    const link = h.links.reef
    const chart = h.get(charted)
    const pilot = chart && own(chart)
    const state = link === undefined || link.status === "connecting" ? "Connecting"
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
          h.span.attrs({ id: "status", role: "status", "data-ready": String(link?.status === "live") })
            .children(state),
          h.button.attrs({ id: "switch", ...(chart === undefined ? { disabled: "" } : {}) })
            .on("click", new Switch())
            .children(model.watching ? "Join dive" : "Spectate")
        )
      ),
      h.section(
        chart === undefined
          ? h.p.class("waiting").children(link?.status === "lost" ? "Reload to dive again." : "Finding the reef…")
          : h.children.reef(ChartScreen)
      )
    )
  }
})

/** The room this page plays in, or none, which hosts the survey on this page and dives against it. */
const endpoint = document.querySelector<HTMLMetaElement>('meta[name="reef-server"]')?.content

/**
 * One room per page. A host on this page outlives every join, so switching between diving and watching re-seats the
 * page in the same survey instead of starting another one.
 */
const served = Layer.effect(Session.Transport)(Effect.gen(function*() {
  const local = endpoint !== undefined ? undefined : yield* SessionHost.host(
    Session.online(ReefLogic, { room, seats: 1 }),
    {
      match: room, signature, authority: "reef", maxPlayers: 2, dt: 1 / hz, confirmationDelay: 2,
      replication: survey
    }
  )
  if (local) yield* Effect.forkScoped(Effect.orDie(SessionHost.pace(local)))
  return Session.Transport.of({
    join: (_, { seats }) =>
      Effect.gen(function*() {
        if (local) {
          const [here, there] = yield* Transport.pair()
          const seat = seats === 0 ? undefined
            : yield* local.admit().pipe(Effect.catchTag("SeatRejected", () => Effect.succeed(undefined)))
          yield* seat === undefined ? local.serve(null, there) : seat.serve(there)
          return { connection: here, member: seat?.player ?? null, signature }
        }
        const url = new URL(endpoint!, location.href)
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
        if (seats === 0) url.searchParams.set("watch", "1")
        const connection = yield* Transport.connect(url)
        const given: { readonly player?: unknown } = JSON.parse(yield* connection.receive)
        return {
          connection, signature, maxPlayers: 2,
          member: typeof given.player === "string" ? given.player : null
        }
      })
  })
}))

const bindings = Layer.provide(Input.layerBindings({ key: "reef" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(DeckView, document.getElementById("reef")!, { actions: [Dive], clock: Tick.fixed(hz) }))
    .pipe(Effect.provide(bindings), Effect.provide(served))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
