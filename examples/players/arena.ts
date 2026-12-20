import { Schema } from "effect"
import { Event, Input, Message, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"

// A runner crosses a line by moving or sprinting. Each admission starts a fresh lap.
export class Sprint extends Message.player("Sprint") {}
class Boost extends Message.make("Boost") {}
class Recover extends Message.make("Recover") {}
class Restart extends Message.make("Restart") {}
class Crossed extends Event.make("Crossed") {}
class Tired extends Event.make("Tired") {}

export const Runner = Scene.define({
  name: "Runner",
  props: Schema.Struct({ length: Schema.Int }),
  input: Input.layout({ move: Input.axis({ steps: 127 }) }),
  model: Schema.Struct({ distance: Schema.Finite, ready: Schema.Boolean }),
  messages: [Boost, Recover, Restart],
  events: [Crossed, Tired]
})

const running = Runner.logic({
  init: () => ({ distance: 0, ready: true }),
  update: {
    Boost($) {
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
  input: Runner.spec.input, model: Schema.Int, messages: [Sprint, Finish], events: [Lap],
  children: ({ props, roster }) => ({
    runners: Scene.childMany(running, {
      keys: roster.members, props: () => props,
      status: id => roster.present(id) ? "active" : "paused",
      input: (frame, id) => frame.inputOf(id),
      onEmit: {
        Crossed: (_, member) => new Finish({ slot: roster.get(member)!.slot, member }),
        Tired: () => undefined
      }
    })
  })
}).logic({
  init: () => 0,
  update: {
    Sprint: $ => $.children.runners.send($.player.member, new Boost()),
    Finish($, { slot, member }) {
      const runner = $.players[slot]
      if (!runner?.present || runner.member !== member) return $.model
      return $.set($.model + 1).children.runners.send(member, new Restart()).emit(new Lap({ slot, member }))
    }
  }
})

export const online = Multiplayer.rollback(Arena, { maxPlayers: 64 })
export const duel = Multiplayer.bind(online, ["left", "right"])
