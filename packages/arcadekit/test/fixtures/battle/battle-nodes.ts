/** All that a page needs of the battle. It imports none of the rules. */
import { Schema } from "effect"
import { Input, Node } from "arcadekit"
import { Replica } from "arcadekit/replication"

export const Walk = Input.actions("Walk", { X: Input.axis() })
export const WalkKeys = Input.bind(Walk, { X: [Input.keys("KeyA", "KeyD")] })

export class Score extends Node.Contract<Score>()("Score", { round: Schema.Int }) {}
export class Hand extends Node.Contract<Hand>()("Hand", { cards: Schema.Array(Schema.Int) }) {}
/** Whoever sees a soldier is told where it is. Its cooldown may be missing, because enemies are not told that. */
export class Soldier extends Node.Contract<Soldier>()("Soldier", {
  health: Schema.Int, cooldown: Schema.optionalKey(Schema.Int)
}, { place: Replica.Place2D }) {}
/** A trap. Those who laid it know of it. */
export class Mine extends Node.Contract<Mine>()("Mine", { armed: Schema.Boolean }) {}

export class Battle extends Replica.Scene("Battle", { version: 1, input: Walk, nodes: [Score, Hand, Mine, Soldier] }) {}
