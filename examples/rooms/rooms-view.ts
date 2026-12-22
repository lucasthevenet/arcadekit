/**
 * The page the Windward Cup runs: an imperative lobby that owns the socket, and the scene tree that races.
 *
 * The lobby speaks its own small protocol until the room says the match is on, then hands that same socket to the
 * tree through `Session.Transport`. The room decides which member this page plays; the page never names one.
 */
import { Context, Deferred, Effect, Fiber, FiberSet, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions, Message, Scene, Session, Tick } from "arcadekit"
import { Canvas, Screen } from "arcadekit/browser"
import { Transport } from "arcadekit/transport"
import { countdown, Course, CourseLogic, finish, Pad, Skipper, SkipperLogic, Trim, type Side } from "./rooms.ts"
import { paint } from "./rooms-paint.ts"
import { club, wire, type Lobby, type Request, type Welcome } from "./rooms-service.ts"

const el = (id: string) => document.getElementById(id)!
const button = (id: string) => el(id) as HTMLButtonElement
const text = (id: string, value: string) => { el(id).textContent = value }
const note = document.querySelector("p")!
const links = document.querySelector("nav")!
const draw = paint()
/** The still harbour behind the lobby. The race draws the same picture on the view's own surface. */
const harbour = (el("harbor") as HTMLCanvasElement).getContext("2d")!
const endpoint = document.querySelector<HTMLMetaElement>('meta[name="cup-server"]')?.content
const invitation = new URLSearchParams(location.hash.slice(1)).get("join")
const name = el("name") as HTMLInputElement
const key = "windward.session"
let ticket: Welcome | undefined
let action = "poll"
let interrupt: (() => void) | undefined
let mode: Request["mode"] = "solo"
/** What the lobby settled before it handed the socket over: the match, and the name in each lane. */
let match = ""
let crew: Readonly<Record<Side, string>> = { red: "Coral", blue: "Azure" }

/** The two page actions the race view offers. The lobby owns the socket, so it runs them. */
export class Helm extends Context.Service<Helm, {
  readonly drop: Effect.Effect<void>
  readonly done: Effect.Effect<void>
}>()("windward-cup/Helm") {}

export class Drop extends Message.make("Drop", {}) {}
export class Done extends Message.make("Done", {}) {}

export const CupCanvas = Canvas.scene(CourseLogic).make({
  size: [920, 380],
  view: (h, model) => h.paint("cup", ctx => draw(ctx, model, h.tick, side => h.lerp(m => m[side].distance)))
})

/** The controls of one skipper. Every peer draws every skipper, and only its own player's has a trim button. */
export const SkipperScreen = Screen.scene(SkipperLogic).make({
  view: h => {
    const course = h.get(Course)
    if (course === undefined || course.winner || !h.seats.some(({ player }) => player === h.key)) return h.span()
    const progress = course.tick + 1
    const waiting = progress < countdown
    const cooling = course[h.props.side].next > progress
    return h.span.children(
      h.div.attrs({ id: "meter", "aria-hidden": "true" }).children(
        h.div(),
        h.i.attr("style", "left:" + (1 - Math.abs(progress % 96 / 48 - 1)) * 100 + "%")
      ),
      h.button.attrs({ id: "trim", ...(waiting || cooling ? { disabled: "" } : {}) }).on("click", new Trim())
        .children(waiting ? "Ready in " + Math.ceil((countdown - progress) / 30) : cooling ? "Sailing…" : "Trim sail")
    )
  }
})

export const CupScreen = Screen.scene(CourseLogic).make({
  view: (h, model) => {
    const skippers = h.all(Skipper)
    const me = h.seats[0]?.player
    const mine = me === undefined ? undefined : skippers.get(me)?.side
    const sailed = (side: Side) => [...skippers].find(([, skipper]) => skipper.side === side)
    const lane = (side: Side) => {
      const at = sailed(side)
      const who = at === undefined ? "CPU" : at[0] === me ? "You" : crew[side]
      return who + " · " + Math.min(100, Math.floor(100 * model[side].distance / finish)) + "%"
    }
    return h.div.children(
      h.div.attr("id", "lanes").children(
        h.span.attr("id", "coral").children(lane("red")),
        h.span.attr("id", "azure").children(lane("blue"))
      ),
      h.viewport(CupCanvas, { label: "Two boats racing to the windward mark. Trim the sail to catch a gust." }),
      h.div.class("info").children(
        h.children.skippers(SkipperScreen),
        h.output("Race tick " + model.tick)
      ),
      h.p.attr("role", "status").children(
        model.winner === "" ? mine === undefined
          ? "Spectating · Coral sails in the upper lane and Azure in the lower lane."
          : "Tap Trim sail or press Space when the needle enters the green zone."
          : model.winner === "tie" ? "A dead heat!"
          : model.winner === mine ? "You won the cup!"
          : (model.winner === "red" ? "Coral" : "Azure") + " wins the cup!"
      )
    )
  }
})

