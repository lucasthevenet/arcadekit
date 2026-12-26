/**
 * The standalone page: Slipstream, with a test room beside it.
 *
 * The panel on the right is not part of the page. It picks the scenario, breaks the link and ends the run, and it
 * never sends a gameplay message. The room it stands for is a `SessionHost` in this same page: the queue reserves it,
 * `Session.Transport` hands the page the socket for it, and a pacer plays the other member.
 */
import { Deferred, Effect, Layer, Schema, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { UiSchema } from "effect/ui"
import { BrowserHost as HtmlHost, Html, HtmlHead } from "effect/ui/html"
import { Input, Session, Tick } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { ArenaGame, Pad } from "./rally.ts"
import { Matchmaking, type News, Party, WebRally } from "./rally-page.ts"

const signature = "slipstream/1"

// The test server sits outside WebRally. Its controls never send gameplay messages.
const Stage = Schema.Literals(["practice", "search", "join", "race", "ended"])
const Message = UiSchema.TaggedEnum({
  Scenario: { value: Schema.String }, Status: { stage: Stage, text: Schema.String },
  Party: { id: Schema.NullOr(Schema.String) }, Disconnect: {}, End: {}
})
const ServerPanel = Html.component({
  name: "ServerPanel",
  model: Schema.Struct({ stage: Stage, text: Schema.String, scenario: Schema.String, party: Schema.NullOr(Schema.String) }),
  message: Message, events: Schema.Literals(["disconnect", "end"])
}).make({
  init: () => ({ stage: "practice", text: "Practice while the queue finds a rival.", scenario: "race", party: null }),
  update: {
    Scenario: ($, { value }) => $.evolve({ scenario: value }),
    Status: ($, { stage, text }) => $.evolve({ stage, text }),
    Party: ($, { id }) => $.evolve({ party: id }),
    Disconnect: $ => $.emit("disconnect"),
    End: $ => $.emit("end")
  },
  head: ({ model }) => [
    HtmlHead.bodyData("data-stage", model.stage),
    ...(model.party ? [HtmlHead.bodyData("data-party", model.party)] : [])
  ],
  view: (h, m) => {
    const option = (value: string, label: string) => h.option.attr("value", value).selected(m.scenario === value).children(label)
    return h.div(
      h.section.attr("aria-label", "Matchmaking").children(
        h.label("Connection ",
          h.select.attrs({ id: "scenario", "aria-label": "Connection scenario" }).disabled(m.stage !== "practice")
            .on("change", ({ value }) => Message.Scenario({ value })).children(
              option("race", "Local server"), option("queue-error", "Queue unavailable"), option("bad-snapshot", "Invalid snapshot")
            )
        ),
        h.button.attrs({ id: "drop", hidden: m.stage === "race" ? undefined : "" })
          .on("click", Message.Disconnect()).children("Disconnect"),
        h.button.attr("id", "end").disabled(m.stage === "ended").on("click", Message.End()).children("End run")
      ),
      h.p.attrs({ role: "status", id: "status" }).children(m.text)
    )
  }
})

/** One sampled tick with the boost going down, which is how the pacer plays its member. */
const tap: Input.Frame = Object.freeze({
  actions: { [Pad.Boost.id]: { held: true, pressed: true } }, groups: [], messages: []
})

const demo = Effect.scoped(Effect.gen(function*() {
  const end = yield* Deferred.make<void>()
  let disconnect: Deferred.Deferred<void> | undefined
  let dropped = false
  const panel = yield* HtmlHost.mountEffect(ServerPanel, {}, document.getElementById("server")!, {
    onEmit: event => {
      if (event === "end") return void Deferred.doneUnsafe(end, Effect.void)
      if (disconnect === undefined) return
      dropped = true
      Deferred.doneUnsafe(disconnect, Effect.void)
    }
  })
  const display = (stage: typeof Stage.Type, text: string) => panel.send(Message.Status({ stage, text }))

  /**
   * The room each search reserved, by its name. The queue opens the socket and `Session.Transport` hands it to the
   * page; `over` is how the queue hears that the page has let go of it.
   */
  const rooms = new Map<string, {
    readonly connection: Transport.Connection
    readonly member: string | null
    readonly over: Deferred.Deferred<void>
  }>()
  let sequence = 0

  /** Open the room: a host, a seat reserved for this page, and the other member played here. */
  const reserve = (badSnapshot: boolean) =>
    Effect.gen(function*() {
      const room = "race-" + ++sequence
      display("join", "Connecting to the circuit…")
      yield* Effect.sleep(650)
      const [mine, theirs] = yield* Transport.pair()
      const over = yield* Deferred.make<void>()
      yield* Effect.addFinalizer(() => Effect.sync(() => { rooms.delete(room) }))
      if (badSnapshot) {
        rooms.set(room, { connection: mine, member: "0", over })
        yield* theirs.send("bad snapshot")
        return { room, over }
      }
      const host = yield* SessionHost.host(
        Session.online(ArenaGame, { props: { map: "circuit" }, room, seats: 2 }),
        { match: room, signature, maxPlayers: 2, dt: 1 / 30, confirmationDelay: 2 }
      )
      const seat = yield* host.admit()
      rooms.set(room, { connection: mine, member: seat.player, over })
      yield* seat.serve(theirs)
      // The other member is played here: a boost every 23 ticks, which is about every three quarters of a second.
      const pacer = host.members.find(({ player }) => player !== seat.player)?.player
      let beat = 0
      yield* Effect.forkScoped(Effect.orDie(Effect.forever(Effect.gen(function*() {
        yield* Effect.sleep(1000 / host.rate)
        beat++
        yield* host.advance(pacer === undefined ? {} : { [pacer]: beat % 23 === 0 ? tap : Input.neutral })
      }))))
      disconnect = yield* Deferred.make<void>()
      yield* Effect.forkScoped(Effect.andThen(Deferred.await(disconnect), theirs.close))
      display("race", "Racing a second client on a local server.")
      return { room, over }
    })

  const services = Layer.mergeAll(
    Layer.effect(Party, Effect.acquireRelease(
      Effect.sync(() => {
        panel.send(Message.Party({ id: "mint" }))
        return { id: "mint" }
      }),
      () => Effect.sync(() => panel.send(Message.Party({ id: null })))
    )),
    Layer.succeed(Matchmaking, {
      // The search owns its reservation, so canceling it closes this scope and the room with it.
      find: () =>
        Stream.unwrap(Effect.gen(function*() {
          const simulation = panel.model()?.scenario
          let reached = false
          display("search", "Searching. Keep boosting while you wait.")
          yield* Effect.addFinalizer(() => Effect.sync(() => {
            disconnect = undefined
            if (!reached) display("practice", "Search canceled. Practice continues.")
          }))
          yield* Effect.sleep(1400)
          if (simulation === "queue-error") {
            reached = true
            display("practice", "Queue unavailable. Practice continues.")
            return Stream.make<News[]>({ _tag: "Parted", played: false })
          }
          const { room, over } = yield* Effect.orDie(reserve(simulation === "bad-snapshot"))
          const ended = Effect.gen(function*(): Generator<Effect.Effect<void>, News> {
            yield* Deferred.await(over)
            reached = true
            disconnect = undefined
            display("practice", simulation === "bad-snapshot" ? "Snapshot rejected. Practice continues."
              : dropped ? "Connection lost. Back in practice."
              : "Back in practice. Your party is still here.")
            dropped = false
            // A room this page never reached was no match, so the practice it was in carries on.
            return { _tag: "Parted", played: simulation !== "bad-snapshot" }
          })
          return Stream.make<News[]>({ _tag: "Found", room }).pipe(Stream.concat(Stream.fromEffect(ended)))
        }))
    }),
    // The room this page already reached. Letting go of the link is what ends the match.
    Layer.succeed(Session.Transport)(Session.Transport.of({
      join: room =>
        Effect.gen(function*() {
          const held = rooms.get(room)
          if (held === undefined) return yield* Effect.fail(new Transport.Failure({ reason: "closed" }))
          yield* Effect.addFinalizer(() => Effect.asVoid(Deferred.succeed(held.over, undefined)))
          return { connection: held.connection, member: held.member, signature, maxPlayers: 2 }
        })
    }))
  )

  const bindings = Layer.provide(Input.layerBindings({ key: "slipstream" }), KeyValueStore.layerMemory)
  const game = Effect.scoped(
    Browser.run(WebRally, document.getElementById("game")!, { actions: [Pad], clock: Tick.fixed(30) }).pipe(
      Effect.provide([services, bindings, Canvas.layer])
    )
  )
  const result = yield* Effect.result(Effect.raceFirst(game, Deferred.await(end)))
  display("ended", result._tag === "Success" ? "Run ended. Reload to play again." : "Connection failed. Reload to try again.")
  // The panel outlives this run and still displays its final status.
  yield* Effect.never
}))

const run = Effect.runFork(demo)
window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })
