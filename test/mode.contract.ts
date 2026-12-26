import { Effect } from "effect"
import { Mode, Node, Session } from "arcadekit"

class Referee extends Node.Service<Referee>()("Referee", { make: Effect.succeed({ score: Effect.void }) }) {}

export const declared = Effect.gen(function*() {
  // @ts-expect-error a node cannot start in a mode that needs data
  yield* Mode.make<{ On: { x: number } }>()("Mode", "On", () => ({ On: () => Effect.void }))
  const lamp = yield* Mode.make<{ Off: void; On: { x: number } }>()("Mode", "Off", mode => {
    // @ts-expect-error On needs its data
    void mode.go("On")
    // @ts-expect-error there is no such mode
    void mode.go("Dim")
    // @ts-expect-error Off takes no data
    void mode.go("Off", { x: 1 })
    return { Off: Effect.void, On: ({ x }) => Effect.sync(() => x.toFixed()) }
  })
  const now: "Off" | "On" = yield* lamp.now
  yield* Node.connect(lamp.changed, ({ to }) => {
    // @ts-expect-error there is no such mode
    return Effect.succeed(to === "Dim")
  })
  // @ts-expect-error a mode is missing
  yield* Mode.make<{ Off: void; On: void }>()("Mode", "Off", () => ({ Off: Effect.void }))
  return now
})

// What a mode or its handlers ask for is asked of the node that has it.
class Field extends Node.Service<Field>()("Field", {
  make: Effect.gen(function*() {
    yield* Mode.make<{ On: void }>()("Mode", "On", () => ({
      On: Node.after("1 second", Effect.flatMap(Referee, referee => referee.score))
    }))
  })
}) {}
// @ts-expect-error nothing above the field is a referee
Session.local(Node.simulation(Field))