/** The page's own root: the race below it is one session, and the two page actions sit beside it. */
export const Harbor = Scene.local({ name: "Harbor", messages: [Drop, Done] })
export const HarborLogic = Harbor.logic({
  uses: [Scene.optional(Course)],
  children: () => ({ cup: Session.online(CourseLogic, { room: match, seats: 2 }) }),
  update: {
    Drop: $ => $.run(Helm.use(helm => helm.drop)),
    Done: $ => $.run(Helm.use(helm => helm.done))
  }
})

export const HarborView = Screen.scene(HarborLogic).make({
  view: h => {
    const winner = h.get(Course)?.winner ?? ""
    return h.div.children(
      h.children.cup(CupScreen),
      h.div.class("row").children(
        h.button.attrs({ id: "drop", ...(winner ? { hidden: "" } : {}) }).on("click", new Drop())
          .children("Drop link"),
        h.button.attrs({ id: "done", ...(winner ? {} : { hidden: "" }) }).on("click", new Done())
          .children("Back to port")
      )
    )
  }
})

/** The room this page already reached. The lobby opened the socket and the room named the member. */
const served = (connection: Transport.Connection, member: string | null) =>
  Layer.succeed(Session.Transport)(Session.Transport.of({
    join: () => Effect.succeed({ connection, member, signature: wire.signature, maxPlayers: 2 })
  }))

const bindings = Layer.provide(Actions.layerBindings({ key: "windward" }), KeyValueStore.layerMemory)

function save(value?: Welcome) {
  ticket = value
  if (!endpoint) return
  try {
    if (ticket) sessionStorage.setItem(key, JSON.stringify(ticket))
    else sessionStorage.removeItem(key)
  } catch { /* Embedded browsers may restrict storage. The current page still has the ticket. */ }
}
function show(panel: string, status: string) {
  for (const section of document.querySelectorAll("section")) section.hidden = section.id !== panel
  el("roster").hidden = panel !== "lobby"
  el("harbor").hidden = panel === "race"
  links.hidden = !endpoint || (panel !== "lobby" && panel !== "race") || !ticket?.watch
  el("invite").hidden = panel !== "lobby" || !ticket?.invite
  text("status", status)
}
function home() {
  save()
  show("home", "Harbor")
  el("accept").hidden = true
  el("solo").hidden = false
  el("quick").hidden = el("private").hidden = !endpoint
  note.textContent = endpoint ? "Race the computer, find another skipper or invite a friend." : "Race the computer with an in-memory connection."
}
function away(message: string) {
  show("away", "Offline")
  note.textContent = message
  button("resume").hidden = !ticket
}

function lobby(view: Lobby, id: string) {
  const you = view.members.find(p => p.id === id)!
  for (const [seat, lane] of (["red", "blue"] as const).entries()) {
    const p = view.members.find(p => p.role === "player" && p.seat === seat)
    text(lane, p ? p.name + (p.id === id ? " (you)" : "") + (p.reservedUntil ? " · Away" : p.ready ? " · Ready" : "") : "Open seat")
  }
  show("lobby", view.visibility === "public" ? "Quick match" : "Private")
  el("invite").hidden ||= view.members.filter(p => p.role === "player").length === 2
  button("ready").hidden = you.role === "spectator"
  text("ready", you.ready ? "Cancel ready" : "Ready")
  button("ready").onclick = () => { action = you.ready ? "wait" : "ready" }
  note.textContent = you.role === "spectator" ? "Watching the lobby. The race starts when both skippers are ready."
    : you.ready ? "Waiting for the other skipper…" : "Ready up to start. Each invitation works once."
}

