/**
 * The page the Windward Cup runs: a port, a lobby and a race, with a `Visit` for every stay at the club.
 *
 * A visit opens the socket, speaks the lobby's small protocol and remembers what it hears, until the room says the match
 * is on. Then a race joins over that same socket through `Session.Transport`, and the visit holds it open. The room
 * decides which member this page plays; the page never names one.
 */
import { Context, Effect, Fiber, FiberSet, Layer, Option, type Scope, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session, Tick } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Transport } from "arcadekit/transport"
import { Boat, countdown, CupGame, needle, Pad, type Side, sides, WindwardCup } from "./rooms.ts"
import { boat, harbour } from "./rooms-paint.ts"
import { club, Greeting, Lobby, Update, Welcome, wire, type Request } from "./rooms-service.ts"

const endpoint = document.querySelector<HTMLMetaElement>('meta[name="cup-server"]')?.content
const invitation = new URLSearchParams(location.hash.slice(1)).get("join")
const key = "windward.session"
const size = [920, 380] as const
const water = { image: harbour(), x: 0, y: 0, width: size[0], height: size[1] }
const names = { red: "Coral", blue: "Azure" } as const

// ---------------------------------------------------------------------------------------------------------------------
// The race
// ---------------------------------------------------------------------------------------------------------------------

class BoatView extends Node.Service<BoatView>()("BoatView", {
  make: ({ side, speed, tick }: Node.Observed<typeof Boat>) =>
    Canvas.paint(h => Effect.map(Effect.all([speed, tick]), ([speed, tick]) =>
      h.paint("boat", ctx => boat(ctx, side, speed, tick))))
}) {}

class CupView extends Node.Service<CupView>()("CupView", {
  make: Effect.fnUntraced(function*(_: Node.Observed<typeof WindwardCup>) {
    yield* Draw2D.Image.add("Water", water)
    yield* Node.follow(Boat, BoatView)
  })
}) {}

/** The sail of one boat. A page draws it for the boat it sails, and for no other. */
const SailScreen = Browser.node(Boat, Effect.fnUntraced(function*(h, { player, trimming }) {
  const own = yield* player
  if (!h.seats.some(seat => seat.player === own)) return h.text("")
  const { time } = yield* WindwardCup
  const seconds = yield* time, cooling = (yield* trimming) > 0
  return h.span.children(
    h.div.attrs({ id: "meter", "aria-hidden": "true" }).children(
      h.div(), h.i.attr("style", "left:" + needle(seconds) * 100 + "%")),
    h.button.attr("id", "trim").disabled(seconds < countdown || cooling).on("click", Pad.Trim)
      .children(seconds < countdown ? "Ready in " + Math.ceil(countdown - seconds) : cooling ? "Sailing…" : "Trim sail")
  )
}))

const CupInfo = Browser.node(WindwardCup, h => h.div.class("info").children(
  ...(h.confirmed(cup => cup.winner) ? [] : h.nodes(SailScreen)),
  h.output("Race tick " + h.tick)
))

/** What the lanes above the race say of one boat. */
interface Lane { readonly side: Side; readonly player: string | undefined; readonly sailed: number }

class Race extends Node.Service<Race>()("Race", {
  make: Effect.fnUntraced(function*({ lobby }: { readonly lobby: Lobby }) {
    const match = yield* Session.add("Cup", Session.online(CupGame, { room: lobby.id, seats: 2 }))
    yield* Node.follow(WindwardCup, CupView, { in: match })
    /** The boats are where this page predicts them. The cup is won once the room has confirmed it. */
    const lanes = match.predicted(({ boats }) => Effect.forEach(boats, ({ side, player, sailed }) =>
      Effect.map(Effect.all([player, sailed]), ([player, sailed]): Lane => ({ side, player, sailed }))))
    return {
      lobby, match,
      lanes: Effect.map(lanes, Option.getOrElse((): readonly Lane[] => [])),
      winner: Effect.map(match.read(cup => cup.winner), Option.getOrElse(() => ""))
    }
  })
}) {}
const course = Browser.surface(Race, {
  size, label: "Two boats racing to the windward mark. Trim the sail to catch a gust."
})

