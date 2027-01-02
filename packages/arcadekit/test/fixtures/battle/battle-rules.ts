/** The rules of the battle, for the server and for a page that plays at home. */
import { Effect, Random, Schema } from "effect"
import { Input, Node, Node2D, Player } from "arcadekit"
import { Replica } from "arcadekit/replication"
import { Battlefield, Hand, Mine, Score, Soldier, Walk } from "./battle-nodes.ts"

const ScoreRules = Node.implement(Score, { make: Effect.map(Node.state(1), round => ({ round: round.get })) })

class Deck extends Node.Service<Deck>()("Deck", {
  make: Effect.gen(function*() {
    const cards = yield* Node.state(yield* Random.shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]))
    return { draw: Effect.flatMap(cards.get, ([top = 0, ...rest]) => Effect.as(cards.set(rest), top)) }
  })
}) {}

const HandRules = Node.implement(Hand, {
  make: Effect.gen(function*() {
    const cards = yield* Node.state<readonly number[]>([])
    return { cards: cards.get, take: (card: number) => cards.update(all => [...all, card]) }
  })
})

const Props = Schema.Struct({
  xs: Schema.Array(Schema.Finite), steps: Schema.Array(Schema.Finite), cooldowns: Schema.Array(Schema.Int), mines: Schema.Int
})
export const SoldierRules = Node.implement(Soldier, {
  props: Props,
  make: Effect.fnUntraced(function*({ xs, steps, cooldowns }: typeof Props.Type) {
    const { slot } = yield* Player.Me
    const at = yield* Node2D.place({ x: xs[slot]!, y: 0 }), target = yield* Node.state("nobody")
    yield* Node.process(Effect.flatMap(Input.read(Walk), ({ X }) => at.update(at => ({ ...at, x: at.x + X * 5 + steps[slot]! }))))
    yield* Node.process(target.set(`secret-${xs[1]}`))
    return { team: slot % 2, health: Effect.succeed(100), cooldown: Effect.succeed(cooldowns[slot]!), at: at.get, target: target.get }
  })
})
type Trooper = Replica.Made<typeof SoldierRules>

export const sight = 50, looked = { times: 0 }
const TeamVision = Effect.fnUntraced(function*(soldiers: readonly Trooper[]) {
  looked.times++
  const spots = yield* Effect.forEach(soldiers, soldier => Effect.map(soldier.at, ({ x }) => ({ soldier, x })))
  const seen = [0, 1].map(team => new Set(spots
    .filter(({ soldier, x }) => soldier.team === team || spots.some(eye => eye.soldier.team === team && Math.abs(eye.x - x) < sight))
    .map(({ soldier }) => soldier)))
  const see: Replica.See<Trooper> = viewer => soldier => viewer !== null && seen[viewer.slot % 2]!.has(soldier)
  return see
})
const SameTeam = (): Replica.See<Trooper> => viewer => ({ team }) => viewer !== null && viewer.slot % 2 === team

/** The soldiers live in the barracks, of which no page knows. */
class Barracks extends Node.Service<Barracks>()("Barracks", {
  props: Props,
  make: (props: typeof Props.Type) => Replica.visible(Player.each("Soldiers", SoldierRules, { props: () => props }), {
    when: TeamVision,
    only: { cooldown: SameTeam }
  })
}) {}
const MineRules = Node.implement(Mine, { make: Effect.map(Node.state(true), armed => ({ armed: armed.get })) })
const OddTeam = (): Replica.See<unknown> => viewer => () => viewer !== null && viewer.slot % 2 === 1

const BattlefieldRules = Node.implement(Battlefield, {
  props: Props,
  make: Effect.fnUntraced(function*(props: typeof Props.Type) {
    const deck = yield* Deck.add("Deck")
    const score = yield* Replica.shared(ScoreRules.add("Score"))
    const mines = yield* Replica.visible(Node.group("Mines", MineRules), { when: OddTeam })
    const hands = yield* Replica.owned(Player.each("Hands", HandRules))
    const soldiers = yield* Barracks.add("Barracks", props)

    for (let i = 0; i < props.mines; i++) yield* mines.spawn()
    yield* Node.process(Effect.flatMap(hands.all, Effect.forEach(Effect.fnUntraced(function*(hand) {
      if ((yield* hand.cards).length === 0) yield* hand.take(yield* deck.draw)
    }))))
    return { score, mines, hands, soldiers }
  })
})
export const BattleGame = Node.simulation(BattlefieldRules, { input: [Walk], players: 4 })
export const battle = Replica.reveal(BattleGame)
