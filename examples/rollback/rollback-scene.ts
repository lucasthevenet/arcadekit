/**
 * The two-lane sprint the rollback lab runs.
 *
 * It keeps its own rules instead of borrowing the online race: the lab's whole point is prediction and correction,
 * so every member steers one racer and the track adds up what the racers did.
 */
import { Schema } from "effect"
import { Actions, Event, Message, Player, Scene } from "arcadekit"

export const lanes = ["coral", "mint"] as const
export type Lane = typeof lanes[number]

export class Dashed extends Event.make("Dashed", { lane: Schema.Literals(lanes) }) {}
export class Dash extends Message.player("Dash") {}

export const Pad = Actions.actions("lab", {
  move: Actions.axis([Actions.keys("KeyD", "KeyA"), Actions.padAxis("LeftX")], { steps: 127 })
})

export const Racer = Scene.simulation({
  name: "Racer",
  key: Player.Id,
  props: Schema.Struct({ lane: Schema.Literals(lanes) }),
  model: Schema.Struct({ speed: Schema.Finite, dashes: Schema.Int }),
  messages: [Dash],
  events: [Dashed],
  input: { move: Pad.move },
  shares: ({ model, props }) => ({ lane: props.lane, speed: model.speed, dashes: model.dashes })
})

const sprint = Schema.Struct({ tick: Schema.Int, coral: Schema.Finite, mint: Schema.Finite })
export type Model = typeof sprint.Type
export const Track = Scene.simulation({ name: "Sprint", model: sprint, shares: ({ model }) => model })

export const RacerLogic = Racer.logic({
  init: () => ({ speed: 0, dashes: 0 }),
  update: {
    Dash: $ => $.evolve({ speed: v => Math.min(7, v + 2), dashes: n => n + 1 })
      .emit(new Dashed({ lane: $.props.lane }))
  },
  // Holding accelerate pushes the racer along; braking slows it. Drag takes back a fifth of the dash every tick.
  step: $ => $.evolve({ speed: v => Math.max(0, v * 0.96 + $.input.move * 0.08) })
})

export const TrackLogic = Track.logic({
  uses: [Racer],
  children: ({ players }) => ({
    racers: players.map((key, slot) => Scene.child(RacerLogic, { key, props: { lane: lanes[slot] ?? "mint" } }))
  }),
  init: () => ({ tick: 0, coral: 0, mint: 0 }),
  step($) {
    const racers = [...$.all(Racer).values()]
    const speed = (lane: Lane) => racers.find(racer => racer.lane === lane)?.speed ?? 0
    return $.set({
      tick: $.tick,
      coral: $.model.coral + 1 + speed("coral"),
      mint: $.model.mint + 1 + speed("mint")
    })
  }
})
