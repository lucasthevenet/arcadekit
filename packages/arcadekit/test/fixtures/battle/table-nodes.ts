/** High Card once more, as nodes that a page is told of. */
import { Schema } from "effect"
import { Message, Node } from "arcadekit"
import { Replica } from "arcadekit/replication"

export class Lay extends Message.player("Cards.Lay", { card: Schema.Int }) {}
export class Table extends Node.Contract<Table>()("Table", { left: Schema.Int, trick: Schema.Array(Schema.Int) }) {}
/** Everybody knows how many cards somebody holds, and only they know which. */
export class Hand extends Node.Contract<Hand>()("Hand", {
  slot: Schema.Int, count: Schema.Int, laid: Schema.Boolean, won: Schema.Int,
  cards: Schema.optionalKey(Schema.Array(Schema.Int)), down: Schema.optionalKey(Schema.NullOr(Schema.Int))
}) {}
export class Cards extends Replica.Scene("Cards", { version: 1, accepts: [Lay], nodes: [Table, Hand] }) {}
