/** The online race of the old runtime. Its tests use it until phase 6 deletes them together. */
import { Schema } from "effect"
import { Message, Event, Input, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"

const Player = Schema.Literals(["coral", "mint"])
const cooldown = 30
export class Dashed extends Event.make("Dashed", { player: Player }) {}
export class Tired extends Event.make("Tired", { player: Player }) {}
export class Dash extends Message.player("Dash") {}

export const Track = Scene.define({
  name: "Track", clock: Tick.fixed(60),
  model: Schema.Struct({
    coral: Schema.Finite, mint: Schema.Finite,
    ready: Schema.Struct({ coral: Schema.Int, mint: Schema.Int })
  }),
  input: Input.layout({ move: Input.axis() }),
  messages: [Dash],
  events: [Dashed, Tired]
}).logic({
  init: () => ({ coral: 0, mint: 0, ready: { coral: 0, mint: 0 } }),
  update: {
    Dash($) {
      const player = $.player.slot === 0 ? "coral" : "mint"
      if ($.model.ready[player] > $.tick) return $.emit(new Tired({ player }))
      return $.evolve({ ready: ready => ({ ...ready, [player]: $.tick + cooldown }) }).emit(new Dashed({ player }))
    }
  },
  step($) {
    const move = (id: typeof Player.Type) => $.model[id] + ($.players[id === "coral" ? 0 : 1]?.input.move ?? 0) +
      ($.model.ready[id] === $.tick + cooldown ? 6 + Math.floor($.random() * 3) : 0)
    return $.evolve({ coral: move("coral"), mint: move("mint") })
  }
})

// Player identity comes from the connection. Each player can only move and dash for themselves.
export const Race = Multiplayer.bind(Multiplayer.define(Track, {
  maxPlayers: 2
}), ["coral", "mint"])
