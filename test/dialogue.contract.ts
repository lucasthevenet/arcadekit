import { Schema } from "effect"
import { Action, Event, Rejection } from "arcadekit"
import { Dialogue } from "arcadekit/dialogue"
import { Quest } from "arcadekit/quests"

const Log = Quest.define({
  name: "Harbor", quests: {
    Light: { objectives: { fuel: 2, wick: 1 } },
    Sail: { requires: ["Light"], objectives: { flag: 1 } }
  }
})
const log = Log.initial()
const light = Log.view(log, "Light")
const key: "fuel" | "wick" = light.objectives[0]!.id
Log.advance(log, { quest: "Light", objective: key })
const Report = Action.make("Report", {
  input: { target: Log.objective }, events: [Event.make("Saved", { log: Log.schema })],
  rejects: [Rejection.make("Blocked", { reason: Log.failure })]
})
new Report({ target: { quest: "Sail", objective: "flag" } })
// @ts-expect-error only declared quests can be started
Log.accept(log, "Unknown")
// @ts-expect-error prerequisites refer to another quest in this definition
Quest.define({ name: "X", quests: { Light: { requires: ["Unknown"], objectives: { fuel: 1 } } } })
// @ts-expect-error objective IDs belong to a specific quest
Log.advance(log, { quest: "Light", objective: "flag" })
// @ts-expect-error objective and quest stay paired inside actions
new Report({ target: { quest: "Sail", objective: "fuel" } })
// @ts-expect-error quest entries are immutable
log.entries.Sail = "Completed"

const Pier = Dialogue.define({
  name: "Pier", initial: "hello",
  context: Schema.Struct({ lit: Schema.Boolean }),
  nodes: {
    hello: { text: "Where to?", choices: [
      { id: "ask", text: "Ask", to: "tip", once: true },
      { id: "go", text: "Leave", to: "bye", when: ctx => ctx.lit }
    ] },
    tip: { text: "Light the signal.", next: "hello" },
    bye: { text: "Goodbye!" }
  }
})
const state = Pier.initial()
const context = { lit: true }
const prompt = Pier.view(state, context)
const choice: "ask" | "go" = prompt.choices[0]!.reply.choice
const continuation: "tip" | undefined = prompt.next?.node
void [choice, continuation]
Pier.respond(state, { node: "hello", choice: "ask", turn: 0 }, context)
Pier.respond(state, { node: "tip", choice: null, turn: 1 }, context)
class Answer extends Action.make("Answer", { input: { reply: Pier.reply } }) {}
new Answer({ reply: { node: "hello", choice: "go", turn: 0 } })
// @ts-expect-error guard inputs must match the context schema
Pier.view(state, { lit: 1 })
// @ts-expect-error guard inputs are required even when following a linear line
Pier.respond(state, { node: "tip", choice: null, turn: 1 })
// @ts-expect-error only the first node supports this reply
new Answer({ reply: { node: "tip", choice: "go", turn: 1 } })
// @ts-expect-error no outgoing replies from a terminal node
Pier.respond(state, { node: "bye", choice: null, turn: 2 }, context)
// @ts-expect-error choice IDs are literal
Pier.respond(state, { node: "hello", choice: "other", turn: 0 }, context)
// @ts-expect-error references must name declared nodes
Dialogue.define({ name: "X", initial: "a", nodes: { a: { text: "Hi", next: "b" } } })
// @ts-expect-error choice destinations must name declared nodes
Dialogue.define({ name: "X", initial: "a", nodes: { a: { text: "Hi", choices: [{ id: "go", text: "Go", to: "b" }] } } })
const Solo = Dialogue.define({ name: "Solo", initial: "a", nodes: { a: { text: "Hi", next: "b" }, b: { text: "Bye" } } })
Solo.respond(Solo.initial(), { node: "a", choice: null, turn: 0 })
Solo.view(Solo.initial())
