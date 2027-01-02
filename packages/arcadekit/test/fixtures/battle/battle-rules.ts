/** How the server makes what is in the battle. */
import { Context, Effect, Random } from "effect"
import { Input, Node, Node2D, Player } from "arcadekit"
import { Replica } from "arcadekit/replication"
import { Battlefield, Deck, Engineer, Hand, Mine, Score, Soldier, Walk } from "./battle.ts"

export interface Setup { readonly xs: readonly number[]; readonly steps: readonly number[]; readonly cooldowns: readonly number[]; readonly mines: number }
/** What a test wants of this battle. */
export class Plan extends Context.Service<Plan, Setup>()("Plan") {}

const ScoreRules = Node.implement(Score, { make: Effect.map(Node.state(1), round => ({ round: round.get })) })
const MineRules = Node.implement(Mine, { make: Effect.map(Node.state(true), armed => ({ armed: armed.get })) })
const EngineerRules = Node.implement(Engineer, {
  make: Effect.gen(function*() {
    const { mines: count } = yield* Plan
    yield* Node.process(Effect.gen(function*() {
      const { mines } = yield* Battlefield
      if ((yield* mines.all).length < count) yield* mines.spawn()
    }))
    return {}
  })
})
const DeckRules = Node.implement(Deck, {
  make: Effect.gen(function*() {
    const cards = yield* Node.state(yield* Random.shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]))
    return { draw: Effect.flatMap(cards.get, ([top = 0, ...rest]) => Effect.as(cards.set(rest), top)) }
  })
})
const HandRules = Node.implement(Hand, {
  make: Effect.gen(function*() {
    const cards = yield* Node.state<readonly number[]>([])
    yield* Node.process(Effect.gen(function*() {
      const { deck } = yield* Battlefield
      if ((yield* cards.get).length === 0) yield* cards.set([yield* deck.draw])
    }))
    return { cards: cards.get }
  })
})
export const SoldierRules = Node.implement(Soldier, {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me, { xs, steps, cooldowns } = yield* Plan
    const at = yield* Node2D.place({ x: xs[slot]!, y: 0 }), target = yield* Node.state("nobody")
    yield* Node.process(Effect.flatMap(Input.read(Walk), ({ X }) => at.update(at => ({ ...at, x: at.x + X * 5 + steps[slot]! }))))
    yield* Node.process(target.set(`secret-${xs[1]}`))
    return {
      at: at.get, team: Effect.succeed(slot % 2), health: Effect.succeed(100), cooldown: Effect.succeed(cooldowns[slot]!), target: target.get
    }
  })
})

export const BattleGame = Node.simulation(Battlefield, {
  input: [Walk], players: 4, nodes: [DeckRules, EngineerRules, ScoreRules, HandRules, MineRules, SoldierRules]
})
export const battle = Replica.reveal(BattleGame)
