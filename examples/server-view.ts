import { Effect, Queue, Stream } from "effect"
import { ClientHost } from "arcadekit/client"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Court, human, Rally, Serve, type Player } from "./server.ts"
import { court } from "./server-court.ts"

const canvas = document.querySelector("canvas")!
const draw = court(canvas)
const status = document.querySelector("strong")!
const output = document.querySelector("output")!
const el = (id: string) => document.getElementById(id)!
const start = document.querySelector<HTMLButtonElement>("#start")!
const endpoint = document.querySelector<HTMLMetaElement>('meta[name="rally-server"]')?.content
draw(Court.initial({}).model, "coral")

const connect = Effect.gen(function*() {
  if (endpoint) {
    const url = new URL(endpoint, location.href)
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
    const link = yield* Transport.connect(url)
    const text = yield* link.receive
    if (text === "full") return yield* Effect.fail("full" as const)
    const { player, match }: { player: unknown; match: string } = JSON.parse(text)
    if (player !== "coral" && player !== "blue") return yield* Effect.fail("full" as const)
    return { link, player, match } as const
  }
  const server = yield* ServerHost.start(Rally, {}, { match: "practice", seed: 17, confirmationDelay: 1 })
  const [link, remote] = yield* Transport.pair()
  yield* Effect.forkScoped(server.serve("coral", remote))
  return { link, player: "coral", match: server.match } as const
})

function controls(signal: AbortSignal, serve: () => void) {
  let aim = 0, up = false, down = false
  start.onclick = serve
  for (const id of ["up", "down"]) {
    const button = el(id)
    button.addEventListener("pointerdown", event => {
      button.setPointerCapture(event.pointerId)
      if (id === "up") up = true
      else down = true
    }, { signal })
    button.addEventListener("lostpointercapture", () => {
      if (id === "up") up = false
      else down = false
    }, { signal })
    button.addEventListener("click", e => {
      if (e.detail === 0) aim = Math.max(-1, Math.min(1, aim + (id === "up" ? -.3 : .3)))
    }, { signal })
  }
  window.addEventListener("blur", () => { up = down = false }, { signal })
  for (const kind of ["keydown", "keyup"] as const) {
    window.addEventListener(kind, event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const pressed = kind === "keydown"
      if (event.code === "ArrowUp" || event.code === "KeyW") up = pressed
      else if (event.code === "ArrowDown" || event.code === "KeyS") down = pressed
      else if (event.code === "Space") {
        if (!event.repeat && pressed && !start.disabled) serve()
      } else return
      event.preventDefault()
    }, { signal })
  }
  const point = (event: PointerEvent) => {
    const b = canvas.getBoundingClientRect()
    aim = Math.max(-1, Math.min(1, ((event.clientY - b.top) / b.height - .5) * 490 / 152))
  }
  canvas.addEventListener("pointerdown", event => {
    canvas.setPointerCapture(event.pointerId)
    point(event)
  }, { signal })
  canvas.addEventListener("pointermove", event => {
    if (canvas.hasPointerCapture(event.pointerId)) point(event)
  }, { signal })
  return () => {
    aim = Math.max(-1, Math.min(1, aim + (Number(down) - Number(up)) * .12))
    return { active: true, aim }
  }
}

const play = Effect.scoped(Effect.gen(function*() {
  const { link, player, match } = yield* connect
  const listeners = new AbortController()
  yield* Effect.addFinalizer(() => Effect.sync(() => {
    listeners.abort()
    start.onclick = null
    start.disabled = true
  }))
  const presses = yield* Queue.dropping<Serve>(1)
  const input = Effect.sync(controls(listeners.signal, () => Queue.offerUnsafe(presses, new Serve())))
  const client = yield* ClientHost.join(Rally.definition, {
    match, player, players: Rally.players, connect: Effect.succeed(link)
  }, { input })
  el("link").textContent = endpoint ? "WebSocket" : "In memory"
  el("link").dataset.ready = "true"
  if (endpoint) el("tip").textContent = "Open a second tab for two players."

  yield* Effect.forkScoped(Stream.runForEach(client.prediction.changes(s => s), ({ confirmed, predicted }) => Effect.sync(() => {
    const m = confirmed.model
    const local = predicted.model
    draw(local, player)
    const label = (id: Player) => {
      if (player === id) return "You"
      if (!human(confirmed.tick, m[id].last)) return "CPU"
      return id === "coral" ? "Player 1" : "Player 2"
    }
    el("left").textContent = label("coral")
    el("right").textContent = label("blue")
    el("coral").textContent = String(m.coral.score)
    el("blue").textContent = String(m.blue.score)
    const won = m.coral.score === 5 || m.blue.score === 5
    status.hidden = !won
    if (won) status.textContent = m[player].score === 5 ? "You win!" : "Opponent wins"
    start.disabled = local.playing
    start.textContent = local.playing ? "Rally · " + local.rally : won ? "Play again" : "Serve"
    output.value = "30 Hz · Tick " + confirmed.tick
  })))
  yield* Effect.raceFirst(client.awaitExit, Effect.forever(
    Queue.take(presses).pipe(Effect.flatMap(action => client.player.send(action)))
  ))
}))

const fiber = Effect.runFork(play.pipe(Effect.catch(error => Effect.sync(() => {
  el("link").textContent = "Offline"
  el("link").dataset.ready = "false"
  status.hidden = false
  status.textContent = error === "full" ? "Court full" : "Connection closed"
  el("tip").textContent = "Reload to try again."
}))))
window.addEventListener("pagehide", () => fiber.interruptUnsafe())
