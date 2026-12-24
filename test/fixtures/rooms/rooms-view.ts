/**
 * The page the Windward Cup runs: one local scene that walks through port, lobby and race.
 *
 * A visit to the club is a feed. It opens the socket, speaks the lobby's small protocol and reports what it hears,
 * until the room says the match is on. Then the race joins over that same socket through `Session.Transport`, and the
 * feed holds it open. The room decides which member this page plays; the page never names one.
 */
import { Effect, Fiber, FiberSet, Layer, Option, Queue, Schema, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Message, Scene, Session, Tick } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Transport } from "arcadekit/transport"
import { countdown, Course, CourseLogic, finish, Pad, Skipper, SkipperLogic, type Side } from "./rooms.ts"
import { paint } from "./rooms-paint.ts"
import { club, Greeting, Lobby, Update, Welcome, wire, type Request } from "./rooms-service.ts"

const endpoint = document.querySelector<HTMLMetaElement>('meta[name="cup-server"]')?.content
const invitation = new URLSearchParams(location.hash.slice(1)).get("join")
const key = "windward.session"
const draw = paint()
const names = { red: "Coral", blue: "Azure" } as const
const seats = { red: 0, blue: 1 } as const

const modes = Schema.Literals(["solo", "quick", "private", "invite", "resume"])
/** The page's own buttons and its name field. */
const Dock = Input.actions("Dock", {
  Rename: Input.choice({ name: Schema.String }),
  Start: Input.choice({ mode: modes }),
  Ready: Input.button(),
  Leave: Input.button(),
  Drop: Input.button(),
  Port: Input.button()
})
// What a visit reports: its ticket, the lobby at every poll, and why it ended.
class Welcomed extends Message.make("Welcomed", { ticket: Welcome }) {}
class Seen extends Message.make("Seen", { lobby: Lobby }) {}
class Refused extends Message.make("Refused", { error: Schema.String }) {}
class Ended extends Message.make("Ended") {}
class Lost extends Message.make("Lost") {}

const Model = Schema.Struct({
  screen: Schema.Literals(["home", "connecting", "lobby", "race", "away"]),
  /** The page was opened through an invitation, so port offers nothing else. */
  invited: Schema.Boolean,
  /** Counts visits, since each one is a feed of its own. */
  visit: Schema.Int,
  name: Schema.String, note: Schema.String,
  ticket: Schema.NullOr(Welcome), lobby: Schema.NullOr(Lobby)
})
type Model = typeof Model.Type
const sailor = (lobby: Lobby | null, side: Side) =>
  lobby?.members.find(p => p.role === "player" && p.seat === seats[side])
const self = (m: Model) => m.lobby?.members.find(p => p.id === m.ticket?.id)
const feed = (m: Model) => "visit/" + m.visit

const home = (m: Model): Model => ({
  ...m, screen: "home", invited: false, ticket: null, lobby: null,
  note: endpoint ? "Race the computer, find another skipper or invite a friend."
    : "Race the computer with an in-memory connection."
})
const away = (m: Model, note: string): Model => ({ ...m, screen: "away", lobby: null, note })

/** The page's own root. Who sails which lane is all the race asks of it. */
export const Harbor = Scene.local({
  name: "Harbor", model: Model,
  input: Dock,
  accepts: [Welcomed, Seen, Refused, Ended, Lost],
  shares: ({ model }) => ({ red: sailor(model.lobby, "red"), blue: sailor(model.lobby, "blue") })
})

export const CupCanvas = Canvas.scene(CourseLogic).make({
  size: [920, 380],
  view: (h, model) => h.paint("cup", ctx => draw(ctx, model, h.tick, side => h.lerp(m => m[side].distance)))
})

/** The controls of one skipper. A page draws them for the players at it, and for nobody else. */
export const SkipperScreen = Browser.scene(SkipperLogic).make({
  view: h => {
    const course = h.get(Course)
    if (course === undefined || h.confirmed.get(Course)?.winner) return h.span()
    const progress = course.tick + 1
    const waiting = progress < countdown
    const cooling = course[h.props.side].next > progress
    return h.span.children(
      h.div.attrs({ id: "meter", "aria-hidden": "true" }).children(
        h.div(),
        h.i.attr("style", "left:" + (1 - Math.abs(progress % 96 / 48 - 1)) * 100 + "%")
      ),
      h.button.attrs({ id: "trim", ...(waiting || cooling ? { disabled: "" } : {}) }).on("click", Pad.Trim)
        .children(waiting ? "Ready in " + Math.ceil((countdown - progress) / 30) : cooling ? "Sailing…" : "Trim sail")
    )
  }
})

