/** PROTOTYPE: what a contract has, and what a game says of it. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Node, Player, Session } from "arcadekit"
import { Replica } from "arcadekit/replication"

class Flag extends Node.Contract<Flag>()("Flag", { color: Schema.String }) {}
class Scout extends Node.Contract<Scout>()("Scout", { slot: Schema.Int, flag: Flag }) {}
class Hill extends Node.Contract<Hill>()("Hill", { round: Schema.Int, scouts: Node.many(Scout) }) {}

const FlagRules = Node.implement(Flag, { make: Effect.succeed({ color: Effect.succeed("red") }) })
const ScoutRules = Node.implement(Scout, {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me
    return { slot: Effect.succeed(slot), flag: yield* Replica.shared(FlagRules.add("Flag")) }
  })
})
const ForgetfulRules = Node.implement(Scout, {
  make: Effect.gen(function*() { return { slot: Effect.succeed(0), flag: yield* FlagRules.add("Flag") } })
})
class Stray extends Node.Contract<Stray>()("Stray", { at: Schema.Int }) {}
const StrayRules = Node.implement(Stray, { make: Effect.succeed({ at: Effect.succeed(1) }) })

const hill = (scouts: typeof ScoutRules, stray = false) => Replica.reveal(Node.simulation(Node.implement(Hill, {
  make: Effect.gen(function*() {
    if (stray) yield* Replica.shared(StrayRules.add("Stray"))
    return { round: Effect.succeed(3), scouts: yield* Replica.owned(Player.each("Scouts", scouts)) }
  })
}), { players: 2 }))
const told = (view: ReturnType<typeof hill>) => Effect.gen(function*() {
  const session = yield* Session.run(view.game, { people: 2, seed: 1 })
  yield* session.tick()
  return [session.confirmed.players[0]!.id, null].map(player => {
    const decoder = Replica.receiver(view.view, { player, match: "m" })
    decoder.receive(view.open("m", player).snapshot(session.confirmed)!)
    return decoder.latest!.entities.map(({ value: { node, mine, fields } }) => [node, mine ?? false, fields])
  })
}).pipe(Effect.scoped)

describe("what a contract has", () => {
  it.effect("is told as far as the game says, and never below a node that is hidden", () => Effect.gen(function*() {
    const root = ["Hill", false, { round: 3 }]
    // The flag is for everybody, but that of the other scout would say that there is another scout.
    expect(yield* told(hill(ScoutRules))).toEqual([[root, ["Scout", true, { slot: 0 }], ["Flag", true, { color: "red" }]], [root]])
  }))
  it.effect("is refused when the game does not say who sees it", () => Effect.gen(function*() {
    const died = yield* Effect.exit(told(hill(ForgetfulRules)))
    expect(String(died)).toContain("The contract of Hill has Flag, and nothing says who sees Hill/Scouts/")
  }))
  it.effect("is all that a game can show", () => Effect.gen(function*() {
    const died = yield* Effect.exit(told(hill(ScoutRules, true)))
    expect(String(died)).toContain("Hill/Stray says who sees Stray, which the contract of Hill does not have")
  }))
})