const RaceView = Browser.node(Race, Effect.fnUntraced(function*(h, { lobby, match, lanes, winner }) {
  const { member, status } = yield* match.link, won = yield* winner, all = yield* lanes
  const mine = all.find(lane => member !== null && lane.player === member)?.side
  const label = ({ side, player, sailed }: Lane) =>
    (player === undefined ? "CPU" : side === mine ? "You" : sailor(lobby, side)?.name ?? names[side])
      + " · " + Math.min(100, Math.floor(100 * sailed)) + "%"
  return h.div.children(
    h.div.attr("id", "lanes").children(
      ...all.map(lane => h.span.key(lane.side).attr("id", names[lane.side].toLowerCase()).children(label(lane)))),
    status === "live" && h.viewport(course),
    h.session(match, CupInfo),
    h.p.attr("role", "status").children(
      won === "" ? mine === undefined
        ? "Spectating · Coral sails in the upper lane and Azure in the lower lane."
        : "Tap Trim sail or press Space when the needle enters the green zone."
        : won === "tie" ? "A dead heat!"
        : won === mine ? "You won the cup!"
        : names[won as Side] + " wins the cup!"
    )
  )
}))

// ---------------------------------------------------------------------------------------------------------------------
// A stay at the club
// ---------------------------------------------------------------------------------------------------------------------

type Berth = { readonly connection: Transport.Connection; readonly member: string | null }

/** Where this page's links to the club start. Without a server the club itself runs in the page. */
class Pier extends Context.Service<Pier, {
  readonly connect: Effect.Effect<Transport.Connection, Transport.Failure, Scope.Scope>
  /** The link and the seat of a visit whose match is on, by room, for its race to join with. */
  readonly berths: Map<string, Berth>
}>()("Pier") {}

/** One stay at the club. It ends with the node, and the club then holds the seat for a while. */
class Visit extends Node.Service<Visit>()("Visit", {
  make: Effect.fnUntraced(function*(request: Request) {
    const ticket = yield* Node.state<Welcome | null>(null)
    const lobby = yield* Node.state<Lobby | null>(null)
    /** What it tells the club at the next poll. */
    const say = yield* Node.state<"poll" | "ready" | "wait" | "leave">("poll")
    const welcomed = yield* Node.signal<Welcome>()
    /** It is over: the visit left, the link was lost, or the club said why. */
    const over = yield* Node.signal<string>()
    const races = yield* Node.group("Races", Race)
    const self = Effect.map(Effect.all([lobby.get, ticket.get]), ([lobby, ticket]) =>
      lobby?.members.find(member => member.id === ticket?.id))

    yield* Node.fork(Effect.gen(function*() {
      const { connect, berths } = yield* Pier
      const link = yield* connect
      yield* link.send(JSON.stringify(request))
      const greeting = yield* Schema.decodeUnknownEffect(Greeting)(yield* link.receive)
      if ("error" in greeting) return yield* over.emit(greeting.error)
      yield* ticket.set(greeting)
      yield* welcomed.emit(greeting)
      while (true) {
        const next = yield* say.get
        yield* say.set("poll")
        yield* link.send(next)
        if (next === "leave") return yield* over.emit("left")
        const seen = yield* Schema.decodeUnknownEffect(Update)(yield* link.receive)
        if ("error" in seen) return yield* over.emit("left")
        yield* lobby.set(seen)
        if (seen.phase === "playing") {
          const me = yield* self
          berths.set(seen.id, { connection: link, member: me?.role === "player" ? String(me.seat) : null })
          yield* races.spawn({ lobby: seen })
          // The visit owns the socket, so it stays for as long as the race does.
          return yield* Effect.never
        }
        yield* Effect.sleep(180)
      }
    }).pipe(Effect.catch(() => over.emit("lost"))))

    return {
      lobby: lobby.get, self, welcomed, over,
      race: Effect.map(races.all, ([race]) => race),
      ready: Effect.flatMap(self, me => say.set(me?.ready ? "wait" : "ready")),
      leave: say.set("leave")
    }
  })
}) {}

const VisitView = Browser.node(Visit, h => h.div(...h.nodes(RaceView)))

// ---------------------------------------------------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------------------------------------------------

const sailor = (lobby: Lobby | null, side: Side) =>
  lobby?.members.find(member => member.role === "player" && member.seat === sides.indexOf(side))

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

const reserved = "Your seat is reserved for 30 seconds."
const about = endpoint ? "Race the computer, find another skipper or invite a friend."
  : "Race the computer with an in-memory connection."

