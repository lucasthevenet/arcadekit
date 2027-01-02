/**
 * All that a page needs of High Card: what it is shown, and the one thing that a player may say. It imports none of the
 * rules, so a page that holds only this cannot know them.
 */
import { Schema } from "effect"
import { Message } from "arcadekit"
import { Replica } from "arcadekit/replication"

/** The room that the server opens and the page asks for. */
export const room = "table", hz = 30

/** Lay a card of the own hand face down. */
export class Lay extends Message.player("Cards.Lay", { card: Schema.Int }) {}

const mine = Schema.Struct({ cards: Schema.Array(Schema.Int), down: Schema.NullOr(Schema.Int) })
const seat = Schema.Struct({ id: Schema.String, slot: Schema.Int, cards: Schema.Int, laid: Schema.Boolean, won: Schema.Int })

/** What a page is sent: what lies on the table for everybody, and a hand for the one who holds it. */
export class TableView extends Replica.Contract("Table", {
  version: 1, accepts: [Lay],
  shared: Schema.Struct({ left: Schema.Int, trick: Schema.Array(Schema.Int), seats: Schema.Array(seat) }),
  owner: mine
}) {}
