/**
 * The rollback lab: one authority, two clients and an adjustable delay, all in this page.
 *
 * Coral's own session is what the lab draws and counts: `session.state` is its prediction, `session.confirmed` is
 * what the room has settled, and `session.progress()` says how often the prediction had to be run again. The page
 * asks for one tick at a time and keeps the last reading.
 */
import { Effect, Layer, Semaphore } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session, Tick } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Pad, type Reached, SprintGame } from "./rollback-sprint.ts"
import { draw } from "./rollback-track.ts"

const room = "lab", signature = "rollback-lab/1", hz = 30
const wire = { match: room, signature, dt: 1 / hz, maxPlayers: 2, maxPrediction: 24 }

const Keys = Input.actions("Keys", {
  Brake: Input.button([Input.key("KeyA")]),
  Accelerate: Input.button([Input.key("KeyD")]),
  Dash: Input.button([Input.key("Space")])
})
type Pedal = "brake" | "accelerate"

/** What Coral's session says after a tick: its prediction, what the room settled, and how often it ran again. */
interface Reading {
  readonly predicted: number
  readonly confirmed: number
  readonly rollbacks: number
  readonly mispredicted: number
  readonly ahead: Reached
  readonly settled: Reached
}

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

/** The room and its two clients. Each `advance` ticks both clients once and lets the room confirm what it can. */
const bench = Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(SprintGame, { room, seats: 2 }), {
    ...wire, authority: "lab"
  })
  let step = 0, delay = 0
  const connect = (player: string, lag: () => number) =>
    Effect.gen(function*() {
      const seat = yield* host.admit({ player })
      const [mine, theirs] = yield* Transport.pair({ capacity: 256 })
      yield* seat.serve(theirs)
      const held: Held[] = []
      const client = yield* SessionHost.join(SprintGame, holding(mine, held, () => step, lag), { ...wire, player })
      return { player, link: mine, held, client }
    })

  const coral = yield* connect("0", () => delay)
  const mint = yield* connect("1", () => 1)
  const peers = [coral, mint]

  const read = (): Reading => {
    const { session } = coral.client
    const { predicted, confirmed, rollbacks, mispredicted } = session.progress()
    return {
      predicted, confirmed, rollbacks, mispredicted,
      ahead: session.read(sprint => sprint.reached), settled: session.confirmed.game.read(sprint => sprint.reached)
    }
  }
  const advance = (move: number, dash: boolean, ticks: number) => Effect.gen(function*() {
    step++
    delay = ticks
    if (dash) coral.client.session.press("0", Pad.Dash)
    if (step % 145 === 45) mint.client.session.press("1", Pad.Dash)
    yield* coral.client.tick({ actions: { [Pad.Move.id]: move }, groups: [], messages: [] })
    yield* mint.client.tick({
      actions: { [Pad.Move.id]: step % 120 < 60 ? 0.4 : 1 }, groups: [], messages: []
    })
    // Release every packet whose delay has run out, then let the room confirm the ticks it can.
    let released = 0
    for (const peer of peers) {
      const due = peer.held.filter(one => one.due <= step)
      for (const packet of due) yield* peer.link.send(packet.packet)
      peer.held.splice(0, peer.held.length, ...peer.held.filter(one => one.due > step))
      released += due.length
    }
    const due = host.peers.reduce((n, peer) => n + peer.received, 0) + released
    while (host.peers.reduce((n, peer) => n + peer.received, 0) < due) yield* Effect.yieldNow
    yield* Effect.orDie(host.advance())
    for (const peer of peers) yield* peer.client.settle
    return read()
  })
  return { read, advance }
})

