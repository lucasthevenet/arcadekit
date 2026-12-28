/** A game that knows nothing of the development tools. `packages/devtools/test/agent.e2e.mjs` serves it with Vite. */
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"

const Pad = Input.actions("Lantern", { Break: Input.button() })
const PadKeys = Input.bind(Pad, { Break: [Input.key("KeyB")] })

class Flame extends Node.Service<Flame>()("Flame", {
  make: () => Effect.gen(function*() {
    const age = yield* Node.state(0)
    yield* Effect.log("lit")
    yield* Node.process(age.update(n => n + 1))
  })
}) {}

class Lantern extends Node.Service<Lantern>()("Lantern", {
  make: Effect.fnUntraced(function*() {
    yield* Session.add("Night", Node.simulation(Flame))
    yield* Node.connect(Seat.anyone.pressed(Pad.Break), () => Effect.die(new Error("dropped")))
    yield* Node.process(Effect.void)
  })
}) {}

const LanternView = Browser.node(Lantern, h => h.p("Lantern"))

Browser.run(LanternView, document.getElementById("game")!).pipe(
  Effect.provide([Layer.provide(Input.layerStore({ key: "lantern" }), KeyValueStore.layerMemory), Input.layer(PadKeys)]),
  Effect.scoped, Effect.runFork
)
