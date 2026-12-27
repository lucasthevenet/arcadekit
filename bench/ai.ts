import { Effect } from "effect"
import { Mode, Node } from "arcadekit"
import { Honeybee, Meadow } from "../packages/arcadekit/test/fixtures/ai/ai.ts"
import { measure } from "./measure.ts"

const agents = 1000
// Every bee has a tree of its own, and flies over a patch with shifts of its own.
const Patch = Node.implement(Meadow, {
  make: Effect.fnUntraced(function*({ index }: { readonly index: number }) {
    const bee = yield* Honeybee.add("Bee"), flower = yield* Node.state(([0, 1, 2] as const)[index % 3]!)
    const shift = yield* Mode.make<{ Late: void; Foraging: void; Rest: void }>()("Shift", "Late", shift => ({
      Late: Node.after(`${(1 + index % 260) * 50 / 3} millis`, shift.go("Rest")),
      Foraging: Node.after("4333 millis", shift.go("Rest")),
      Rest: Node.after("667 millis", shift.go("Foraging"))
    }))
    yield* Node.connect(bee.delivered, at => flower.set(([1, 2, 0] as const)[at]))
    return { wet: Effect.map(shift.now, now => now === "Rest"), flower: flower.get, passing: Effect.succeed(true) }
  })
})
class Colony extends Node.Service<Colony>()("Colony", {
  make: Effect.gen(function*() {
    const patches = yield* Node.group("Patches", Patch)
    for (let index = 0; index < agents; index++) yield* patches.spawn({ index })
  })
}) {}

await measure(Node.simulation(Colony), { warm: 40, ticks: 300 }, { agents })
