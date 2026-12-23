/**
 * The rollback lab: one authority, two clients and an adjustable delay, all in this page.
 *
 * Coral's own session is what the lab draws and counts: `session.state` is its prediction, `session.confirmed` is
 * what the room has settled, and `session.progress()` says how often the prediction had to be run again. A local
 * scene asks for one tick at a time and keeps the last reading.
 */
import { Effect, Layer, Schema, Semaphore } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Message, Scene, Session, Tick } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Dash, Pad, sprint, Track, TrackLogic } from "./rollback-scene.ts"
import { draw } from "./rollback-track.ts"

const room = "lab", signature = "rollback-lab/1", hz = 30
const wire = { match: room, signature, dt: 1 / hz, maxPlayers: 2, maxPrediction: 24 }

const Bench = Input.actions("bench", {
  brake: Input.button([Input.key("KeyA")]),
  accelerate: Input.button([Input.key("KeyD")]),
  dash: Input.button([Input.key("Space")])
})
const pedal = Schema.Literals(["brake", "accelerate"])
/** What Coral's session says after a tick: its prediction, what the room settled, and how often it ran again. */
const Reading = Schema.Struct({
  predicted: Schema.Int, confirmed: Schema.Int, rollbacks: Schema.Int, mispredicted: Schema.Int,
  ahead: sprint, settled: sprint
})

class Toggle extends Message.make("Toggle") {}
class Step extends Message.make("Step") {}
class Leap extends Message.make("Leap") {}
class Delay extends Message.make("Delay", { input: { ticks: Schema.Int } }) {}
class Hold extends Message.make("Hold", { input: { pedal: Schema.NullOr(pedal) } }) {}
class Measured extends Message.make("Measured", { input: { reading: Reading } }) {}

