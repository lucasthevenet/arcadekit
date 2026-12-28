/** A game that knows nothing of the development tools. `packages/devtools/test/agent.e2e.mjs` serves it with Vite. */
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"

const Pad = Input.actions("Lantern", { Break: Input.button(), Oil: Input.button() })
const PadKeys = Input.bind(Pad, { Break: [Input.key("KeyB")], Oil: [Input.key("KeyO")] })

class Flame extends Node.Service<Flame>()("Flame", {
  make: () => Effect.gen(function*() {
    const age = yield* Node.state(0), oil = yield* Node.state(0)
    yield* Effect.log("lit")
    yield* Node.connect(Input.pressed(Pad.Oil), () => oil.update(n => n + 1))
    yield* Node.process(age.update(n => n + 1))
    return { age: age.get, oil: oil.get }
  })
}) {}

class Lantern extends Node.Service<Lantern>()("Lantern", {
  make: Effect.fnUntraced(function*() {
    yield* Session.add("Night", Node.simulation(Flame, { input: [Pad], players: 1 }))
    yield* Node.connect(Seat.anyone.pressed(Pad.Break), () => Effect.die(new Error("dropped")))
    yield* Node.process(Effect.void)
  })
}) {}

const LanternView = Browser.node(Lantern, h => h.p("Lantern"))

Browser.run(LanternView, document.getElementById("game")!).pipe(
  Effect.provide([Layer.provide(Input.layerStore({ key: "lantern" }), KeyValueStore.layerMemory), Input.layer(PadKeys)]),
  Effect.scoped, Effect.runFork
)
