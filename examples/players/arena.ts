import { Schema } from "effect"
import { Event, Input, Message, Player, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"

export class Sprint extends Message.player("Sprint") {}
export class Lap extends Event.make("Lap", { slot: Schema.Int, member: Player.Id }) {}

const Runner = Schema.Struct({ owner: Player.Id, distance: Schema.Finite, cooldown: Schema.Int })
const start = (owner: Player.Id) => ({ owner, distance: 0, cooldown: 0 })

export const Arena = Scene.define({
  name: "Relay", clock: Tick.fixed(30),
  props: Schema.Struct({ length: Schema.Int }),
  input: Input.layout({ move: Input.axis({ steps: 127 }) }),
  model: Schema.Struct({ laps: Schema.Int, runners: Schema.Array(Runner) }),
  messages: [Sprint, Player.RosterChanged], events: [Lap]
}).logic({
  init: ({ roster }) => ({ laps: 0, runners: roster.members.map(start) }),
  update: {
    RosterChanged($) {
      // Reconnects keep their runner. A new admission starts at the line.
      const previous = new Map($.model.runners.map(runner => [runner.owner, runner]))
      return $.evolve({ runners: $.roster.members.map(id => previous.get(id) ?? start(id)) })
    },
    Sprint($) {
      const { runners } = $.model
      const index = runners.findIndex(runner => runner.owner === $.player.member)
      const runner = runners[index]
      if (!runner || runner.cooldown > 0) return $.model
      return $.evolve({ runners: runners.with(index, { ...runner, distance: runner.distance + 5, cooldown: 12 }) })
    }
  },
  step($) {
    const finished: Lap[] = []
    const runners = $.model.runners.map(runner => {
      const player = $.roster.get(runner.owner)
      if (!player?.present) return runner
      const distance = Math.max(0, runner.distance + $.inputOf(runner.owner).move)
      const crossed = distance >= $.props.length
      if (crossed) finished.push(new Lap({ slot: player.slot, member: runner.owner }))
      return { ...runner, distance: crossed ? 0 : distance, cooldown: Math.max(0, runner.cooldown - 1) }
    })
    return $.set({ runners, laps: $.model.laps + finished.length }).emit(...finished)
  }
})

export const online = Multiplayer.rollback(Arena, { maxPlayers: 64 })
export const duel = Multiplayer.bind(online, ["left", "right"])
