import { Effect, Fiber, Layer } from "effect"
import { ClientHost } from "arcadekit/client"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Boost, Lobby, Matchmaking, OnlineArena, Party, Rally } from "./rally.ts"
import { track } from "./rally-track.ts"

const canvas = document.querySelector("canvas")!
const status = document.querySelector<HTMLElement>("#status")!
const scenario = document.querySelector<HTMLSelectElement>("#scenario")!
const button = (name: string) => document.querySelector<HTMLButtonElement>("#" + name)!
const play = button("play"), cancel = button("cancel"), leave = button("leave"), drop = button("drop")

const clicked = (el: HTMLButtonElement) => Effect.callback<void>(resume => {
  el.onclick = () => resume(Effect.void)
  return Effect.sync(() => { el.onclick = null })
})
function display(stage: "practice" | "search" | "join" | "race" | "ended") {
  play.hidden = stage !== "practice"
  cancel.hidden = stage !== "search"
  leave.hidden = drop.hidden = stage !== "race"
  scenario.disabled = stage !== "practice"
  document.body.dataset.stage = stage
}

// Search owns only its reservation. Each join starts a fresh in-memory authority and two clients.
let sequence = 0
function reservation(party: string, badSnapshot: boolean) {
  const assignment = { match: "race-" + ++sequence, players: [party, "pacer"], player: party }
  const connect = Effect.gen(function*() {
    display("join")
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
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      status.textContent = "Back in practice. Your party is still here."
    }))
    return client
  })
  return { ...assignment, connect }
}

const services = Layer.mergeAll(
  Layer.succeed(Party, {
    open: Effect.acquireRelease(
      Effect.sync(() => {
        document.body.dataset.party = "mint"
        return { id: "mint" }
      }),
      () => Effect.sync(() => { delete document.body.dataset.party })
    )
  }),
  Layer.succeed(Matchmaking, {
    find: party => Effect.gen(function*() {
      const simulation = scenario.value
      display("search")
      status.textContent = "Searching. Keep boosting while you wait."
      const found = yield* Effect.raceFirst(Effect.as(Effect.sleep(1400), true), Effect.as(clicked(cancel), false))
      if (!found) {
        status.textContent = "Search canceled. Practice continues."
        return undefined
      }
      if (simulation === "queue-error") return yield* Effect.fail("QueueFailed" as const)
      return reservation(party.id, simulation === "bad-snapshot")
    })
  }),
  Layer.succeed(Lobby, {
    view: track(canvas, leave),
    awaitPlay: Effect.gen(function*() {
      display("practice")
      yield* clicked(play)
      canvas.focus()
      return "race" as const
    }),
    notify: problem => Effect.sync(() => {
      status.textContent = problem === "QueueFailed" ? "Queue unavailable. Practice continues."
        : problem._tag === "InvalidPacket" ? "Snapshot rejected. Practice continues."
        : "Connection lost. Back in practice."
    })
  })
)

const run = Effect.runFork(Effect.raceFirst(Rally.pipe(Effect.provide(services)), clicked(button("end"))).pipe(
  Effect.ensuring(Effect.sync(() => {
    display("ended")
    button("end").disabled = true
    status.textContent = "Run ended. Reload to play again."
  }))
))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(run)), { once: true })
