import { Effect } from "effect"
import { Mode, Node } from "arcadekit"
import { Bee, home } from "../test/fixtures/ai/ai.ts"
import { measure } from "./measure.ts"

const agents = 1000
// Every bee keeps shifts of its own and thinks with the one tree they share.
class Agent extends Node.Service<Agent>()("Agent", {
  make: Effect.fnUntraced(function*({ index }: { readonly index: number }) {
    const mind = yield* Node.state(Bee.initial({ position: home, nectar: null, left: false, honey: 0 }))
    const think = (wet: boolean) => Node.process(mind.update(bee =>
      Bee.step(bee, { wet, flower: ([0, 1, 2] as const)[(index + bee.board.honey) % 3]! }).state))
    yield* Mode.make<{ Late: void; Foraging: void; Rest: void }>()("Shift", "Late", shift => ({
      Late: Effect.andThen(think(false), Node.after(`${(1 + index % 260) * 50 / 3} millis`, shift.go("Rest"))),
      Foraging: Effect.andThen(think(false), Node.after("4333 millis", shift.go("Rest"))),
      Rest: Effect.andThen(think(true), Node.after("667 millis", shift.go("Foraging")))
    }))
  })
}) {}
class Colony extends Node.Service<Colony>()("Colony", {
  make: Effect.gen(function*() {
    const bees = yield* Node.group("Bees", Agent)
    for (let index = 0; index < agents; index++) yield* bees.spawn({ index })
  })
}) {}

await measure(Node.simulation(Colony), { warm: 40, ticks: 300 }, { agents })
