/** PROTOTYPE: what the types let a game and a page say of nodes that both make in their own way. */
import { Effect, Schema } from "effect"
import { Input, Node, Node2D, Session } from "arcadekit"
import { Replica } from "arcadekit/replication"
import { Battlefield, Deck, Hand, Score, Soldier, Walk } from "./fixtures/battle/battle.ts"
import { battle, BattleGame, SoldierRules } from "./fixtures/battle/battle-rules.ts"

// ---- What there is, and who sees it
const all = (): Replica.See<unknown> => () => () => true
void Replica.visible(Soldier, { when: all, only: { cooldown: all } })
// @ts-expect-error the contract says that health is always there
void Replica.visible(Soldier, { when: all, only: { health: all } })
// @ts-expect-error `when` is not optional, so nothing is shown by mistake
void Replica.visible(Soldier, {})
// @ts-expect-error the contract of a deck does not say what a page could be told of it
void Replica.shared(Deck)
// @ts-expect-error what a page draws by knows no more of a soldier than the contract
void Replica.visible(Soldier, { when: () => () => soldier => soldier.target })

// ---- The rules
// @ts-expect-error a node without a field that the contract promises
void Node.simulation(Battlefield, { nodes: [Node.implement(Score, { make: Effect.succeed({}) })] })
// @ts-expect-error and with one of another type
void Node.implement(Score, { make: Effect.succeed({ round: Effect.succeed("one") }) })
const ScoreRules = Node.implement(Score, { make: Effect.succeed({ round: Effect.succeed(1) }) })
class Small extends Node.Service<Small>()("Small", { make: Effect.gen(function*() { return { score: yield* Replica.shared(Score) } }) }) {}
void Session.run(Node.simulation(Small, { nodes: [ScoreRules] }))
// @ts-expect-error nobody says how a score is made
void Session.run(Node.simulation(Small))

// ---- The page
const SoldierView = Node.implement(Soldier, {
  make: Effect.fnUntraced(function*(soldier: Node.Observed<typeof Soldier>) {
    const health: Effect.Effect<number> = soldier.health, cooldown: Effect.Effect<number | undefined> = soldier.cooldown
    // @ts-expect-error it may be missing
    const sure: Effect.Effect<number> = soldier.cooldown
    // @ts-expect-error the page does not know what only the rules have
    void soldier.target
    yield* Node2D.place({ x: 0, y: 0 })
    return { health, cooldown, sure }
  })
})
// @ts-expect-error what a page draws of a soldier are no rules for one
void Node.simulation(Battlefield, { nodes: [SoldierView] })
const at = Session.room("field")
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const { root } = yield* Replica.add("Match", Battlefield, { at, nodes: [SoldierView, Score] })
    const round: Effect.Effect<number> = root.score.round
    yield* Replica.add("Practice", Battlefield, { game: battle, nodes: [SoldierView, Hand] })
    // @ts-expect-error without the game it has to be in a room
    yield* Replica.add("Nowhere", Battlefield, { nodes: [SoldierView] })
    return { round }
  })
}) {}
void Input.bind(Walk, { X: [] })
export const used = [Page, Schema, BattleGame, SoldierRules]
