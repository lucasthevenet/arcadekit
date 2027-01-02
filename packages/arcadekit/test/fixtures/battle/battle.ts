/** The battle, written once. The server and every page run this, so it says what there is and who sees it, and no rule. */
import { Effect, Schema } from "effect"
import { Input, Node } from "arcadekit"
import { Replica } from "arcadekit/replication"

export const Walk = Input.actions("Walk", { X: Input.axis() })
export const WalkKeys = Input.bind(Walk, { X: [Input.keys("KeyA", "KeyD")] })

export class Deck extends Node.Contract<Deck, { readonly draw: Effect.Effect<number> }>()("Deck") {}
export class Engineer extends Node.Contract<Engineer>()("Engineer") {}
export class Score extends Node.Contract<Score>()("Score", { round: Schema.Int }) {}
export class Hand extends Node.Contract<Hand>()("Hand", { cards: Schema.Array(Schema.Int) }) {}
/** A trap. Those who laid it know of it. */
export class Mine extends Node.Contract<Mine>()("Mine", { armed: Schema.Boolean }) {}
/** Whoever sees a soldier is told where it is. Its cooldown may be missing, because enemies are not told that. */
export class Soldier extends Node.Contract<Soldier>()("Soldier", {
  at: Replica.Place2D, team: Schema.Int, health: Schema.Int, cooldown: Schema.optionalKey(Schema.Int)
}, { input: Walk }) {}
type Trooper = (typeof Soldier)["Service"]

export const sight = 50, looked = { times: 0 }
const TeamVision = Effect.fnUntraced(function*(soldiers: readonly Trooper[]) {
  looked.times++
  const spots = yield* Effect.forEach(soldiers, soldier => Effect.map(Effect.all([soldier.at, soldier.team]), ([{ x }, team]) => ({ soldier, x, team })))
  const seen = [0, 1].map(mine => new Set(spots
    .filter(({ x, team }) => team === mine || spots.some(eye => eye.team === mine && Math.abs(eye.x - x) < sight))
    .map(({ soldier }) => soldier)))
  const see: Replica.See<Trooper> = viewer => soldier => viewer !== null && seen[viewer.slot % 2]!.has(soldier)
  return see
})
const SameTeam = (): Replica.See<unknown> => viewer => (_, { owner }) => viewer !== null && owner?.slot! % 2 === viewer.slot % 2
const OddTeam = (): Replica.See<unknown> => viewer => () => viewer !== null && viewer.slot % 2 === 1

export class Battlefield extends Node.Service<Battlefield>()("Battlefield", {
  make: Effect.gen(function*() {
    const deck = yield* Replica.server(Deck)
    const score = yield* Replica.shared(Score)
    const mines = yield* Replica.visible(Node.many(Mine), { when: OddTeam })
    const hands = yield* Replica.owned(Hand)
    const soldiers = yield* Replica.visible(Soldier, { when: TeamVision, only: { cooldown: SameTeam } })
    yield* Replica.server(Engineer)
    return { deck, score, mines, hands, soldiers }
  })
}) {}