/** The still harbour. The race draws the same water on its own surface. */
class Still extends Node.Service<Still>()("Still", {
  make: () => Canvas.paint(h => [
    h.image("water", water),
    ...([["red", 315, 216, 100], ["blue", 557, 333, 160]] as const).map(([side, x, y, speed]) => h.paint(side, ctx => {
      ctx.translate(x, y)
      boat(ctx, side, speed, 0)
    }))
  ])
}) {}
const still = Browser.surface(Still, { size, label: "The harbour before the race" })

class Harbor extends Node.Service<Harbor>()("Harbor", {
  make: Effect.fnUntraced(function*() {
    // Nothing moves in it, so it can have more pixels than the race.
    yield* Effect.provide(Still.add("Still"), Canvas.configure({ pixelRatio: 2 }).layer)
    const recent = kept(), joining = endpoint !== undefined && invitation !== null
    const name = yield* Node.state("Sailor")
    const ticket = yield* Node.state(recent)
    /** The page was opened through an invitation, so the port offers nothing else. */
    const invited = yield* Node.state(joining)
    /** Off the club, and perhaps with a seat to go back to. */
    const away = yield* Node.state(recent !== null)
    const note = yield* Node.state(recent ? "A recent seat may still be available."
      : joining ? "Enter your skipper name to join the private invitation." : about)

    const hold = (next: Welcome | null) => Effect.andThen(ticket.set(next), keep(next))
    const visits = yield* Node.group("Visits", Visit, Effect.fnUntraced(function*({ welcomed, over }) {
      yield* Node.connect(welcomed, hold)
      yield* Node.connect(over, Effect.fnUntraced(function*(why) {
        if (why === "left") return yield* port
        if (why === "lost") return yield* leave((yield* ticket.get) ? reserved : "Connection unavailable.")
        // The club is still closing the last link of this seat, so the ticket is good for another try.
        if (why === "busy") return yield* leave("Still closing the last connection. Try again.")
        yield* hold(null)
        yield* leave(why === "invitation" ? "This invitation was used or expired." : "That seat is unavailable.")
      }))
    }))
    const gone = Effect.suspend(() => visits.free())
    const leave = (why: string): Effect.Effect<void> =>
      Effect.all([gone, away.set(true), note.set(why)], { discard: true })
    const port: Effect.Effect<void> = Effect.all([
      gone, hold(null), invited.set(false), away.set(false), note.set(about)
    ], { discard: true })
    const start = Effect.fnUntraced(function*(mode: Request["mode"]) {
      const old = yield* ticket.get
      yield* visits.spawn({
        mode, name: (yield* name.get).trim() || "Sailor", credential: old?.credential ?? "",
        code: mode === "resume" ? old!.resumeToken : mode === "invite" ? invitation! : ""
      })
    })
    return {
      ticket: ticket.get, invited: invited.get, away: away.get, note: note.get, rename: name.set,
      visit: Effect.map(visits.all, ([visit]) => visit),
      start, port, drop: leave(reserved)
    }
  })
}) {}

