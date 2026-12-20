import { Schema } from "effect"
import { Message, Event } from "arcadekit"
import { Turns } from "arcadekit/turns"

const Vote = Turns.define({
  name: "Vote", players: ["Ada", "Bea"], phases: [{ id: "Bid", mode: "simultaneous" }, { id: "Buy" }],
  decision: Schema.NumberFromString
})
class Closed extends Event.make("Closed", { from: Vote.phase, next: Vote.schema }) {}
class Blocked extends Event.make("Blocked", { reason: Vote.failure }) {}
class Offer extends Message.make("Offer", { input: { bid: Vote.submission } }) {}
new Offer({ bid: { turn: 1, player: "Ada", decision: 42 } })
const value = Vote.initial({ Bea: 5 })
const phases: "Bid" | "Buy" = Vote.view(value).phase
const amount: string | undefined = Schema.encodeSync(Vote.schema)(value).answers[0]?.decision
void [amount, phases]
// @ts-expect-error undeclared participant
Vote.initial({ Unknown: 3 })
// @ts-expect-error the decision expects the decoded value
new Offer({ bid: { turn: 1, player: "Ada", decision: "42" } })
// @ts-expect-error a stale window must be detectable
Vote.submit(value, { player: "Bea", decision: 2 })
// @ts-expect-error only declared phases are valid
new Closed({ from: "Sell", next: value })
// @ts-expect-error turn state is immutable
value.order.reverse()

export const outcomes = [Closed, Blocked] as const
