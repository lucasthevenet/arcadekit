import { Result, Schema } from "effect"
import { Action, Event, Rejection } from "arcadekit"
import { Component } from "arcadekit/ecs"
import { Progression } from "arcadekit/progression"

const Dive = Progression.define({
  name: "Dive",
  levels: [{ xp: 0, unlocks: ["Bay"] }, { xp: 10, points: 2 }, { xp: 30, points: 2, unlocks: ["Cave", "Reef"] }],
  skills: { Tank: { costs: [1, 2] }, Sonar: { costs: [2], requires: { Tank: 1 } } }
})
const from = Dive.initial()
const award = Dive.gain(from, 100)
const unlocks: readonly ("Bay" | "Cave" | "Reef")[] = award.unlocks
const before: number = award.state.ranks.Tank
const result = Dive.train(award.state, "Sonar")
if (Result.isFailure(result) && result.failure._tag === "Prerequisite") {
  const requires: "Tank" | "Sonar" = result.failure.requires
  void requires
}
const change = Dive.refund(award.state, "Tank")
if (Result.isFailure(change)) {
  const failure: "NotLearned" | "RequiredBy" = change.failure._tag
  void failure
}
class Learned extends Event.make("Learned", { skill: Dive.skill, diver: Dive.schema }) {}
class Unlocked extends Event.make("Unlocked", { reward: Dive.unlock, level: Dive.level }) {}
class Blocked extends Rejection.make("Blocked", { reason: Dive.failure }) {}
class Train extends Action.make("Train", {
  input: { skill: Dive.skill }, events: [Learned], rejects: [Blocked]
}) {}
new Train({ skill: "Tank" })
new Learned({ skill: "Sonar", diver: award.state })
new Unlocked({ reward: "Cave", level: 3 })
Component.value("Diver", Dive.schema)
const encoded: typeof Dive.schema.Encoded = Schema.encodeSync(Dive.schema)(from)
void [unlocks, before, encoded]
// @ts-expect-error skills and rewards have distinct IDs
Dive.unlocked(from, "Tank")
// @ts-expect-error an action accepts only declared skills
new Train({ skill: "Cave" })
// @ts-expect-error only authored unlocks are valid
new Unlocked({ reward: "Castle", level: 2 })
// @ts-expect-error the skill ID is inferred from the definition
Dive.train(from, "Other")
// @ts-expect-error prerequisite keys cannot introduce new skills
Progression.define({ name: "A", levels: [{ xp: 0 }], skills: { Swim: { costs: [1], requires: { Fly: 1 } } } })
// @ts-expect-error rank choices are immutable
from.ranks.Tank = 1
const plain = Progression.define({ name: "Season", levels: [{ xp: 0 }, { xp: 10 }] })
plain.gain(plain.initial(), 7)
// @ts-expect-error a track with no skills has no ranks to buy
plain.train(plain.initial(), "Tank")
// @ts-expect-error a track with no unlocks has no rewards to query
plain.unlocked(plain.initial(), "Bay")
// @ts-expect-error different tracks have distinct state types
plain.view(from)
