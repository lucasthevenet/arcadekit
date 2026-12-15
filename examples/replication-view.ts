import { Effect } from "effect"
import { Replica } from "arcadekit/replication"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { ChartView, Expedition, height, hz, interval, survey, width } from "./replication.ts"
import { ocean, specimen } from "./replication-art.ts"

const byId = (id: string) => document.getElementById(id)!
const set = (id: string, value: number | string) => { byId(id).textContent = String(value) }
const endpoint = document.querySelector<HTMLMetaElement>('meta[name="reef-server"]')?.content
const toggle = byId("switch") as HTMLButtonElement
const smooth = byId("smooth") as HTMLInputElement
const canvas = byId("sea") as HTMLCanvasElement
const icon = (byId("specimen") as HTMLCanvasElement).getContext("2d")!
const sea = ocean(canvas)
const help = byId("help").textContent!
const dots = document.querySelectorAll(".steps i")
let watch = location.hash === "#watch"

function controls(signal: AbortSignal) {
  const pressed = new Set<string>()
  let goal: { x: number; y: number } | undefined
  const clear = () => { pressed.clear(); goal = undefined }
  window.addEventListener("blur", clear, { signal })
  for (const kind of ["keydown", "keyup"] as const) {
    window.addEventListener(kind, event => {
      if (event.altKey || event.ctrlKey || event.metaKey || !/^(Arrow(Up|Right|Down|Left)|Key[WASD])$/.test(event.code)) return
      event.preventDefault()
      goal = undefined
      if (kind === "keydown") pressed.add(event.code)
      else pressed.delete(event.code)
    }, { signal })
  }
  canvas.addEventListener("pointerdown", event => {
    canvas.setPointerCapture(event.pointerId)
    goal = sea.point(event)
  }, { signal })
  canvas.addEventListener("pointermove", event => {
    if (canvas.hasPointerCapture(event.pointerId)) goal = sea.point(event)
  }, { signal })
  const held = (dir: string, key: string) => Number(pressed.has("Arrow" + dir) || pressed.has("Key" + key))
  return {
    get goal() { return goal },
    sample: () => goal ? { point: true, x: goal.x * 2 / width - 1, y: goal.y * 2 / height - 1 } :
      { point: false, x: held("Right", "D") - held("Left", "A"), y: held("Down", "S") - held("Up", "W") }
  }
}

const run = Effect.scoped(Effect.gen(function*() {
  const local = endpoint ? undefined : yield* ServerHost.start(Expedition, {}, {
    match: "solo", seed: 71, confirmationDelay: 1, replication: survey
  })
  const connect = Effect.gen(function*() {
    if (local) {
      const [link, peer] = yield* Transport.pair()
      if (!watch) yield* local.awaitInputs("amber")
      yield* Effect.forkScoped(watch ? local.spectate(peer) : local.serve("amber", peer))
      return { link, role: watch ? "spectator" : "amber", lead: 4 }
    }
    const url = new URL(endpoint!, location.href)
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
    if (watch) url.searchParams.set("watch", "1")
    const link = yield* Transport.connect(url)
    return { link, role: yield* link.receive, lead: 7 }
  })

  const play = Effect.scoped(Effect.gen(function*() {
    const { link, role, lead } = yield* connect
    const player = role === "amber" || role === "aqua" ? yield* Replica.player(ChartView, Expedition, role, link) : undefined
    const client = player ?? (yield* Replica.spectator(ChartView, link))
    const active = new AbortController()
    const input = player && controls(active.signal)
    document.body.dataset.role = role
    set("status", role === "amber" ? "Amber pilot" : role === "aqua" ? "Aqua pilot" : "Spectating")
    set("switch", player ? "Spectate" : "Join dive")
    set("link", endpoint ? "WebSocket" : "In memory")
    set("label", player ? "Your target" : "Public view")
    set("help", player ? help : watch ? "Only the submarines and scores are public." : "Both seats are taken. Watching the public view.")
    toggle.disabled = false
    byId("link").dataset.ready = "true"
    let receivedAt = performance.now(), frame = 0, bytes = 0, sent = client.latest.tick
    function draw(now: number) {
      const elapsed = Math.max(0, now - receivedAt) * hz / 1000
      const tick = client.latest.tick - Math.max(0, interval - elapsed)
      sea.draw(smooth.checked ? client.sample(tick) : client.latest, now / 1000, input?.goal)
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      cancelAnimationFrame(frame)
      active.abort()
      toggle.disabled = true
      byId("link").dataset.ready = "false"
    }))
    while (true) {
      const { owner, shared, entities, tick } = client.latest
      const stats = client.stats
      receivedAt = performance.now()
      set("amber", shared.amber)
      set("aqua", shared.aqua)
      set("target", owner?.target ?? "Fleet")
      set("progress", owner ? `${owner.count}/5` : "")
      dots.forEach((dot, i) => dot.classList.toggle("lit", i < (owner?.count ?? 0)))
      icon.setTransform(2, 0, 0, 2, 40, 40)
      icon.clearRect(-20, -20, 40, 40)
      if (owner) specimen(icon, owner.target)
      set("visible", entities.length)
      set("full", stats.full)
      set("delta", stats.delta)
      set("bytes", stats.bytes - bytes)
      bytes = stats.bytes
      if (player && input) {
        sent = Math.max(sent, tick)
        const sample = input.sample()
        while (sent < tick + lead) yield* player.send(++sent, { input: sample })
      }
      yield* client.next
    }
  }))

  while (true) {
    const change = Effect.callback<void>(resume => {
      toggle.onclick = () => {
        watch = document.body.dataset.role !== "spectator"
        resume(Effect.void)
      }
      return Effect.sync(() => { toggle.onclick = null })
    })
    yield* Effect.raceFirst(play, change)
  }
}))
const fiber = Effect.runFork(run.pipe(Effect.catch(() => Effect.sync(() => {
  set("status", "Disconnected")
  set("help", "Reload to join another dive.")
  toggle.disabled = true
}))))
window.addEventListener("pagehide", () => fiber.interruptUnsafe())
