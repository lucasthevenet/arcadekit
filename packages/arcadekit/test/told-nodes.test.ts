/** PROTOTYPE: nodes in nodes, which the rules and the drawing of the outer one name alike. */
import { Effect, Layer, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { Story } from "arcadekit/testing"

class Flag extends Node.Contract<Flag>()("Flag", { color: Schema.String }) {}
class Scout extends Node.Contract<Scout>()("Scout", { slot: Schema.Int, flag: Flag }) {}
class Open extends Node.Service<Open>()("Open", {
  make: Effect.gen(function*() { return { scouts: yield* Replica.visible(Scout, { when: Replica.everybody }) } })
}) {}
class Secret extends Node.Service<Secret>()("Secret", {
  make: Effect.gen(function*() { return { scouts: yield* Replica.owned(Scout) } })
}) {}

const FlagRules = Node.implement(Flag, { make: Effect.map(Player.Me, ({ slot }) => ({ color: Effect.succeed(["red", "blue"][slot]!) })) })
const ScoutRules = Node.implement(Scout, {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me
    return { slot: Effect.succeed(slot), flag: yield* Replica.shared(Flag) }
  })
})
/** It adds its flag as any other node, and says nothing of who sees it. */
const QuietRules = Node.implement(Scout, {
  make: Effect.gen(function*() { return { slot: Effect.succeed(0), flag: yield* FlagRules.add("Flag") } })
})
const open = Replica.reveal(Node.simulation(Open, { players: 2, nodes: [ScoutRules, FlagRules] }))

const told = (view: typeof open) => Effect.gen(function*() {
  const session = yield* Session.run(view.game, { people: 2, seed: 1 })
  yield* session.tick()
  return [session.confirmed.players[0]!.id, null].map(player => {
    const decoder = Replica.receiver(view.view, { player, match: "m" })
    decoder.receive(view.open("m", player).snapshot(session.confirmed)!)
    return decoder.latest!.entities.map(({ id, value: { node, mine, fields, in: within } }) => [id, node, mine ?? false, fields, within])
  })
}).pipe(Effect.scoped)

const ScoutView = Node.implement(Scout, {
  make: Effect.fnUntraced(function*(scout: Node.Observed<typeof Scout>) {
    const flag = yield* Replica.shared(Flag)
    return { slot: scout.slot, flag }
  })
})
class Screen extends Node.Service<Screen>()("Screen", {
  make: Effect.gen(function*() {
    const { root } = yield* Replica.add("Match", Open, { game: open, nodes: [ScoutView, Flag] })
    return { scouts: Effect.flatMap(root.scouts.all, Effect.forEach(({ slot, flag }) => Effect.all([slot, flag.color]))) }
  })
}) {}

describe("a node in a node", () => {
  it.effect("is told with the one that it is in", () => Effect.gen(function*() {
    const everything = [
      ["1", "Scout", true, { slot: 0 }, undefined], ["2", "Scout", false, { slot: 1 }, undefined],
      ["3", "Flag", true, { color: "red" }, "1"], ["4", "Flag", false, { color: "blue" }, "2"]
    ]
    const [player, watching] = yield* told(open)
    expect(player).toEqual(everything)
    expect(watching).toEqual(everything.map(([id, node, , ...rest]) => [id, node, false, ...rest]))
  }))
  it.effect("is hidden with the one that it is in", () => Effect.gen(function*() {
    // The flag is for everybody, but that of the other scout would say that there is another scout.
    const view = Replica.reveal(Node.simulation(Secret, { players: 2, nodes: [ScoutRules, FlagRules] }))
    expect(yield* told(view)).toEqual([[["1", "Scout", true, { slot: 0 }, undefined], ["2", "Flag", true, { color: "red" }, "1"]], []])
  }))
  it.effect("is a secret until somebody says who sees it", () => Effect.gen(function*() {
    const view = Replica.reveal(Node.simulation(Secret, { players: 2, nodes: [QuietRules, FlagRules] }))
    expect(yield* told(view)).toEqual([[["1", "Scout", true, { slot: 0 }, undefined]], []])
  }))
  it.effect("is found on a page by what draws the one that it is in", () => Effect.gen(function*() {
    const alone = Layer.succeed(Session.Transport)(Session.Transport.of({ connect: () => Effect.die("no room") }))
    const page = yield* Story.run(Browser.node(Screen, h => h.main())).pipe(
      Effect.provide([Input.layerSeats([{ controls: [], pad: 0 }, { controls: [], pad: 1 }]), alone]))
    for (let i = 0; i < 5; i++) yield* Effect.orDie(page.tick())
    expect(yield* page.read(screen => screen.scouts)).toEqual([[0, "red"], [1, "blue"]])
  }).pipe(Effect.scoped))
})
