/**
 * The rollback lab: one authority, two clients and an adjustable delay, all in this page.
 *
 * Nothing here keeps a copy of the simulation. Coral's own session is what the lab draws and counts: `session.state`
 * is its prediction, `session.confirmed` is what the room has settled, and `session.progress()` says how often the
 * prediction had to be run again.
 */
import { Effect } from "effect"
import { Session, Tick } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Dash, Pad, TrackLogic, Track, type Model } from "./rollback-scene.ts"
import { draw } from "./rollback-track.ts"

const room = "lab", signature = "rollback-lab/1", hz = 30
const wire = { match: room, signature, dt: 1 / hz, maxPlayers: 2, maxPrediction: 24 }

const nextFrame = Effect.callback<number>(resume => {
  const id = requestAnimationFrame(now => resume(Effect.succeed(now)))
  return Effect.sync(() => cancelAnimationFrame(id))
})

/** A packet a client has sent that the room has not been given yet, so a late frame arrives after its tick. */
interface Held {
  readonly due: number
  readonly packet: string
}

/** The client's end of the link, with its sends held back by the delay the slider asks for. */
const holding = (link: Transport.Connection, held: Held[], now: () => number, lag: () => number): Transport.Connection =>
  Object.freeze({
    receive: link.receive,
    send: (packet: string) => Effect.sync(() => void held.push({ due: now() + lag(), packet })),
    close: link.close
  })

/** The sprint as the lab draws it: the track's own model, out of the commit it was read from. */
const sprint = (state: { readonly nodes: ReadonlyArray<{ readonly path: string; readonly model: unknown }> }) =>
  state.nodes.find(node => node.path === Track.name)!.model as Model

export const play = Effect.scoped(Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(TrackLogic, { room, seats: 2 }), {
    ...wire, authority: "lab"
  })
  let step = 0
  const connect = (player: string, lag: () => number) =>
    Effect.gen(function*() {
      const seat = yield* host.admit({ player })
      const [mine, theirs] = yield* Transport.pair({ capacity: 256 })
      yield* seat.serve(theirs)
      const held: Held[] = []
      const client = yield* SessionHost.join(TrackLogic, holding(mine, held, () => step, lag), { ...wire, player })
      return { player, link: mine, held, client }
    })

  const el = (id: string) => document.getElementById(id)!
  const delay = document.querySelector<HTMLInputElement>("#delay")!
  const stepButton = document.querySelector<HTMLButtonElement>("#step")!
  const ctx = document.querySelector("canvas")!.getContext("2d")!
  const coral = yield* connect("0", () => delay.valueAsNumber)
  const mint = yield* connect("1", () => 1)
  const peers = [coral, mint]

  const clock = Tick.driver(Tick.fixed(hz))
  let paused = false, steps = 0, dash = false
  const held = new Set<string>()
  const listeners = new AbortController()
  const signal = listeners.signal
  yield* Effect.addFinalizer(() => Effect.sync(() => listeners.abort()))

  function reset() {
    held.clear()
    dash = false
    clock.reset()
  }
  function toggle() {
    paused = !paused
    steps = 0
    stepButton.disabled = !paused
    el("pause").textContent = paused ? "Resume" : "Pause"
    reset()
  }
  function labelDelay() {
    el("latency").textContent = Math.round(delay.valueAsNumber * 1000 / hz) + " ms"
  }
  labelDelay()
  delay.addEventListener("input", labelDelay, { signal })
  el("pause").addEventListener("click", toggle, { signal })
  stepButton.addEventListener("click", () => { steps++ }, { signal })
  window.addEventListener("blur", reset, { signal })
  document.addEventListener("visibilitychange", reset, { signal })
  window.addEventListener("keydown", event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (event.code === "Space" && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault()
      if (!event.repeat) dash = true
    } else if (event.code === "KeyD" || event.code === "KeyA") {
      held.add(event.code)
    }
  }, { signal })
  window.addEventListener("keyup", event => { held.delete(event.code) }, { signal })
  for (const key of ["KeyA", "KeyD"]) {
    const button = el(key)
    button.addEventListener("pointerdown", event => {
      button.setPointerCapture(event.pointerId)
      held.add(key)
    }, { signal })
    button.addEventListener("lostpointercapture", () => { held.delete(key) }, { signal })
  }
  el("dash").addEventListener("click", () => { dash = true }, { signal })

  const advance = Effect.gen(function*() {
    step++
    const move = held.has("KeyA") ? -1 : held.has("KeyD") ? 1 : 0.2
    if (dash) coral.client.session.send("0", "Racer", new Dash(), "0")
    dash = false
    if (step % 145 === 45) mint.client.session.send("1", "Racer", new Dash(), "1")
    yield* coral.client.tick({ actions: { [Pad.move.id]: move }, groups: [], messages: [] })
    yield* mint.client.tick({
      actions: { [Pad.move.id]: step % 120 < 60 ? 0.4 : 1 }, groups: [], messages: []
    })
    // Release every packet whose delay has run out, then let the room confirm the ticks it can.
    let released = 0
    for (const peer of peers) {
      const due = peer.held.filter(one => one.due <= step)
      for (const packet of due) yield* peer.link.send(packet.packet)
      peer.held.splice(0, peer.held.length, ...peer.held.filter(one => one.due > step))
      released += due.length
    }
    const read = host.peers.reduce((n, peer) => n + peer.received, 0) + released
    while (host.peers.reduce((n, peer) => n + peer.received, 0) < read) yield* Effect.yieldNow
    yield* Effect.orDie(host.advance())
    for (const peer of peers) yield* peer.client.settle
  })

  yield* Effect.forever(Effect.gen(function*() {
    const now = yield* nextFrame
    const count = paused ? Math.min(1, steps) : clock.advance(now).steps
    if (paused) steps -= count
    for (let i = 0; i < count; i++) yield* advance
    const { session } = coral.client
    const progress = session.progress()
    draw(ctx, sprint(session.state), sprint(session.confirmed))
    el("predicted").textContent = String(progress.predicted)
    el("confirmed").textContent = String(progress.confirmed)
    el("count").textContent = String(progress.rollbacks)
    el("last").textContent = progress.mispredicted === 0 ? "—" : String(progress.mispredicted)
    for (const id of ["KeyA", "KeyD"]) el(id).classList.toggle("down", held.has(id))
  }))
}))
