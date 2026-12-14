import { Schema } from "effect"
import { Action, Event, Game, Input, Rejection, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"

const Player = Schema.Literals(["coral", "mint"])
const cooldown = 30
export class Dashed extends Event.make("Dashed", { player: Player }) {}
export class Tired extends Rejection.make("Tired") {}
export class Dash extends Action.make("Dash", { input: { player: Player }, events: [Dashed], rejects: [Tired] }) {}

export const Track = Scene.define({
  name: "Track", clock: Tick.fixed(60),
  model: Schema.Struct({
    coral: Schema.Finite, mint: Schema.Finite,
    ready: Schema.Struct({ coral: Schema.Int, mint: Schema.Int })
  }),
  input: { coral: Input.axis(), mint: Input.axis() },
  actions: [Dash]
}).logic({
  init: () => ({ coral: 0, mint: 0, ready: { coral: 0, mint: 0 } }),
  decide: {
    Dash: ({ model, tick }, { player }) => model.ready[player] > tick ? new Tired() : [new Dashed({ player })]
  },
  evolve: {
    Dashed: (model, { player }, { tick }) => ({
      ...model, ready: { ...model.ready, [player]: tick + cooldown }
    })
  },
  step($) {
    const move = (id: typeof Player.Type) => $.model[id] + $.input[id] +
      ($.model.ready[id] === $.tick + cooldown ? 6 + Math.floor($.random() * 3) : 0)
    return $.evolve({ coral: move("coral"), mint: move("mint") })
  }
})

// Player identity comes from the connection. Each player can only move and dash for themselves.
export const Race = Multiplayer.define(Game.fromScene(Track), {
  players: ["coral", "mint"],
  input: { move: Input.axis() },
  command: Schema.Literal("dash"),
  batch: ({ order, players }) => ({
    input: { coral: players.coral.input.move, mint: players.mint.input.move },
    actions: order.flatMap(player => players[player].commands.map(() => new Dash({ player })))
  })
})
