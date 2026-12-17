import { Effect, FiberSet } from "effect"
import { Multiplayer } from "arcadekit/multiplayer"
import { Transport } from "arcadekit/transport"
import { countdown, Cup, finish, type Boat, type State } from "./rooms.ts"
import { paint } from "./rooms-paint.ts"
import { club, type Lobby, type Request, type Welcome } from "./rooms-service.ts"

const el = (id: string) => document.getElementById(id)!
const button = (id: string) => el(id) as HTMLButtonElement
const text = (id: string, value: string) => { el(id).textContent = value }
const note = document.querySelector("p")!
const links = document.querySelector("nav")!
const output = document.querySelector("output")!
const needle = document.querySelector<HTMLElement>("#meter i")!
const draw = paint(document.querySelector("canvas")!)
const endpoint = document.querySelector<HTMLMetaElement>('meta[name="cup-server"]')?.content
const invitation = new URLSearchParams(location.hash.slice(1)).get("join")
const name = el("name") as HTMLInputElement
const key = "windward.session"
let ticket: Welcome | undefined
let action = "poll", trim = false
let interrupt: (() => void) | undefined
let mode: Request["mode"] = "solo"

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
  el("roster").hidden = panel !== "lobby" && panel !== "race"
  links.hidden = !endpoint || (panel !== "lobby" && panel !== "race") || !ticket?.watch
  el("invite").hidden = panel !== "lobby" || !ticket?.invite
  text("status", status)
}
function home() {
  save()
  draw()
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
  for (const boat of Cup.players) {
    const p = view.members.find(p => p.role === "player" && p.player === boat)
    text(boat, p ? p.name + (p.id === id ? " (you)" : "") + (p.reservedUntil ? " · Away" : p.ready ? " · Ready" : "") : "Open seat")
  }
  show("lobby", view.visibility === "public" ? "Quick match" : "Private")
  el("invite").hidden ||= view.members.filter(p => p.role === "player").length === 2
  button("ready").hidden = you.role === "spectator"
  text("ready", you.ready ? "Cancel ready" : "Ready")
  button("ready").onclick = () => { action = you.ready ? "wait" : "ready" }
  note.textContent = you.role === "spectator" ? "Watching the lobby. The race starts when both skippers are ready."
    : you.ready ? "Waiting for the other skipper…" : "Ready up to start. Each invitation works once."
}

function render(view: Lobby, player: Boat | undefined, confirmed: State, predicted: State) {
  const { model, tick } = confirmed
  draw(predicted)
  const winner = model.winner
  for (const boat of Cup.players) {
    const p = view.members.find(p => p.role === "player" && p.player === boat)!
    text(boat, (player === boat ? "You" : p.name) + " · " + Math.min(100, Math.floor(100 * model[boat].distance / finish)) + "%")
  }
  const progress = predicted.tick + 1
  const running = !winner && progress >= countdown
  button("trim").hidden = !player || !!winner
  button("drop").hidden = !!winner
  button("done").hidden = !winner
  el("meter").hidden = !player || !!winner
  const position = 1 - Math.abs(progress % 96 / 48 - 1)
  needle.style.left = (position * 100) + "%"
  const cooldown = player && predicted.model[player].next > progress
  button("trim").disabled = !running || !!cooldown
  text("trim", !running ? "Ready in " + Math.ceil((countdown - progress) / 30) : cooldown ? "Sailing…" : "Trim sail")
  output.value = "Race tick " + tick
  note.textContent = winner ? winner === "tie" ? "A dead heat!" : winner === player ? "You won the cup!" :
    (winner === "red" ? "Coral" : "Azure") + " wins the cup!" : player
    ? "Tap Trim sail or press Space when the needle enters the green zone."
    : "Spectating · Coral sails in the upper lane and Azure in the lower lane."
}

function game(link: Transport.Connection, view: Lobby, you: string) {
  return Effect.gen(function*() {
    const me = view.members.find(p => p.id === you)!
    const player = me.role === "player" ? me.player : undefined
    const snapshot = yield* link.receive
    const client = player ? yield* Multiplayer.client(Cup, player, snapshot) : undefined
    const session = client ?? (yield* Multiplayer.spectator(Cup, snapshot))
    show("race", !player ? "Spectator" : player === "red" ? "Coral" : "Azure")
    while (true) {
      const { confirmed, predicted } = yield* session.read(state => state)
      if (client && !confirmed.model.winner) {
        const lead = yield* client.lead
        for (let t = predicted.tick; t < confirmed.tick + lead; t++) {
          const step = yield* client.step({ trim })
          trim = false
          yield* link.send(step.packet)
        }
      }
      render(view, player, confirmed, yield* session.read(s => s.predicted))
      if (confirmed.model.winner) {
        save()
        links.hidden = true
        return
      }
      yield* session.receive(yield* link.receive)
    }
  })
}

const main = Effect.scoped(Effect.gen(function*() {
  const local = endpoint ? undefined : yield* club
  const run = yield* FiberSet.makeRuntime()
  function start(selected: Request["mode"]) {
    if (interrupt) return
    mode = selected
    trim = false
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
        if (state.phase === "playing") return yield* game(link, state, welcome.id)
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
  button("drop").onclick = () => {
    interrupt?.()
    away("Your seat is reserved for 30 seconds.")
  }
  button("leave").onclick = () => { action = "leave" }
  button("done").onclick = button("return").onclick = home
  button("trim").onclick = () => { trim = true }
  window.addEventListener("keydown", e => {
    if (e.code === "Space" && !el("race").hidden && !button("trim").hidden) {
      e.preventDefault()
      if (!e.repeat && !button("trim").disabled) trim = true
    }
  })

  draw()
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
window.addEventListener("pagehide", () => app.interruptUnsafe())
