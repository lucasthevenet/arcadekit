---
title: "Turn order and simultaneous decisions"
topics: [turns]
---

Use `Turns.define` to describe a repeating sequence of phases. In a sequential phase each player has a separate decision window. In a simultaneous phase all players submit to the same window. Each window has a unique `turn` number starting at 1.

```ts
import { Result, Schema } from "effect"
import { Turns } from "arcadekit/turns"

const Draft = Turns.define({
  name: "Draft", players: ["Fox", "Hare"], rounds: 3,
  phases: [{ id: "Predict", mode: "simultaneous", timeout: 90 }, { id: "Pick" }],
  decision: Schema.Literals(["Apple", "Pear", "Plum"])
})

const start = Draft.initial({ Hare: 2 })
const fox = Result.getOrThrow(Draft.submit(start, { turn: 1, player: "Fox", decision: "Pear" }))
const hare = Result.getOrThrow(Draft.submit(fox.state, { turn: 1, player: "Hare", decision: "Plum" }))
console.log(hare.resolved?.answers, Draft.view(hare.state).pending) // Hare answers first and picks first
```

- `view` gives the round, phase, active players, pending players and ticks remaining. Omit `timeout` for untimed play and `rounds` for unlimited rounds. Drive an untimed match with explicit moves.
- `submit` returns an Effect `Result`. A successful change includes the new state. Its `resolved` field stays null until the window closes. Apply the answers in their returned order. The game handles decision legality and scoring. A duplicate, stale, out-of-turn or post-game submission gives a typed failure.
- Call `step` once per elapsed simulation tick for timed play. The final tick resolves the window with the answers already in and the `missed` players. Apply defaults in the node that calls `step`. To give every window its full duration, skip the countdown on the tick that opened it.
- Higher initiative goes first. Ties follow declaration order. `initiative(state, scores)` replaces scores for the next round and later rounds. Unspecified players receive zero.
- Give the state `Draft.schema`, so that a decision that is not plain JSON is saved too. A saved state contains partial answers, so keep secret decisions on the authority.
- Take a decision as [a `Message.player`](/guides/input/#send-what-carries-data) and the player from the signal, so nobody can answer for somebody else. `Draft.submission` and `Draft.failure` are fields for the messages a game announces.

This table maps the first two players of the match to Fox and Hare. A window closes when the last answer arrives or when its time is up, and both end in `settle`.

```ts
import { Effect } from "effect"
import { Message, Node, Player } from "arcadekit"

const names = ["Fox", "Hare"] as const
class Decide extends Message.player("Cards.Decide", {
  turn: Schema.Int, decision: Schema.Literals(["Apple", "Pear", "Plum"])
}) {}

class Table extends Node.Service<Table>()("Table", {
  make: Effect.gen(function*() {
    const draft = yield* Node.state(Draft.initial(), { schema: Draft.schema })
    const picks = yield* Node.state<readonly string[]>([])
    const settle = Effect.fn("Table.settle")(function*({ state, resolved }: ReturnType<typeof Draft.step>) {
      yield* draft.set(state)
      if (resolved?.phase !== "Pick") return
      yield* picks.update(all => [...all, ...resolved.answers.map(a => `${a.player}: ${a.decision}`)])
    })
    yield* Node.connect(Player.anyone.told(Decide), Effect.fn(function*({ by, data: { turn, decision } }) {
      const name = names[(yield* Player.all).find(({ id }) => id === by)!.slot]
      if (name === undefined) return
      const change = Draft.submit(yield* draft.get, { turn, decision, player: name })
      if (Result.isSuccess(change)) yield* settle(change.success)
    }))
    yield* Node.process(Effect.flatMap(draft.get, state => settle(Draft.step(state))))
    return { view: Effect.map(draft.get, state => Draft.view(state)), picks: picks.get }
  })
}) {}
```

Run `pnpm run test:turns` to compare Node and Chromium replays, and `pnpm run bench:turns` to measure 128 concurrent drafts and check restored results.
