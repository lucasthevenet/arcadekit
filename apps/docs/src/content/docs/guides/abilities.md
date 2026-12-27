---
title: "Abilities"
topics: [abilities]
---

Define a set of abilities once. Each actor is a node with a state of its own. Process cast and cancel requests first, then call `step` once per actor per tick. A pulse says when to apply a gameplay effect.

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

## Give it to a node

A press or a message reaches a node before its `Node.process` runs. So a cast that a player asks for starts in the same tick.

```ts
import { Effect } from "effect"
import { Input, Message, Node } from "arcadekit"

const Controls = Input.actions("Controls", { Cancel: Input.button([Input.key("Escape")]) })
class Cast extends Message.player("Controls.Cast", { request: Flight.request }) {}

class Pilot extends Node.Service<Pilot>()("Pilot", {
  make: Effect.gen(function*() {
    const flight = yield* Node.state(Flight.initial(), { schema: Flight.schema })
    const pulsed = yield* Node.signal<typeof Flight.pulse.Type>()
    yield* Node.connect(Node.told(Cast), ({ request }) =>
      flight.update(now => Result.getOrElse(Flight.cast(now, request), () => now)))
    yield* Node.connect(Input.pressed(Controls.Cancel), () =>
      flight.update(now => Result.getOrElse(Flight.cancel(now), () => now)))
    yield* Node.process(Effect.gen(function*() {
      const { state, pulse } = Flight.step(yield* flight.get)
      yield* flight.set(state)
      if (pulse) yield* pulsed.emit(pulse)
    }))
    return { pulsed, energy: Effect.map(flight.get, now => now.resources.energy) }
  })
}) {}
```

Add it with [`Player.each`](/guides/nodes/#give-each-player-a-branch), so that each player has a pilot and casts for nobody else. The game lists `Controls` in `input` and `Cast` in `accepts`. The node above connects to `pulsed` and decides what a pulse does to the rest of the game.

## Decide and apply a cast

A cast is something a player does, so use `Flight.request` as a field of [a `Message.player`](/guides/input/#send-what-carries-data). The ability tag determines the target type. Here `Land` takes a numeric pad in memory and encodes it as a string. `Boost` takes no target. Check range, ownership and other rules of the game in the node before you cast. Each pulse carries the original request, a zero-based index and the total pulse count. Recheck the target when the pulse arrives if it can move or disappear.

| Operation | Behavior |
| --- | --- |
| `Flight.initial({ energy: 4 })` | Start with four energy. Omitted resources and all charges start full. |
| `Flight.status(state, "Boost")` | Read readiness, the first blocking reason, personal and shared cooldowns, charges and time to the next charge. |
| `Flight.cast(state, request)` | Return an Effect `Result`. Success spends all costs and one charge if applicable, starts cooldowns and captures the target. A refusal leaves the actor unchanged. |
| `Flight.cancel(state)` | Stop pending pulses immediately. Cooldowns keep running and the actor gets no refund. Only a completed cast starts recovery. Cancellation can fail with `Idle` or `Uninterruptible`. |
| `Flight.gain(state, "energy", 2)` | Add energy up to its cap. The game decides when to regenerate resources. |
| `Flight.grant(state, "Boost")` | Restore one charge up to the maximum. An optional third argument sets the amount. |

Each actor state allows one active cast. Set `interruptible: false` to prevent cancellation. Omit `charges` for unlimited uses, or supply only `max` for charges restored by grants. Timed charges recover one at a time. Using another charge preserves progress toward the next one. Durations and amounts use safe integers.

Handle refusals with `Result.isFailure`. `Flight.failure` and `Flight.pulse` are fields for the messages a game announces. Use `Flight.schema` for the state of a node, a component or a save profile. The state includes the target, elapsed ticks, resource balances and timers. Keep external effects such as audio on confirmed ticks so rollback can safely repeat a pulse. When a player can cancel and retry a channel, track which pulses have already earned a reward.

Run `pnpm run test:abilities` to check channel cancellation in Chromium and verify a Node replay with two mid-cast seeks. `pnpm run bench:abilities` steps 512 actors for 300 ticks and checks the final state and pulse count after restoring a checkpoint. Timings exclude rendering and serialization.
