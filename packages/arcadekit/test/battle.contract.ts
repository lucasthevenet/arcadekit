/** PROTOTYPE: what the types let a game and a page say about nodes that are shown to some. */
import { Effect, Option, Schema } from "effect"
import { Node, Session } from "arcadekit"
import { Replica } from "arcadekit/replication"
import { Battle, Hand, Score, Soldier } from "./fixtures/battle/battle-nodes.ts"
import { SoldierRules } from "./fixtures/battle/battle-rules.ts"
import { MoorView } from "./fixtures/fog-contract.ts"

const all = (): Replica.See<unknown> => () => () => true
void Replica.visible(SoldierRules, { when: all, only: { cooldown: all } })
// @ts-expect-error the contract says that health is always there
void Replica.visible(SoldierRules, { when: all, only: { health: all } })
// @ts-expect-error `when` is not optional, so nothing is shown by mistake
void Replica.visible(SoldierRules, {})
void Replica.visible(Soldier, { when: () => () => soldier => {
  // @ts-expect-error by its contract a rule knows no more of it than that
  void soldier.team
  return true
} })
void Replica.visible(SoldierRules, { when: () => () => ({ team }) => team === 0 })
// @ts-expect-error a node without a field that the contract promises
void Node.implement(Score, { make: Effect.succeed({}) })
// @ts-expect-error and with one of another type
void Node.implement(Score, { make: Effect.succeed({ round: Effect.succeed("one") }) })

class Follower extends Node.Service<Follower>()("Follower", {
  make: Effect.fnUntraced(function*(soldier: Node.Observed<typeof Soldier>) {
    const health: Effect.Effect<number> = soldier.health, cooldown: Effect.Effect<number | undefined> = soldier.cooldown
    // @ts-expect-error it may be missing
    const sure: Effect.Effect<number> = soldier.cooldown
    // @ts-expect-error the page does not know what only the rules have
    void soldier.target
    return { health, cooldown, sure }
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const match = yield* Replica.add("Match", Battle, { at: Session.room("field") })
    yield* Node.follow(Soldier, Follower, { in: match })
    // @ts-expect-error a hand is no soldier
    yield* Node.follow(Hand, Follower, { in: match })
    const old = yield* Replica.add("Old", MoorView, { at: Session.room("moor") })
    // @ts-expect-error a view has no nodes
    yield* Node.follow(Soldier, Follower, { in: old })
  })
}) {}
export const used = [Page, Option, Schema]
