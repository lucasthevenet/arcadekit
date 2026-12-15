import { Result, Schema } from "effect"
import { Action, Event, Rejection } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Component } from "arcadekit/ecs"

const Flight = Ability.define({
  name: "Flight",
  resources: { energy: 8, focus: 4 },
  groups: { wing: 3 },
  abilities: {
    Glide: { cooldown: 8, charges: { max: 2 }, group: "wing" },
    Land: { target: Schema.Struct({ pad: Schema.FiniteFromString }), cost: { energy: 2, focus: 1 } },
    Beacon: { target: Schema.String, channel: { pulses: 3, every: 6 } }
  }
})
const start = Flight.initial({ energy: 2 })
const glide = Flight.cast(start, { _tag: "Glide" })
const land = Flight.cast(start, { _tag: "Land", target: { pad: 2 } })
const wire: typeof Flight.request.Encoded = { _tag: "Land", target: { pad: "2" } }
const state: typeof Flight.schema.Type = Result.getOrThrow(land)
const canceled = Flight.cancel(state)
if (Result.isFailure(canceled)) {
  const tag: "Idle" | "Uninterruptible" = canceled.failure._tag
  void tag
}
const pending: typeof Flight.schema.Encoded = Schema.encodeSync(Flight.schema)(state)
const frame = Flight.step(state)
const pulse = frame.pulse
if (pulse?.request._tag === "Land") {
  const pad: number = pulse.request.target.pad
  void pad
}
if (Result.isFailure(glide) && glide.failure._tag === "InsufficientResource") {
  const pool: "energy" | "focus" = glide.failure.resource
  void pool
}
const Cast = Action.make("Cast", {
  input: { request: Flight.request },
  events: [Event.make("Fired", { pulse: Flight.pulse })],
  rejects: [Rejection.make("Blocked", { reason: Flight.failure })]
})
new Cast({ request: { _tag: "Beacon", target: "north" } })
Component.value("Flight", Flight.schema)
void [wire, pending]
// @ts-expect-error an ability with a required target cannot omit it
Flight.cast(start, { _tag: "Land" })
// @ts-expect-error target-free ability cannot accept a target
Flight.cast(start, { _tag: "Glide", target: "north" })
// @ts-expect-error a request must supply the decoded target
Flight.cast(start, wire)
// @ts-expect-error the payload type depends on the selected ability
new Cast({ request: { _tag: "Beacon", target: { pad: 1 } } })
// @ts-expect-error only declared abilities can be inspected
Flight.status(start, "Other")
// @ts-expect-error only declared resource names are allowed
Flight.gain(start, "speed", 1)
// @ts-expect-error the resource cost keys come from resources
Ability.define({ name: "A", resources: { energy: 8 }, abilities: { Dash: { cost: { energy: 1, mana: 1 } } } })
// @ts-expect-error shared cooldown names come from groups
Ability.define({ name: "B", groups: { jump: 3 }, abilities: { Run: { group: "dash" } } })
// @ts-expect-error the definition has no resources
Ability.define({ name: "C", abilities: { Swim: { cost: { energy: 3 } } } })
// @ts-expect-error each state is tied to the named definition
Flight.step(Ability.define({ name: "Other", abilities: { Go: {} } }).initial())
// @ts-expect-error state is immutable
start.timers.Glide.cooldown = 0
const Solo = Ability.define({ name: "Dash", abilities: { Run: {} } })
Solo.cast(Solo.initial(), { _tag: "Run" })
// @ts-expect-error a definition without resources cannot accept initial pool values
Solo.initial({ mana: 1 })
// @ts-expect-error names are inferred even without resources or targets
Solo.cast(Solo.initial(), { _tag: "Walk" })