/** Hand the lobby's socket to the tree and let it run the match until the page leaves it. */
function game(link: Transport.Connection, view: Lobby, you: string) {
  const me = view.members.find(p => p.id === you)!
  const seat = me.role === "player" ? me.seat : null
  match = view.id
  crew = {
    red: view.members.find(p => p.role === "player" && p.seat === 0)?.name ?? "Coral",
    blue: view.members.find(p => p.role === "player" && p.seat === 1)?.name ?? "Azure"
  }
  show("race", seat === null ? "Spectator" : seat === 0 ? "Coral" : "Azure")
  el("game").replaceChildren()
  return Screen.run(HarborView, el("game"), { actions: [Pad], clock: Tick.fixed(30) }).pipe(
    Effect.provide(bindings),
    Effect.provide(served(link, seat === null ? null : String(seat)))
  )
}

const main = Effect.scoped(Effect.gen(function*() {
  const local = endpoint ? undefined : yield* club
  const run = yield* FiberSet.makeRuntime()
  function start(selected: Request["mode"]) {
    if (interrupt) return
    mode = selected
    action = "poll"
    show("", "Connecting")
    note.textContent = "Joining the fleet…"
    const task = Effect.scoped(Effect.gen(function*() {
      let link: Transport.Connection
      if (local) {
        const [client, server] = yield* Transport.pair()
        run(local.serve(server))
        link = client
      } else {
        const url = new URL(endpoint!, location.href)
        url.protocol = location.protocol === "https:" ? "wss:" : "ws:"
        link = yield* Transport.connect(url)
      }
      const request: Request = {
        mode, name: name.value.trim() || "Sailor", credential: ticket?.credential ?? "",
        code: mode === "resume" ? ticket!.resumeToken : mode === "invite" ? invitation! : ""
      }
      yield* link.send(JSON.stringify(request))
      const welcome: Welcome | { error: string } = JSON.parse(yield* link.receive)
      if ("error" in welcome) {
        if (welcome.error !== "busy") save()
        away(welcome.error === "invitation" ? "This invitation was used or expired." :
          welcome.error === "busy" ? "Still closing the last connection. Try again." : "That seat is unavailable.")
        return
      }
      save(welcome)
      for (const id of ["invite", "watch"] as const) {
        const a = el(id) as HTMLAnchorElement
        if (welcome[id]) a.href = location.pathname + "#join=" + welcome[id]
        else a.removeAttribute("href")
      }
      while (true) {
        const next = action
        action = "poll"
        yield* link.send(next)
        if (next === "leave") return home()
        const state: Lobby | { error: string } = JSON.parse(yield* link.receive)
        if ("error" in state) return home()
        if (state.phase === "playing") {
          // The view asks to leave through `Helm`; whichever answer comes first ends the match on this page.
          const left = yield* Deferred.make<"drop" | "done">()
          const how = yield* Effect.raceFirst(
            Effect.as(game(link, state, welcome.id), "done" as const),
            Deferred.await(left)
          ).pipe(Effect.provideService(Helm, {
            drop: Effect.sync(() => Deferred.doneUnsafe(left, Effect.succeed("drop" as const))),
            done: Effect.sync(() => Deferred.doneUnsafe(left, Effect.succeed("done" as const)))
          }))
          return how === "drop" ? away("Your seat is reserved for 30 seconds.") : home()
        }
        lobby(state, welcome.id)
        yield* Effect.sleep(180)
      }
    }))
    const fiber = run(task.pipe(
      Effect.catch(() => Effect.sync(() => away(ticket ? "Your seat is reserved for 30 seconds." : "Connection unavailable."))),
      Effect.ensuring(Effect.sync(() => { interrupt = undefined }))
    ))
    interrupt = () => fiber.interruptUnsafe()
  }

  for (const id of ["solo", "quick", "private", "resume"] as const) button(id).onclick = () => start(id)
  button("accept").onclick = () => start("invite")
  button("leave").onclick = () => { action = "leave" }
  button("return").onclick = home

  draw(harbour)
  if (endpoint && !invitation) {
    try { ticket = JSON.parse(sessionStorage.getItem(key) ?? "null") ?? undefined } catch { /* Storage unavailable. */ }
  }
  if (ticket) away("A recent seat may still be available.")
  else if (endpoint && invitation) {
    history.replaceState(null, "", location.pathname)
    show("home", "Invited")
    el("solo").hidden = el("quick").hidden = el("private").hidden = true
    el("accept").hidden = false
    note.textContent = "Enter your skipper name to join the private invitation."
  } else home()
  yield* Effect.never
}))
const app = Effect.runFork(main)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(app)))
