import { Schema } from "effect"
import { Event, Input, Message, Player, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"

// A runner crosses a line by moving or sprinting. Each admission starts a fresh lap.
export class Sprint extends Message.player("Sprint") {}
class Recover extends Message.make("Recover") {}
class Restart extends Message.make("Restart") {}
class Crossed extends Event.make("Crossed") {}
class Tired extends Event.make("Tired") {}

export const Runner = Player.define({
  name: "Runner",
  props: Schema.Struct({ length: Schema.Int }),
  input: Input.layout({ move: Input.axis({ steps: 127 }) }),
  model: Schema.Struct({ distance: Schema.Finite, ready: Schema.Boolean }),
  messages: [Sprint, Recover, Restart],
  events: [Crossed, Tired]
})

const running = Runner.logic({
  init: () => ({ distance: 0, ready: true }),
  update: {
    Sprint($) {
      if (!$.model.ready) return $.emit(new Tired())
      $.after("breath", 12, new Recover())
      return $.evolve({ distance: x => x + 5, ready: false })
    },
    Recover: $ => $.evolve({ ready: true }),
    Restart: $ => $.evolve({ distance: 0 })
  },
  step($) {
    const distance = Math.max(0, $.model.distance + $.input.move)
    const next = $.evolve({ distance })
    return distance >= $.props.length ? next.emit(new Crossed()) : next
  }
})

const source = { slot: Schema.Int, member: Schema.String }
class Finish extends Message.make("Finish", { input: source }) {}
export class Lap extends Event.make("Lap", source) {}

export const Arena = Scene.define({
  name: "Relay", clock: Tick.fixed(30),
  props: Schema.Struct({ length: Schema.Int }),
  players: Runner, model: Schema.Int, messages: [Finish], events: [Lap]
}).logic({
  players: Scene.player(running, {
    props: ({ props }) => props,
    onEmit: {
      Crossed: (_, { slot, member }) => new Finish({ slot, member }),
      Tired: () => undefined
    }
  }),
  init: () => 0,
  update: {
    Finish($, { slot, member }) {
      const runner = $.players[slot]
      if (!runner?.present || runner.member !== member) return $.model
      return $.set($.model + 1).send(slot, new Restart()).emit(new Lap({ slot, member }))
    }
  }
})

export const online = Multiplayer.define(Arena, { maxPlayers: 64 })
export const duel = Multiplayer.bind(online, ["left", "right"])
