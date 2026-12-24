/**
 * A 64-player round: the arena waits for forty members, counts down, and starts.
 *
 * Admission belongs to the room, which hands out the members of the match. The game decides when to start and who may
 * play. Eligibility lives in each entrant, so a member the
 * room hands to somebody else is a new entrant that never heard the start and cannot play this round.
 */
import { Schema } from "effect"
import { Input, Message, Player, Scene, Tick } from "arcadekit"

const clock = Tick.fixed(30)
export const countdown = 30 * clock.hz
/** How many members have to be in the match before it counts down. */
export const quorum = 40

export const Pad = Input.actions("Entrant", { Play: Input.button([Input.key("Space")]) })

class Launch extends Message.make("Launch") {}
export class Played extends Message.make("Played") {}
export class RoundStarted extends Message.make("RoundStarted") {}

export const Round = Scene.simulation({
  name: "Round",
  model: Schema.Struct({
    phase: Schema.Literals(["Waiting", "Countdown", "Playing"]),
    plays: Schema.Int
  }),
  accepts: [Launch],
  emits: [RoundStarted],
  shares: ({ model }) => model.phase
})

/**
 * One member of the match. It is eligible once it has heard the round start, and a fresh entrant has not: an entrant
 * mounted after the launch, or one that replaced the member's last holder, sits this round out.
 */
export const Entrant = Scene.simulation({
  name: "Entrant",
  key: Player.Id,
  model: Schema.Struct({ eligible: Schema.Boolean }),
  input: Pad,
  emits: [Played],
  shares: ({ model }) => model.eligible
})

export const EntrantLogic = Entrant.logic({
  uses: [Round],
  init: () => ({ eligible: false }),
  on: {
    Play: $ => $.model.eligible ? $.emit(new Played()) : $,
    Round: { RoundStarted: $ => $.evolve({ eligible: true }) }
  }
})

export const RoundLogic = Round.logic({
  uses: [Entrant],
  children: ({ players }) => ({ entrants: players.map(key => Scene.child(EntrantLogic, { key })) }),
  init: () => ({ phase: "Waiting" as const, plays: 0 }),
  on: {
    // The members were selected before this tick, so the entrants that hear the start are the ones in the match now.
    Launch: $ => $.model.phase === "Countdown" ? $.evolve({ phase: "Playing" }).emit(new RoundStarted()) : $,
    Entrant: { Played: $ => $.evolve({ plays: n => n + 1 }) }
  },
  step: $ => {
    if ($.model.phase === "Playing") return $
    const enough = $.all(Entrant).size >= quorum
    // More arrivals keep the deadline the first forty set; a drop below forty cancels it, launch tick included.
    if (!enough) return $.model.phase === "Waiting" ? $ : $.cancel("launch").evolve({ phase: "Waiting" })
    if ($.model.phase === "Countdown") return $
    return $.after("launch", countdown, new Launch()).evolve({ phase: "Countdown" })
  }
})
