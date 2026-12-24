---
title: "Progression and leveling"
topics: [progression]
---

Define a track once and store one state per player. Levels start at 1. Each `xp` is a cumulative threshold, starting at zero. Each `points` award adds to the player's budget. Skills are optional.

```ts
import { Result } from "effect"
import { Progression } from "arcadekit/progression"

const Diver = Progression.define({
  name: "Diver",
  levels: [
    { xp: 0 }, { xp: 10, points: 1 }, { xp: 30, points: 1 },
    { xp: 50, points: 1 }, { xp: 80, points: 1, unlocks: ["Vault"] }
  ],
  skills: {
    Fins: { costs: [1] },
    Tank: { costs: [1, 2] },
    Magnet: { costs: [1], level: 3, requires: { Fins: 1 } }
  }
})

const gain = Diver.gain(Diver.initial(), 35)
const fins = Result.getOrThrow(Diver.train(gain.state, "Fins"))
const diver = Result.getOrThrow(Diver.train(fins, "Magnet"))
console.log(gain.levels, Diver.view(diver).points) // [2, 3] 0
```

Use nonnegative safe integers for XP and points. `initial(xp)` starts with all awards through the starting level, including any grants at level 1. `gain` returns the new state, XP applied as `gained`, excess XP as `overflow`, the points awarded and all newly crossed levels and unlocks in order. XP stops at the last threshold. At the cap, another award leaves the state unchanged and reports the whole amount as overflow.

| Operation | Result |
| --- | --- |
| `Diver.view(diver)` | Read the current level, its XP floor, the next threshold or `null`, XP remaining, points earned, points spent and available `points`. |
| `Diver.unlocked(diver, "Vault")` | Check a named level reward. |
| `Diver.status(diver, "Tank")` | Read the rank, maximum rank, next cost and the same eligibility check used by `train`. |
| `Diver.train(diver, "Tank")` | Buy one rank. Tank costs one point for rank 1 and two more for rank 2. |
| `Diver.refund(diver, "Fins")` | Return the last rank's cost. A learned Magnet blocks this refund with `RequiredBy`. |
| `Diver.respec(diver)` | Return a state with all ranks reset, preserving XP, points earned and level unlocks. |

`train` and `refund` return an Effect `Result`. Handle a failure where the scene decides, and store the new state where it succeeds. Each branch must be affordable at maximum level, counting shared prerequisites once. Branches can compete for the same points. Definitions reject cycles, missing ranks and duplicate unlocks.

Use `Diver.skill` as a field of the choice that trains it, and `Diver.level`, `Diver.unlock` and `Diver.failure` in the messages a scene emits. The [reef scene in the tests](../../../../../../test/fixtures/progression/progression.ts) awards XP from collected pearls and emits a message for every level crossed. Run external rewards from a confirmed policy so a rolled-back prediction cannot pay out.

Store `Diver.schema` in your scene, ECS value component or save profile. It records the track name, XP and ranks. Restoring checks rank limits, level gates, prerequisites and the total budget. Level, unlocks and balances follow from the definition. Migrate old saves when changing skill IDs, prices or thresholds.

Run `pnpm run test:progression` to play both routes in Chromium and compare replay checkpoints with Node. `pnpm run bench:progression` times 512 actors gaining XP and changing skills over 300 ticks, then repeats the run from a saved checkpoint and compares results.
