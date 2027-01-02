/** PROTOTYPE: what the types let a game and a page say about nodes that are shown to some. */
import { Effect, Schema } from "effect"
import { Node, Player, Session } from "arcadekit"
import { Replica } from "arcadekit/replication"
import { Battlefield, Hand, Score, Soldier } from "./fixtures/battle/battle-nodes.ts"
import { BattleGame, SoldierRules } from "./fixtures/battle/battle-rules.ts"
import { MoorView } from "./fixtures/fog-contract.ts"

const all = (): Replica.See<unknown> => () => () => true
const props = { props: () => ({ xs: [], steps: [], cooldowns: [], mines: 0 }) }
const soldiers = Player.each("Soldiers", SoldierRules, props), team = (slot: number): Replica.See<{ readonly team: number }> => () => it => it.team === slot
void Replica.visible(soldiers, { when: all, only: { cooldown: all } })
// The rules of the soldiers say more of them than their contract, and a rule for who sees them may use that.
void Replica.visible(soldiers, { when: () => team(0), only: { cooldown: () => team(1) } })
// @ts-expect-error the contract says that health is always there
void Replica.visible(soldiers, { when: all, only: { health: all } })
// @ts-expect-error `when` is not optional, so nothing is shown by mistake
void Replica.visible(soldiers, {})
class Deck extends Node.Service<Deck>()("Deck", { make: Effect.succeed({ top: Effect.succeed(1) }) }) {}
// @ts-expect-error no contract says what a page could be told of a deck
void Replica.shared(Deck.add("Deck"))

const ScoreRules = Node.implement(Score, { make: Effect.succeed({ round: Effect.succeed(1) }) })
// @ts-expect-error a node without a field that the contract promises
void Node.implement(Score, { make: Effect.succeed({}) })
// @ts-expect-error and with one of another type
void Node.implement(Score, { make: Effect.succeed({ round: Effect.succeed("one") }) })
class Board extends Node.Contract<Board>()("Board", { score: Score, hands: Node.many(Hand) }) {}
// @ts-expect-error a node without the nodes that the contract promises
void Node.implement(Board, { make: Effect.gen(function*() { return { score: yield* Replica.shared(ScoreRules.add("Score")) } }) })
// @ts-expect-error and with others
void Node.implement(Board, { make: Effect.gen(function*() { return { score: yield* ScoreRules.add("Score"), hands: yield* soldiers } }) })

void Replica.reveal(BattleGame)
// @ts-expect-error a game whose first node has no contract has nothing to reveal
void Replica.reveal(Node.simulation(Deck))

class Follower extends Node.Service<Follower>()("Follower", {
  make: Effect.fnUntraced(function*(soldier: Node.Observed<typeof Soldier>) {
    const health: Effect.Effect<number> = soldier.health, cooldown: Effect.Effect<number | undefined> = soldier.cooldown
    // @ts-expect-error it may be missing
    const sure: Effect.Effect<number> = soldier.cooldown
    // @ts-expect-error the page does not know what only the rules have
    void soldier.target
    return { health, cooldown, sure, at: soldier.at }
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const match = yield* Replica.add("Match", Battlefield, { at: Session.room("field") })
    yield* Node.follow(Soldier, Follower, { in: match })
    // @ts-expect-error a hand is no soldier
    yield* Node.follow(Hand, Follower, { in: match })
    const old = yield* Replica.add("Old", MoorView, { at: Session.room("moor") })
    // @ts-expect-error a view has no nodes
    yield* Node.follow(Soldier, Follower, { in: old })
  })
}) {}
export const used = [Page, Schema]
