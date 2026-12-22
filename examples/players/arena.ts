/**
 * Wind Relay on the scene tree: one runner per member of the match, and an arena that counts the laps they finish.
 *
 * The old scene kept an array of runners and reconciled it by hand on `Player.RosterChanged`. A `Scene.simulation`
 * keyed by `Player.Id` needs none of that: a member of the roster has a runner, a member that leaves takes its runner
 * with it, and whoever holds that member next starts at the line. The laps live in the arena, which outlives every
 * runner, so a lap stays counted after the runner who finished it has gone.
 */
import { Schema } from "effect"
import { Actions, Event, Message, Player, Scene } from "arcadekit"

/** A burst of speed, on a cooldown. Only the member who owns a runner may ask that runner for one. */
export class Sprint extends Message.player("Sprint") {}

/** A runner crossed the line. The fact names the member, because the runner that emitted it is keyed by one. */
export class Lap extends Event.make("Lap") {}

export const Pad = Actions.actions("relay", {
  move: Actions.axis([Actions.keys("ArrowLeft", "ArrowRight"), Actions.padAxis("LeftX")], { steps: 127 })
})

export const Runner = Scene.simulation({
  name: "Runner",
  key: Player.Id,
  props: Schema.Struct({ length: Schema.Int }),
  model: Schema.Struct({ distance: Schema.Finite, cooldown: Schema.Int }),
  messages: [Sprint],
  events: [Lap],
  input: { move: Pad.move },
  shares: ({ model }) => model
})

export const RunnerLogic = Runner.logic({
  init: () => ({ distance: 0, cooldown: 0 }),
  update: {
    Sprint: $ => $.model.cooldown > 0 ? $ : $.evolve({ distance: d => d + 5, cooldown: 12 })
  },
  step: $ => {
    const distance = Math.max(0, $.model.distance + $.input.move)
    const crossed = distance >= $.props.length
    const next = $.set({ distance: crossed ? 0 : distance, cooldown: Math.max(0, $.model.cooldown - 1) })
    return crossed ? next.emit(new Lap()) : next
  }
})

export const Arena = Scene.simulation({
  name: "Relay",
  props: Schema.Struct({ length: Schema.Int }),
  model: Schema.Struct({ laps: Schema.Int }),
  shares: ({ model }) => model.laps
})

export const ArenaLogic = Arena.logic({
  uses: [Runner],
  children: ({ players, props }) => ({
    runners: players.map(key => Scene.child(RunnerLogic, { key, props: { length: props.length } }))
  }),
  init: () => ({ laps: 0 }),
  // The laps are banked here, so a runner that leaves the roster does not take the laps it finished with it.
  on: { Runner: { Lap: $ => $.evolve({ laps: n => n + 1 }) } }
})
