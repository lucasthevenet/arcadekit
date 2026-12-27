---
title: "Dialogue and quests"
topics: [dialogue, quests]
---

Use either module independently. A quest giver is a node that keeps the conversation and the journal. Pass the current quest status to the conversation each time you display or answer a line.

```ts
import { Result, Schema } from "effect"
import { Dialogue } from "arcadekit/dialogue"
import { Quest } from "arcadekit/quests"

const Watch = Quest.define({
  name: "Watch",
  quests: {
    Lights: { objectives: { lanterns: 3 } },
    Crossing: { requires: ["Lights"], objectives: { dock: 1 } }
  }
})
const Captain = Dialogue.define({
  name: "Captain", initial: "pier",
  context: Schema.Struct({ ready: Schema.Boolean }),
  nodes: {
    pier: {
      speaker: "Moss", text: "Is the channel clear?",
      choices: [
        { id: "help", text: "What do I do?", to: "hint", once: true },
        { id: "ring", text: "Ring the bell", to: "sail", when: ({ ready }) => ready }
      ]
    },
    hint: { text: "Light all three lanterns.", next: "pier" },
    sail: { text: "All aboard!" }
  }
})

const started = Result.getOrThrow(Watch.accept(Watch.initial(), "Lights"))
const lit = Result.getOrThrow(Watch.advance(started, { quest: "Lights", objective: "lanterns" }, 3))
const context = { ready: Watch.status(lit, "Lights") === "Ready" }
const cursor = Captain.initial()
const line = Captain.view(cursor, context)
const ring = line.choices.find(c => c.reply.choice === "ring")!
const sailed = Result.getOrThrow(Captain.respond(cursor, ring.reply, context))
const log = Result.getOrThrow(Watch.claim(lit, "Lights"))
console.log(sailed.node, Watch.status(log, "Crossing")) // sail Available
```

## Present a line and answer it

`view` returns the speaker, text and choices in authored order. A line can have choices, a linear `next` or no outgoing link. Use `line.next` as the reply for a Continue button. A terminal line has `ended` set to true. Loops are allowed. Duplicate choice IDs within one line, missing destinations and unreachable nodes fail at definition time.

Use `Captain.reply` as a field of an [`Input.choice`](/guides/input/#put-a-button-on-the-page) and make that choice with the reply the view returned. It carries the node, turn and choice ID. A delayed reply returns `Stale` even after looping back to the same line. A choice with `once: true` disappears after use. A guarded choice stays visible with `enabled: false` until its condition passes. `respond` checks again using the current context. Keep guards pure and synchronous. Omit `context` and the last argument to `view` and `respond` for a self-contained conversation.

## Track progress and award rewards

| Operation | Result |
| --- | --- |
| `Watch.view(log, "Lights")` | Read the status, missing prerequisites and each objective’s current and target counts. |
| `Watch.accept(log, "Lights")` | Start an available quest with zero progress. All prerequisites must have been claimed. |
| `Watch.advance(log, target, amount)` | Add a positive integer to one objective, capped at the goal. The amount defaults to one. |
| `Watch.abandon(log, "Lights")` | Clear an active or ready quest and its progress. It can be accepted again. |
| `Watch.claim(log, "Lights")` | Mark a ready quest completed and unlock dependents. A second claim returns `AlreadyCompleted`. |

Each change returns an Effect `Result`. Use `Watch.objective` for a typed quest and objective pair, and `Watch.failure` or `Captain.failure` for blocked attempts. ## Keep both in a node

```ts
import { Effect } from "effect"
import { Input, Message, Node, Player } from "arcadekit"

const Talk = Input.actions("Talk", { Reply: Input.choice({ reply: Captain.reply }) })
class Rewarded extends Message.make("Rewarded", { quest: Watch.id }) {}

class Moss extends Node.Service<Moss>()("Moss", {
  make: Effect.gen(function*() {
    const talk = yield* Node.state(Captain.initial())
    const journal = yield* Node.state(started)
    const context = Effect.map(journal.get, log => ({ ready: Watch.status(log, "Lights") === "Ready" }))

    yield* Node.connect(Player.anyone.pressed(Talk.Reply), Effect.fn(function*({ data: { reply } }) {
      const next = Captain.respond(yield* talk.get, reply, yield* context)
      if (Result.isFailure(next)) return
      if (next.success.node === "sail") {
        const claimed = Watch.claim(yield* journal.get, "Lights")
        if (Result.isFailure(claimed)) return
        yield* journal.set(claimed.success)
        yield* Node.announce(new Rewarded({ quest: "Lights" }))
      }
      yield* talk.set(next.success)
    }))
    return {
      line: Effect.flatMap(talk.get, now => Effect.map(context, facts => Captain.view(now, facts))),
      light: journal.update(log =>
        Result.getOrElse(Watch.advance(log, { quest: "Lights", objective: "lanterns" }), () => log))
    }
  })
}) {}
```

A lantern calls `light` when somebody lights it. A view shows `line` and answers with `Talk.Reply({ reply })`. The handler checks the reply and the claim before it changes anything. Do external work, such as writing the reward to an account, in a [policy](/guides/messages/#ask-a-service) that runs when the message is confirmed, so a predicted reward can be rolled back.

The conversation and the journal are plain data. Use `Captain.schema` and `Watch.schema` for the props of a node, an ECS value component or a save profile. They preserve the conversation position, used choices and quest progress. Keep IDs stable and migrate saved data when changing the graph or objectives.

Run `pnpm run test:dialogue` to check both ferry routes and compare a Node replay against Chromium. `pnpm run bench:dialogue` measures 64 headless ferry games over 330 turns, then repeats the trips from checkpoints and compares claims and final states.
