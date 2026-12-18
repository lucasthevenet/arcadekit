import { Effect, Fiber, Layer } from "effect"
import { ClientHost } from "arcadekit/client"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { BrowserHost } from "arcadekit/browser"
import { Boost, Lobby, Matchmaking, OnlineArena, Party } from "./rally.ts"
import { WebRally } from "./rally-track.ts"

const target = document.getElementById("game")!
const status = document.querySelector<HTMLElement>("#status")!
const scenario = document.querySelector<HTMLSelectElement>("#scenario")!
const button = (name: string) => document.querySelector<HTMLButtonElement>("#" + name)!
const drop = button("drop")

// The test server controls are outside the game and never send gameplay actions.
function display(stage: "practice" | "search" | "join" | "race" | "ended") {
  document.body.dataset.stage = stage
  drop.hidden = stage !== "race"
  scenario.disabled = stage !== "practice"
}
display("practice")

const clicked = (el: HTMLButtonElement) => Effect.callback<void>(resume => {
  el.onclick = () => resume(Effect.void)
  return Effect.sync(() => { el.onclick = null })
})
// Search owns only its reservation. Each join starts a fresh in-memory authority and two clients.
let sequence = 0
function reservation(party: string, badSnapshot: boolean) {
  const assignment = { match: "race-" + ++sequence, players: [party, "pacer"], player: party }
  const connect = Effect.gen(function*() {
    display("join")
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      display("practice")
      status.textContent = "Back in practice. Your party is still here."
    }))
    status.textContent = "Connecting to the circuit…"
    yield* Effect.sleep(650)
    const [client, remote] = yield* Transport.pair()
    if (badSnapshot) {
      yield* remote.send("bad snapshot")
      return client
    }

    const server = yield* ServerHost.start(OnlineArena, { map: "circuit" }, assignment)
    const [bot, other] = yield* Transport.pair()
    yield* Effect.forkScoped(server.serve("pacer", other))
    const rival = yield* ClientHost.join(OnlineArena, {
      ...assignment, player: "pacer", connect: Effect.succeed(bot)
    })
    yield* Effect.forkScoped(Effect.forever(Effect.gen(function*() {
      yield* Effect.sleep(750)
      const ticket = yield* rival.player.send(new Boost())
      yield* ticket.awaitConfirmed
    })))
    yield* Effect.forkScoped(server.serve(party, remote))
    yield* Effect.forkScoped(Effect.andThen(clicked(drop), remote.close))
    display("race")
    status.textContent = "Racing a second client on a local server."
    return client
  })
  return { ...assignment, connect }
}

const services = Layer.mergeAll(
  Layer.effect(Party, Effect.acquireRelease(
    Effect.sync(() => {
      document.body.dataset.party = "mint"
      return { id: "mint" }
    }),
    () => Effect.sync(() => { delete document.body.dataset.party })
  )),
  Layer.succeed(Matchmaking, {
    find: party => Effect.gen(function*() {
      const simulation = scenario.value
      display("search")
      yield* Effect.addFinalizer(() => Effect.sync(() => {
        display("practice")
        status.textContent = "Search canceled. Practice continues."
      }))
      status.textContent = "Searching. Keep boosting while you wait."
      yield* Effect.sleep(1400)
      if (simulation === "queue-error") return yield* Effect.fail("QueueFailed" as const)
      return reservation(party.id, simulation === "bad-snapshot")
    })
  }),
  Layer.succeed(Lobby, {
    notify: problem => Effect.sync(() => {
      status.textContent = problem === "QueueFailed" ? "Queue unavailable. Practice continues."
        : problem._tag === "InvalidPacket" ? "Snapshot rejected. Practice continues."
        : "Connection lost. Back in practice."
    })
  })
)

const run = Effect.runFork(Effect.raceFirst(BrowserHost.run(WebRally, {}, target).pipe(Effect.provide(services)), clicked(button("end"))).pipe(
  Effect.ensuring(Effect.sync(() => {
    display("ended")
    button("end").disabled = true
    status.textContent = "Run ended. Reload to play again."
  }))
))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(run)), { once: true })