const model = Schema.Struct({
  paused: Schema.Boolean, delay: Schema.Int,
  /** A dash waits here for the next tick of the race, which may be a while away in a paused lab. */
  dash: Schema.Boolean,
  /** The pedal a button holds down. The keys are actions. */
  pedal: Schema.NullOr(pedal), reading: Reading
})
// A focused slider keeps the keys to itself, so letting go of it gives them back to the race.
const steer = () => {
  document.querySelector("canvas")?.focus({ preventScroll: true })
  return undefined
}
const Lab = Scene.local({
  name: "Lab", model, messages: [Toggle, Step, Leap, Delay, Hold, Measured], input: Bench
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

/** The room and its two clients. Each `advance` ticks both clients once and lets the room confirm what it can. */
const bench = Effect.gen(function*() {
  const host = yield* SessionHost.host(Session.online(TrackLogic, { room, seats: 2 }), {
    ...wire, authority: "lab"
  })
  let step = 0, delay = 0
  const connect = (player: string, lag: () => number) =>
    Effect.gen(function*() {
      const seat = yield* host.admit({ player })
      const [mine, theirs] = yield* Transport.pair({ capacity: 256 })
      yield* seat.serve(theirs)
      const held: Held[] = []
      const client = yield* SessionHost.join(TrackLogic, holding(mine, held, () => step, lag), { ...wire, player })
      return { player, link: mine, held, client }
    })

  const coral = yield* connect("0", () => delay)
  const mint = yield* connect("1", () => 1)
  const peers = [coral, mint]

  const read = () => {
    const { session } = coral.client
    const { predicted, confirmed, rollbacks, mispredicted } = session.progress()
    return {
      predicted, confirmed, rollbacks, mispredicted,
      ahead: session.model(Track)!, settled: Session.at(session.confirmed).model(Track)!
    }
  }
  const advance = (move: number, dash: boolean, ticks: number) => Effect.gen(function*() {
    step++
    delay = ticks
    if (dash) coral.client.session.send("0", "Racer", new Dash(), "0")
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
    const due = host.peers.reduce((n, peer) => n + peer.received, 0) + released
    while (host.peers.reduce((n, peer) => n + peer.received, 0) < due) yield* Effect.yieldNow
    yield* Effect.orDie(host.advance())
    for (const peer of peers) yield* peer.client.settle
    return read()
  })
  return { read, advance }
})

export const play = Effect.scoped(Effect.gen(function*() {
  const { read, advance } = yield* bench
  // A tick waits for packets, so the next one queues behind it.
  const turns = yield* Semaphore.make(1)
  const LabLogic = Lab.logic({
    init: () => ({ paused: false, delay: 9, dash: false, pedal: null, reading: read() }),
    update: {
      Toggle: $ => $.evolve({ paused: paused => !paused, dash: false, pedal: null }),
      Step: $ => $.evolve({ dash: false }).run(tick($.model, $.input)),
      Leap: $ => $.evolve({ dash: true }),
      Delay: ($, { ticks }) => $.evolve({ delay: ticks }),
      Hold: ($, { pedal }) => $.evolve({ pedal }),
      Measured: ($, { reading }) => $.evolve({ reading })
    },
    press: { dash: $ => $.evolve({ dash: true }) },
    step: $ => $.model.paused ? $ : $.evolve({ dash: false }).run(tick($.model, $.input))
  })
  const tick = (m: typeof model.Type, input: { readonly brake: boolean; readonly accelerate: boolean }) => {
    const move = input.brake || m.pedal === "brake" ? -1 : input.accelerate || m.pedal === "accelerate" ? 1 : 0.2
    return turns.withPermits(1)(advance(move, m.dash, m.delay)).pipe(
      Effect.map(reading => new Measured({ reading })), Effect.orDie
    )
  }

  const Course = Canvas.scene(LabLogic).make({
    size: [960, 300],
    view: (h, { reading }) => h.paint("track", ctx => draw(ctx, reading.ahead, reading.settled))
  })
  const LabView = Browser.scene(LabLogic).make({
    view(h, { paused, delay, pedal, reading }) {
      // The page keeps Space for the dash, so the other buttons answer it themselves.
      const space = <M>(message: M) => ({ code, repeat }: { readonly code: string; readonly repeat: boolean }) =>
        code === "Space" && !repeat ? message : undefined
      const hold = (id: string, held: typeof pedal, down: boolean, key: string, label: string) =>
        h.button.attr("id", id).class(down && "down")
          .on("pointerdown", new Hold({ pedal: held }), { capturePointer: true })
          .on("pointerup", new Hold({ pedal: null })).on("pointercancel", new Hold({ pedal: null }))
          .on("keydown", space(new Hold({ pedal: null })), { preventDefault: true })
          .children(h.kbd(key), " " + label)
      const figure = (term: string, id: string, value: string) => h.div(h.dt(term), h.dd.attr("id", id).children(value))
      return h.main(
        h.small("ARCADEKIT / MULTIPLAYER"),
        h.header(
          h.h1("Rollback lab"),
          h.button.attr("id", "pause").on("click", new Toggle())
            .on("keydown", space(new Toggle()), { preventDefault: true }).children(paused ? "Resume" : "Pause"),
          " ",
          h.button.attr("id", "step").disabled(!paused).on("click", new Step())
            .on("keydown", space(new Step()), { preventDefault: true }).children("Step")
        ),
        h.div.class("legend").children(h.span("Coral · You"), h.span("Mint · Bot"), h.span("Confirmed position")),
        h.viewport(Course, { label: "Predicted and confirmed race positions" }),
        h.dl(
          figure("Predicted tick", "predicted", String(reading.predicted)),
          figure("Confirmed tick", "confirmed", String(reading.confirmed)),
          figure("Client rollbacks", "count", String(reading.rollbacks)),
          figure("Mispredicted ticks", "last", reading.mispredicted === 0 ? "—" : String(reading.mispredicted))
        ),
        h.div.class("controls").children(
          h.label(
            "Input delay ",
            h.input.attrs({ id: "delay", type: "range", min: "0", max: "18", value: "9" })
              .on("input", ({ value }) => new Delay({ ticks: Number(value) })).on("pointerup", steer),
            h.output.attrs({ id: "latency", for: "delay" }).children(Math.round(delay * 1000 / hz) + " ms")
          ),
          h.div.class("actions").children(
            hold("KeyA", "brake", pedal === "brake" || h.actions.brake, "A", "Brake"),
            hold("KeyD", "accelerate", pedal === "accelerate" || h.actions.accelerate, "D", "Accelerate"),
            h.button.attr("id", "dash").on("click", new Leap()).children(h.kbd("Space"), " Dash")
          )
        ),
        h.p("Both clients and the room run in this page at 30 Hz. Increase the delay to see how far ahead Coral predicts. "
          + "Pause and step through a correction: the dashed box is the position the room has confirmed.")
      )
    }
  })
  return yield* Browser.run(LabView, document.getElementById("game")!, {
    actions: [Bench], clock: Tick.fixed(hz), swallow: ["Space"]
  })
})).pipe(Effect.provide(Layer.provide(Input.layerBindings({ key: "rollback" }), KeyValueStore.layerMemory)))