const HarborView = Browser.node(Harbor, Effect.fnUntraced(function*(h, harbor) {
  const visit = yield* harbor.visit, invited = yield* harbor.invited, ticket = yield* harbor.ticket
  const lobby = visit ? yield* visit.lobby : null, you = visit && (yield* visit.self)
  const race = visit && (yield* visit.race), won = race ? yield* race.winner : ""
  const screen = !visit ? (yield* harbor.away) ? "away" : "home" : race ? "race" : lobby ? "lobby" : "connecting"
  const online = endpoint !== undefined
  const off = (hidden: boolean) => hidden && { hidden: "" }
  const button = (id: string, label: string, doing: Effect.Effect<void>, hidden = false) =>
    h.button.attrs({ id, ...off(hidden) }).on("click", doing).children(label)
  const seat = (side: Side) => {
    const member = sailor(lobby, side)
    if (!member) return "Open seat"
    return member.name + (member === you ? " (you)" : "") + (member.reservedUntil ? " · Away" : member.ready ? " · Ready" : "")
  }
  const link = (id: "invite" | "watch", label: string, hidden = false) =>
    h.a.attrs({
      id, target: "_blank", rel: "noopener noreferrer", ...off(hidden),
      ...(ticket?.[id] && { href: location.pathname + "#join=" + ticket[id] })
    }).children(label + " ", h.svg.attrs({ width: "13", height: "13", viewBox: "0 0 16 16", "aria-hidden": "true" }).children(
      h.path.attrs({ d: "M3 13L13 3M4 3H13V12", stroke: "currentColor", fill: "none", "stroke-width": "2" })))
  const status = {
    home: invited ? "Invited" : "Harbor",
    connecting: "Connecting",
    lobby: lobby?.visibility === "public" ? "Quick match" : "Private",
    race: you?.role === "player" ? names[sides[you.seat]!] : "Spectator",
    away: "Offline"
  }[screen]
  const note = screen === "connecting" ? "Joining the fleet…"
    : screen !== "lobby" ? yield* harbor.note
    : you?.role === "spectator" ? "Watching the lobby. The race starts when both skippers are ready."
    : you?.ready ? "Waiting for the other skipper…" : "Ready up to start. Each invitation works once."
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
      h.span.attr("id", "status").children(status)
    ),
    h.div.attrs({ id: "harbor", ...off(screen === "race") }).children(...(screen === "race" ? [] : h.nodes(still))),
    h.div.attrs({ id: "roster", ...off(screen !== "lobby") }).children(
      h.span.attr("id", "red").children(seat("red")), h.span.attr("id", "blue").children(seat("blue"))),
    h.section.attrs({ id: "home", ...off(screen !== "home") }).children(
      h.label(
        "Skipper name ",
        h.input.attrs({ id: "name", value: "Sailor", maxlength: "20", autocomplete: "off" })
          .on("input", ({ value }) => harbor.rename(value))
      ),
      h.div.class("row").children(
        button("solo", "Solo race", harbor.start("solo"), invited).class("primary"),
        button("quick", "Quick match", harbor.start("quick"), invited || !online).class("accent"),
        button("private", "Private room", harbor.start("private"), invited || !online),
        button("accept", "Accept invitation", harbor.start("invite"), !invited).class("primary")
      )
    ),
    h.section.attrs({ id: "lobby", ...off(screen !== "lobby") }).children(visit && h.div.class("row").children(
      button("ready", you?.ready ? "Cancel ready" : "Ready", visit.ready, you?.role === "spectator").class("primary"),
      button("leave", "Leave lobby", visit.leave)
    )),
    h.section.attrs({ id: "race", ...off(screen !== "race") }).children(
      ...h.nodes(VisitView),
      h.div.class("row").children(
        button("drop", "Drop link", harbor.drop, won !== ""), button("done", "Back to port", harbor.port, won === ""))
    ),
    h.section.attrs({ id: "away", ...off(screen !== "away") }).children(h.div.class("row").children(
      button("resume", "Reconnect", harbor.start("resume"), ticket === null).class("primary"),
      button("return", "Back to port", harbor.port)
    )),
    screen !== "race" && h.p.attr("role", "status").children(note),
    h.nav.attrs({
      "aria-label": "Invitation links",
      ...off(!online || screen !== "lobby" && screen !== "race" || !ticket?.watch)
    }).children(
      link("invite", "Invite player",
        screen !== "lobby" || !ticket?.invite || lobby?.members.filter(member => member.role === "player").length === 2),
      link("watch", "Spectator link")
    )
  )
}))

const pier = Layer.effect(Pier)(Effect.gen(function*() {
  const berths = new Map<string, Berth>()
  if (endpoint) {
    const url = new URL(endpoint, location.href)
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:"
    return { connect: Transport.connect(url), berths }
  }
  const { serve } = yield* club
  const run = yield* FiberSet.makeRuntime()
  return {
    connect: Effect.map(Transport.pair(), ([client, server]) => {
      run(serve(server))
      return client
    }),
    berths
  }
}))
/** A race joins over the link of its visit. The lobby opened the socket and the room named the member. */
const served = Layer.effect(Session.Transport)(Effect.map(Pier, ({ berths }) => ({
  join: (room: string) => Effect.sync(() => ({ ...berths.get(room)!, signature: wire.signature, maxPlayers: 2 }))
})))

if (endpoint && invitation) history.replaceState(null, "", location.pathname)
const app = Effect.runFork(Effect.scoped(
  Browser.run(HarborView, document.getElementById("game")!, { actions: [Pad], clock: Tick.fixed(30) }).pipe(
    Effect.provide(Layer.mergeAll(
      Layer.provideMerge(served, pier),
      Layer.provide(Input.layerBindings({ key: "windward" }), KeyValueStore.layerMemory),
      Canvas.layer
    ))
  )
))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(app)), { once: true })
