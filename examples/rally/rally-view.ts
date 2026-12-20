import { Deferred, Effect, Layer, Schema } from "effect"
import { UiSchema } from "effect/ui"
import { BrowserHost as HtmlHost, Html, HtmlHead } from "effect/ui/html"
import { ClientHost } from "arcadekit/client"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { BrowserHost } from "arcadekit/browser"
import { Boost, Lobby, Matchmaking, OnlineArena, Party } from "./rally.ts"
import { WebRally } from "./rally-track.ts"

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

const demo = Effect.scoped(Effect.gen(function*() {
  const end = yield* Deferred.make<void>()
  let disconnect: Deferred.Deferred<void> | undefined
  const panel = yield* HtmlHost.mountEffect(ServerPanel, {}, document.getElementById("server")!, {
    onEmit: event => {
      const signal = event === "end" ? end : disconnect
      if (signal) Deferred.doneUnsafe(signal, Effect.void)
    }
  })
  const display = (stage: typeof Stage.Type, text: string) => panel.send(Message.Status({ stage, text }))

  // Search owns only its reservation. Each join gets a fresh authority and two clients.
  let sequence = 0
  function reservation(party: string, badSnapshot: boolean) {
    const assignment = { match: "race-" + ++sequence, players: [party, "pacer"], player: party }
    const connect = Effect.gen(function*() {
      display("join", "Connecting to the circuit…")
      yield* Effect.addFinalizer(() => Effect.sync(() => {
        disconnect = undefined
        display("practice", "Back in practice. Your party is still here.")
      }))
      yield* Effect.sleep(650)
      const [client, remote] = yield* Transport.pair()
      if (badSnapshot) {
        yield* remote.send("bad snapshot")
        return client
      }

      const server = yield* ServerHost.start(OnlineArena, { map: "circuit" }, assignment)
      const [bot, other] = yield* Transport.pair()
      yield* Effect.forkScoped((yield* server.claim({ player: "pacer" }).pipe(Effect.orDie)).serve(other))
      const rival = yield* ClientHost.join(OnlineArena, {
        ...assignment, player: "pacer", connect: Effect.succeed(bot)
      })
      yield* Effect.forkScoped(Effect.forever(Effect.gen(function*() {
        yield* Effect.sleep(750)
        const ticket = yield* rival.player.send(new Boost())
        yield* ticket.awaitConfirmed
      })))
      yield* Effect.forkScoped((yield* server.claim({ player: party }).pipe(Effect.orDie)).serve(remote))
      disconnect = yield* Deferred.make<void>()
      yield* Effect.forkScoped(Effect.andThen(Deferred.await(disconnect), remote.close))
      display("race", "Racing a second client on a local server.")
      return client
    })
    return { ...assignment, connect }
  }

  const services = Layer.mergeAll(
    Layer.effect(Party, Effect.acquireRelease(
      Effect.sync(() => {
        panel.send(Message.Party({ id: "mint" }))
        return { id: "mint" }
      }),
      () => Effect.sync(() => panel.send(Message.Party({ id: null })))
    )),
    Layer.succeed(Matchmaking, {
      find: party => Effect.gen(function*() {
        const simulation = panel.model()?.scenario
        display("search", "Searching. Keep boosting while you wait.")
        yield* Effect.addFinalizer(() => Effect.sync(() => display("practice", "Search canceled. Practice continues.")))
        yield* Effect.sleep(1400)
        if (simulation === "queue-error") return yield* Effect.fail("QueueFailed" as const)
        return reservation(party.id, simulation === "bad-snapshot")
      })
    }),
    Layer.succeed(Lobby, {
      notify: problem => Effect.sync(() => display("practice",
        problem === "QueueFailed" ? "Queue unavailable. Practice continues."
          : problem._tag === "InvalidPacket" ? "Snapshot rejected. Practice continues."
          : "Connection lost. Back in practice."
      ))
    })
  )

  const game = BrowserHost.run(WebRally, {}, document.getElementById("game")!).pipe(Effect.provide(services))
  const result = yield* Effect.result(Effect.raceFirst(game, Deferred.await(end)))
  display("ended", result._tag === "Success" ? "Run ended. Reload to play again." : "Connection failed. Reload to try again.")
  // The panel outlives this run and still displays its final status.
  yield* Effect.never
}))

const run = Effect.runFork(demo)
window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })
