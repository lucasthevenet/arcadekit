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
- `submit` returns an Effect `Result`. A successful change includes the new state. Its `resolved` field stays null until the window closes. Apply the answers in their returned order. The game handles decision legality and scoring. A duplicate, stale, out-of-turn or post-game submission gives a typed rejection.
- Call `step` once per elapsed simulation tick for timed play. The final tick resolves the window with the answers already in and the `missed` players. Apply defaults in the scene. To give every window its full duration, skip the countdown on the tick that opened it.
- Higher initiative goes first. Ties follow declaration order. `initiative(state, scores)` replaces scores for the next round and later rounds. Unspecified players receive zero.
- Store `Draft.schema` in your model and use `Draft.submission` and `Draft.failure` for messages. A saved state contains partial answers. Keep secret decisions on the authority and authenticate the player before submission.

Run `pnpm run test:turns` to compare Node and Chromium replays, and `pnpm run bench:turns` to measure 128 concurrent drafts and check restored results.