export const CupScreen = Browser.scene(CourseLogic).make({
  uses: [Harbor],
  view: (h, model) => {
    const crew = h.get(Harbor)
    const skippers = h.all(Skipper)
    // The boats are where this page predicts them. The cup is won once the room has confirmed it.
    const winner = h.confirmed.model?.winner ?? ""
    const me = h.seats[0]?.player
    const mine = me === undefined ? undefined : skippers.get(me)?.side
    const sailed = (side: Side) => [...skippers].find(([, skipper]) => skipper.side === side)
    const lane = (side: Side) => {
      const at = sailed(side)
      const who = at === undefined ? "CPU" : at[0] === me ? "You" : crew?.[side]?.name ?? names[side]
      return who + " · " + Math.min(100, Math.floor(100 * model[side].distance / finish)) + "%"
    }
    return h.div.children(
      h.div.attr("id", "lanes").children(
        h.span.attr("id", "coral").children(lane("red")),
        h.span.attr("id", "azure").children(lane("blue"))
      ),
      h.viewport(CupCanvas, { label: "Two boats racing to the windward mark. Trim the sail to catch a gust." }),
      h.div.class("info").children(
        ...h.seats.map(({ player }) => h.children.skippers(SkipperScreen, { key: player })),
        h.output("Race tick " + model.tick)
      ),
      h.p.attr("role", "status").children(
        winner === "" ? mine === undefined
          ? "Spectating · Coral sails in the upper lane and Azure in the lower lane."
          : "Tap Trim sail or press Space when the needle enters the green zone."
          : winner === "tie" ? "A dead heat!"
          : winner === mine ? "You won the cup!"
          : (winner === "red" ? "Coral" : "Azure") + " wins the cup!"
      )
    )
  }
})

/** Keep the ticket for a reload of this tab, or forget it. */
const keep = (ticket: Welcome | null) => Effect.sync(() => {
  if (!endpoint) return
  try {
    if (ticket) sessionStorage.setItem(key, JSON.stringify(ticket))
    else sessionStorage.removeItem(key)
  } catch { /* Embedded browsers may restrict storage. The current page still has the ticket. */ }
})
function kept() {
  if (!endpoint || invitation) return null
  try {
    return Option.getOrNull(Schema.decodeUnknownOption(Schema.fromJsonString(Welcome))(sessionStorage.getItem(key)))
  } catch { return null } // Storage unavailable.
}

