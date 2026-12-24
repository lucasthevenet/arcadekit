---
title: "Abilities"
topics: [abilities]
---

Define a set of abilities once. Give each actor its own state in the scene model or an ECS value component. Process cast and cancel requests first, then call `step` once per actor per simulation tick. A pulse tells the scene when to apply a gameplay effect.

```ts
import { Result, Schema } from "effect"
import { Ability } from "arcadekit/abilities"

const Flight = Ability.define({
  name: "Flight",
  resources: { energy: 8 },
  groups: { wings: 4 },
  abilities: {
    Boost: { group: "wings", cooldown: 30, charges: { max: 2, recharge: 90 } },
    Land: {
      target: Schema.Struct({ pad: Schema.FiniteFromString }),
      cost: { energy: 3 }, group: "wings", windup: 2,
      channel: { pulses: 3, every: 2 }, recovery: 2
    }
  }
})

const pilot = Flight.initial()
const cast = Flight.cast(pilot, { _tag: "Land", target: { pad: 7 } })
let state = Result.getOrThrow(cast)
for (let tick = 1; tick <= 7; tick++) {
  const frame = Flight.step(state)
  state = frame.state
  const pulse = frame.pulse
  if (pulse?.request._tag === "Land") {
    console.log(tick, pulse.request.target.pad, pulse.index) // ticks 3, 5, 7 on pad 7
  }
}
```

The cast starts on tick 1. Its two-tick windup puts the first pulse on tick 3. The channel emits twice more, then recovery blocks casts on ticks 8 and 9. With zero windup, the first pulse fires in the starting tick. Cooldowns and recharge run throughout casting and recovery. A 30-tick cooldown started on tick 1 expires before decisions on tick 31.

## Decide and apply a cast

A cast is something a player does, so use `Flight.request` as a field of an [`Input.choice`](/guides/input/#put-a-button-on-the-page). The ability tag determines the target type. Here `Land` takes a numeric pad in memory and encodes it as a string. `Boost` takes no target. Check range, ownership and other world rules in the scene. Each pulse carries the original request, a zero-based index and the total pulse count. Recheck the target when the pulse arrives if it can move or disappear.

| Operation | Behavior |
| --- | --- |
| `Flight.initial({ energy: 4 })` | Start with four energy. Omitted resources and all charges start full. |
| `Flight.status(state, "Boost")` | Read readiness, the first blocking reason, personal and shared cooldowns, charges and time to the next charge. |
| `Flight.cast(state, request)` | Return an Effect `Result`. Success spends all costs and one charge if applicable, starts cooldowns and captures the target. A refusal leaves the actor unchanged. |
| `Flight.cancel(state)` | Stop pending pulses immediately. Cooldowns keep running and the actor gets no refund. Only a completed cast starts recovery. Cancellation can fail with `Idle` or `Uninterruptible`. |
| `Flight.gain(state, "energy", 2)` | Add energy up to its cap. The game decides when to regenerate resources. |
| `Flight.grant(state, "Boost")` | Restore one charge up to the maximum. An optional third argument sets the amount. |

Each actor state allows one active cast. Set `interruptible: false` to prevent cancellation. Omit `charges` for unlimited uses, or supply only `max` for charges restored by grants. Timed charges recover one at a time. Using another charge preserves progress toward the next one. Durations and amounts use safe integers.

Handle refusals with `Result.isFailure`. `Flight.failure` and `Flight.pulse` are fields for the messages a scene emits. Store `Flight.schema` in a model, component or save profile. The state includes the target, elapsed ticks, resource balances and timers. Keep external effects such as audio on confirmed ticks so rollback can safely repeat a pulse. The [garden scene in the tests](../../../../../../test/fixtures/abilities/abilities.ts) awards sunlight only for new growth when a player cancels and retries a channel.

Run `pnpm run test:abilities` to play through the garden in Chromium and verify a Node replay with two mid-cast seeks. `pnpm run bench:abilities` steps 512 actors for 300 ticks and checks the final state and pulse count after restoring a checkpoint. Timings exclude rendering and serialization.
