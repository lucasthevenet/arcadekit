import { Schema } from "effect"
import { Event, Message, Player, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import type { ServerHost } from "arcadekit/server"

// Admission belongs to the server application. The game decides when to start and who may play.
const clock = Tick.fixed(30)
export const countdown = 30 * clock.hz
const enough = (players: readonly Player.Status[]) => players.filter(p => p.present).length >= 40
class Launch extends Message.make("Launch") {}
export class Play extends Message.player("Play") {}
export class RoundStarted extends Event.make("RoundStarted") {}

export const Round = Scene.define({
  name: "Round", clock,
  model: Schema.Struct({
    phase: Schema.Literals(["Waiting", "Countdown", "Playing"]),
    participants: Schema.Array(Schema.NullOr(Schema.String)),
    plays: Schema.Int
  }),
  messages: [Player.RosterChanged, Launch, Play],
  events: [RoundStarted]
}).logic({
  init({ players, after }) {
    const ready = enough(players)
    if (ready) after("launch", countdown, new Launch())
    return { phase: ready ? "Countdown" : "Waiting", participants: [], plays: 0 }
  },
  update: {
    RosterChanged($) {
      if ($.model.phase === "Playing") return $.model
      if (!enough($.players)) {
        $.cancel("launch")
        return $.evolve({ phase: "Waiting" })
      }
      if ($.model.phase === "Waiting") $.after("launch", countdown, new Launch())
      return $.evolve({ phase: "Countdown" })
    },
    Launch($) {
      // The due set was selected before this tick's roster notification.
      if ($.model.phase !== "Countdown") return $.model
      return $.evolve({
        phase: "Playing", participants: $.players.map(p => p.present ? p.member : null)
      }).emit(new RoundStarted())
    },
    Play($) {
      if ($.model.participants[$.player.slot] !== $.player.member) return $.model
      return $.evolve({ plays: n => n + 1 })
    }
  }
})

export const match = Multiplayer.bind(Multiplayer.define(Round, { maxPlayers: 64 }))
export const claim = (host: ServerHost.Handle<typeof Round.spec, string, never>) =>
  host.claim({ when: ({ model }) => model.phase !== "Playing" })