const main = Effect.gen(function*() {
  const local = endpoint ? undefined : yield* club
  const run = yield* FiberSet.makeRuntime()
  /** The command the visit sends at its next poll. */
  let say = "poll"
  /** The visit's socket and this page's seat, once the match is on. */
  let berth: { readonly connection: Transport.Connection; readonly member: string | null } | undefined

  const connect = Effect.gen(function*() {
    if (local) {
      const [client, server] = yield* Transport.pair()
      run(local.serve(server))
      return client
    }
    const url = new URL(endpoint!, location.href)
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:"
    return yield* Transport.connect(url)
  })
  const visit = (request: Request) =>
    Stream.callback<Welcomed | Seen | Refused | Ended | Lost>(queue => Effect.gen(function*() {
      const link = yield* connect
      yield* link.send(JSON.stringify(request))
      const ticket = yield* Schema.decodeUnknownEffect(Greeting)(yield* link.receive)
      if ("error" in ticket) return yield* Queue.offer(queue, new Refused(ticket))
      yield* Queue.offer(queue, new Welcomed({ ticket }))
      while (true) {
        const next = say
        say = "poll"
        yield* link.send(next)
        if (next === "leave") return yield* Queue.offer(queue, new Ended())
        const lobby = yield* Schema.decodeUnknownEffect(Update)(yield* link.receive)
        if ("error" in lobby) return yield* Queue.offer(queue, new Ended())
        if (lobby.phase === "playing") {
          const me = lobby.members.find(p => p.id === ticket.id)
          berth = { connection: link, member: me?.role === "player" ? String(me.seat) : null }
          yield* Queue.offer(queue, new Seen({ lobby }))
          return yield* Effect.never
        }
        yield* Queue.offer(queue, new Seen({ lobby }))
        yield* Effect.sleep(180)
      }
    }).pipe(Effect.catch(() => Queue.offer(queue, new Lost())), Effect.andThen(Queue.end(queue))))

  const HarborLogic = Harbor.logic({
    uses: [Scene.optional(Course)],
    children: ({ model: { screen, lobby } }) => ({
      cup: screen === "race" && lobby ? Session.online(CourseLogic, { room: lobby.id, seats: 2 }) : null
    }),
    init: () => {
      const ticket = kept()
      const port = home({
        screen: "home", invited: false, visit: 0, name: "Sailor", note: "", ticket: null, lobby: null
      })
      return ticket ? away({ ...port, ticket }, "A recent seat may still be available.")
        : endpoint && invitation
        ? { ...port, invited: true, note: "Enter your skipper name to join the private invitation." }
        : port
    },
    on: {
      Rename: ($, { name }) => $.evolve({ name }),
      Start($, { mode }) {
        const m = $.model
        if (m.screen !== "home" && m.screen !== "away") return $
        const next: Model = { ...m, screen: "connecting", visit: m.visit + 1, note: "Joining the fleet…" }
        return $.set(next).run(Effect.sync(() => { say = "poll" })).watch(feed(next), visit({
          mode, name: m.name.trim() || "Sailor", credential: m.ticket?.credential ?? "",
          code: mode === "resume" ? m.ticket!.resumeToken : mode === "invite" ? invitation! : ""
        }))
      },
      Ready: $ => {
        const ready = self($.model)?.ready
        return $.run(Effect.sync(() => { say = ready ? "wait" : "ready" }))
      },
      Leave: $ => $.run(Effect.sync(() => { say = "leave" })),
      Drop: $ => $.set(away($.model, "Your seat is reserved for 30 seconds.")).unwatch(feed($.model)),
      Port: $ => $.set(home($.model)).unwatch(feed($.model)).run(keep(null)),
      Welcomed: ($, { ticket }) => $.evolve({ ticket }).run(keep(ticket)),
      Seen($, { lobby }) {
        if (lobby.phase === "playing") return $.evolve({ screen: "race", lobby })
        const you = self({ ...$.model, lobby })
        return $.evolve({
          screen: "lobby", lobby,
          note: you?.role === "spectator" ? "Watching the lobby. The race starts when both skippers are ready."
            : you?.ready ? "Waiting for the other skipper…" : "Ready up to start. Each invitation works once."
        })
      },
      Refused($, { error }) {
        const ticket = error === "busy" ? $.model.ticket : null
        return $.set(away(
          { ...$.model, ticket },
          error === "invitation" ? "This invitation was used or expired." :
            error === "busy" ? "Still closing the last connection. Try again." : "That seat is unavailable."
        )).run(keep(ticket))
      },
      Ended: $ => $.set(home($.model)).unwatch(feed($.model)).run(keep(null)),
      Lost: $ => $.set(away(
        $.model, $.model.ticket ? "Your seat is reserved for 30 seconds." : "Connection unavailable."
      ))
    }
  })

  /** The still harbour. The race draws the same picture on its own surface. */
  const Still = Canvas.configure({ pixelRatio: 2 }).scene(HarborLogic).make({
    size: [920, 380], view: h => h.paint("harbour", ctx => draw(ctx))
  })

  const HarborView = Browser.scene(HarborLogic).make({
    view(h, m) {
      const { screen, invited, note, ticket, lobby } = m
      const you = self(m)
      const winner = h.get(Course)?.winner ?? ""
      const online = endpoint !== undefined
      const off = (hidden: boolean) => hidden && { hidden: "" }
      // Space trims the sail, so it is kept from the browser. On these buttons it still means a click.
      const button = (id: string, label: string, input: Input.Pressable, hidden = false) =>
        h.button.attrs({ id, ...off(hidden) }).on("click", input)
          .on("keydown", ({ code, repeat }) => code === "Space" && !repeat ? input : undefined, { preventDefault: true })
          .children(label)
      const lane = (side: Side) => {
        const p = sailor(lobby, side)
        return p ? p.name + (p === you ? " (you)" : "") + (p.reservedUntil ? " · Away" : p.ready ? " · Ready" : "")
          : "Open seat"
      }
      const link = (id: "invite" | "watch", label: string, hidden = false) =>
        h.a.attrs({
          id, target: "_blank", rel: "noopener noreferrer", ...off(hidden),
          ...(ticket?.[id] && { href: location.pathname + "#join=" + ticket[id] })
        }).children(label + " ", h.svg.attrs({ width: "13", height: "13", viewBox: "0 0 16 16", "aria-hidden": "true" }).children(
          h.path.attrs({ d: "M3 13L13 3M4 3H13V12", stroke: "currentColor", fill: "none", "stroke-width": "2" })))
      const status = () => {
        switch (screen) {
          case "home": return invited ? "Invited" : "Harbor"
          case "connecting": return "Connecting"
          case "lobby": return lobby?.visibility === "public" ? "Quick match" : "Private"
          case "race": return you?.role === "player" ? names[you.seat === 0 ? "red" : "blue"] : "Spectator"
          case "away": return "Offline"
          default: return screen satisfies never
        }
      }
      return h.main(
        h.header(
          h.h1(
            h.svg.attrs({ viewBox: "0 0 60 60", "aria-hidden": "true" }).children(
              h.path.attrs({ d: "M6 42h48L44 53H15Z", fill: "#153855" }),
              h.path.attrs({ d: "M29 37V3L7 37Z", fill: "#ec573e" }),
              h.path.attrs({ d: "M34 14L53 37H34Z", fill: "#138caa" }),
              h.path.attrs({ d: "M33 3L50 7L33 11Z", fill: "#ec573e" })
            ),
            "Windward Cup"
          ),
          h.span.attr("id", "status").children(status())
        ),
        h.div.attrs({ id: "harbor", ...off(screen === "race") }).children(
          screen !== "race" && h.viewport(Still, { label: "The harbour before the race" })),
        h.div.attrs({ id: "roster", ...off(screen !== "lobby") }).children(
          h.span.attr("id", "red").children(lane("red")), h.span.attr("id", "blue").children(lane("blue"))),
        h.section.attrs({ id: "home", ...off(screen !== "home") }).children(
          h.label(
            "Skipper name ",
            h.input.attrs({ id: "name", value: "Sailor", maxlength: "20", autocomplete: "off" })
              .on("input", ({ value }) => Dock.Rename({ name: value }))
          ),
          h.div.class("row").children(
            button("solo", "Solo race", Dock.Start({ mode: "solo" }), invited).class("primary"),
            button("quick", "Quick match", Dock.Start({ mode: "quick" }), invited || !online).class("accent"),
            button("private", "Private room", Dock.Start({ mode: "private" }), invited || !online),
            button("accept", "Accept invitation", Dock.Start({ mode: "invite" }), !invited).class("primary")
          )
        ),
        h.section.attrs({ id: "lobby", ...off(screen !== "lobby") }).children(h.div.class("row").children(
          button("ready", you?.ready ? "Cancel ready" : "Ready", Dock.Ready, you?.role === "spectator").class("primary"),
          button("leave", "Leave lobby", Dock.Leave)
        )),
        h.section.attrs({ id: "race", ...off(screen !== "race") }).children(
          screen === "race" && h.children.cup(CupScreen),
          h.div.class("row").children(
            button("drop", "Drop link", Dock.Drop, winner !== ""), button("done", "Back to port", Dock.Port, winner === ""))
        ),
        h.section.attrs({ id: "away", ...off(screen !== "away") }).children(h.div.class("row").children(
          button("resume", "Reconnect", Dock.Start({ mode: "resume" }), ticket === null).class("primary"),
          button("return", "Back to port", Dock.Port)
        )),
        h.p.attr("role", "status").children(note),
        h.nav.attrs({
          "aria-label": "Invitation links",
          ...off(!online || screen !== "lobby" && screen !== "race" || !ticket?.watch)
        }).children(
          link("invite", "Invite player",
            screen !== "lobby" || !ticket?.invite || lobby?.members.filter(p => p.role === "player").length === 2),
          link("watch", "Spectator link")
        )
      )
    }
  })

  /** The room this page already reached. The lobby opened the socket and the room named the member. */
  const served = Layer.succeed(Session.Transport)(Session.Transport.of({
    join: () => Effect.sync(() => ({ ...berth!, signature: wire.signature, maxPlayers: 2 }))
  }))
  if (endpoint && invitation) history.replaceState(null, "", location.pathname)
  return yield* Browser.run(HarborView, document.getElementById("game")!, {
    actions: [Pad], clock: Tick.fixed(30), swallow: ["Space"]
  }).pipe(Effect.provide(served))
}).pipe(Effect.provide(Layer.provide(Input.layerBindings({ key: "windward" }), KeyValueStore.layerMemory)))

const app = Effect.runFork(Effect.scoped(main))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(app)), { once: true })