class Lab extends Node.Service<Lab>()("Lab", {
  make: Effect.fnUntraced(function*({ read, advance }: Effect.Success<typeof bench>) {
    const reading = yield* Node.state(read())
    const paused = yield* Node.state(false), stepping = yield* Node.state(false)
    const delay = yield* Node.state(9)
    /** A dash waits here for the next tick of the race, which may be a while away in a paused lab. */
    const dash = yield* Node.state(false)
    /** The pedal that a finger is on, and the one that is down, by finger or by key. */
    const held = yield* Node.state<Pedal | null>(null), pedal = yield* Node.state<Pedal | null>(null)
    // A tick waits for packets, so the next one queues behind it.
    const turns = yield* Semaphore.make(1)

    yield* Canvas.paint(h => Effect.map(reading.get, ({ ahead, settled }) =>
      h.paint("track", ctx => draw(ctx, ahead, settled))))
    yield* Node.connect(Node.pressed(Keys.Dash), () => dash.set(true))
    yield* Node.process(Effect.gen(function*() {
      const [player] = yield* Node.players, finger = yield* held.get
      const keys = player === undefined ? undefined : yield* Node.input(Keys, player)
      const down = keys?.Brake ? "brake" : keys?.Accelerate ? "accelerate" : finger
      yield* pedal.set(down)
      if ((yield* paused.get) && !(yield* stepping.get)) return
      yield* stepping.set(false)
      const move = down === "brake" ? -1 : down === "accelerate" ? 1 : 0.2
      yield* Node.fork(turns.withPermits(1)(advance(move, yield* dash.get, yield* delay.get)).pipe(
        Effect.flatMap(reading.set), Effect.orDie
      ))
      yield* dash.set(false)
    }))
    return {
      reading: reading.get, paused: paused.get, delay: delay.get, pedal: pedal.get,
      dash: dash.set(true), step: stepping.set(true), lag: delay.set, hold: held.set,
      pause: Effect.all([paused.update(paused => !paused), dash.set(false), held.set(null)])
    }
  })
}) {}

const course = Browser.surface(Lab, { size: [960, 300] })

// A focused slider keeps the keys to itself, so letting go of it gives them back to the race.
const steer = Effect.sync(() => document.querySelector<HTMLElement>("[data-arcadekit-surface]")?.focus({ preventScroll: true }))

const LabView = Browser.node(Lab, Effect.fnUntraced(function*(h, lab) {
  const { predicted, confirmed, rollbacks, mispredicted } = yield* lab.reading
  const paused = yield* lab.paused, delay = yield* lab.delay, down = yield* lab.pedal
  const pedal = (id: Pedal, key: string, label: string) =>
    h.button.attr("id", id).class(down === id && "down")
      .on("pointerdown", lab.hold(id), { capturePointer: true })
      .on("pointerup", lab.hold(null)).on("pointercancel", lab.hold(null))
      .children(h.kbd(key), " " + label)
  const figure = (term: string, id: string, value: string) => h.div(h.dt(term), h.dd.attr("id", id).children(value))
  return h.main(
    h.small("ARCADEKIT / MULTIPLAYER"),
    h.header(
      h.h1("Rollback lab"),
      h.button.attr("id", "pause").on("click", lab.pause).children(paused ? "Resume" : "Pause"),
      " ",
      h.button.attr("id", "step").disabled(!paused).on("click", lab.step).children("Step")
    ),
    h.div.class("legend").children(h.span("Coral · You"), h.span("Mint · Bot"), h.span("Confirmed position")),
    h.viewport(course, { label: "Predicted and confirmed race positions" }),
    h.dl(
      figure("Predicted tick", "predicted", String(predicted)),
      figure("Confirmed tick", "confirmed", String(confirmed)),
      figure("Client rollbacks", "count", String(rollbacks)),
      figure("Mispredicted ticks", "last", mispredicted === 0 ? "—" : String(mispredicted))
    ),
    h.div.class("controls").children(
      h.label(
        "Input delay ",
        h.input.attrs({ id: "delay", type: "range", min: "0", max: "18", value: "9" })
          .on("input", ({ value }) => lab.lag(Number(value))).on("pointerup", steer),
        h.output.attrs({ id: "latency", for: "delay" }).children(Math.round(delay * 1000 / hz) + " ms")
      ),
      h.div.class("actions").children(
        pedal("brake", "A", "Brake"),
        pedal("accelerate", "D", "Accelerate"),
        h.button.attr("id", "dash").on("click", lab.dash).children(h.kbd("Space"), " Dash")
      )
    ),
    h.p("Both clients and the room run in this page at 30 Hz. Increase the delay to see how far ahead Coral predicts. "
      + "Pause and step through a correction: the dashed box is the position the room has confirmed.")
  )
}))

export const play = Effect.scoped(Effect.gen(function*() {
  return yield* Browser.run(LabView, document.getElementById("game")!, {
    props: yield* bench, actions: [Keys], clock: Tick.fixed(hz)
  })
})).pipe(Effect.provide([
  Layer.provide(Input.layerBindings({ key: "rollback" }), KeyValueStore.layerMemory), Canvas.layer
]))
