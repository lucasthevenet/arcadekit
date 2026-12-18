import { Result, Schema } from "effect"
import { Action, Event, Rejection, Scene, Tick } from "arcadekit"
import { Turns } from "arcadekit/turns"

export const fruit = ["Apple", "Pear", "Plum"] as const
const Fruit = Schema.Literals(fruit)
export type Fruit = typeof Fruit.Type
export const Draft = Turns.define({
  name: "Orchard", players: ["Fox", "Hare"], rounds: 3,
  phases: [{ id: "Predict", mode: "simultaneous" }, { id: "Pick" }],
  decision: Fruit
})
const pair = Schema.Struct({ Fox: Schema.NullOr(Fruit), Hare: Schema.NullOr(Fruit) })
const model = Schema.Struct({
  turns: Draft.schema, guesses: pair, picks: pair, left: Schema.NullOr(Fruit),
  scores: Schema.Struct({ Fox: Schema.Int, Hare: Schema.Int })
})
export type Model = typeof model.Type
type Choice = typeof Draft.submission.Type
const empty = { Fox: null, Hare: null }
export const prices = [
  { Apple: 3, Pear: 2, Plum: 1 }, { Apple: 1, Pear: 3, Plum: 2 }, { Apple: 2, Pear: 1, Plum: 3 }
] as const
export const bonus = 4
const start = (): Model => ({
  turns: Draft.initial(), guesses: empty, picks: empty, left: null, scores: { Fox: 0, Hare: 0 }
})
class Submitted extends Event.make("Submitted", { choice: Draft.submission }) {}
class Unavailable extends Rejection.make("Unavailable") {}
class Denied extends Rejection.make("Denied", { reason: Draft.failure }) {}
export class Choose extends Action.make("Choose", {
  input: { choice: Draft.submission }, events: [Submitted], rejects: [Denied, Unavailable]
}) {}

function apply(m: Model, choice: Choice, result: Result.Result.Success<ReturnType<typeof Draft.submit>>): Model {
  const { state: turns, resolved } = result
  if (!resolved) return { ...m, turns }
  if (resolved.phase === "Predict") {
    const guesses: { Fox: Fruit | null; Hare: Fruit | null } = { ...empty }
    for (const answer of resolved.answers) guesses[answer.player] = answer.decision
    return { ...m, turns, guesses, picks: empty, left: null }
  }
  const picks = { ...m.picks, [choice.player]: choice.decision }
  const scores = { ...m.scores }
  scores[choice.player] += prices[resolved.round - 1]![choice.decision]
  if (!picks.Fox || !picks.Hare) return { ...m, turns, picks, scores }
  const left = fruit.find(f => f !== picks.Fox && f !== picks.Hare)!
  for (const player of Draft.players) if (m.guesses[player] === left) scores[player] += bonus
  // Set next round's order before committing the last pick. Ties alternate the lead.
  const { Fox, Hare } = scores
  const first = Fox === Hare ? (resolved.round % 2 ? "Hare" : "Fox") : Fox < Hare ? "Fox" : "Hare"
  const ordered = Draft.initiative(m.turns, { [first]: 1 })
  return { ...m, turns: Result.getOrThrow(Draft.submit(ordered, choice)).state, picks, scores, left }
}

export const Orchard = Scene.define({ name: "OrchardDraft", clock: Tick.fixed(1), model, actions: [Choose] }).logic({
  init: start,
  update: {
    Choose($, { choice }) {
      const { model } = $
      const result = Draft.submit(model.turns, choice)
      if (Result.isFailure(result)) return $.reject(new Denied({ reason: result.failure }))
      if (Draft.view(model.turns).phase === "Pick" && Object.values(model.picks).includes(choice.decision)) {
        return $.reject(new Unavailable())
      }
      return $.set(apply(model, choice, result.success)).emit(new Submitted({ choice }))
    }
  }
})

export function hare(m: Model): Choose {
  const { phase, round, turn } = Draft.view(m.turns)
  const pricesNow = prices[round - 1]!
  const decision = phase === "Predict" ? fruit[(round + 1) % 3]! :
    fruit.filter(f => f !== m.picks.Fox && f !== m.guesses.Hare).sort((a, b) => pricesNow[b] - pricesNow[a])[0]!
  return new Choose({ choice: { turn, player: "Hare", decision } })
}
