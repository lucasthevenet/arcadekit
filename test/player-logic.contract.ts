import { Event, Input, Message, Player, Scene, Tick } from "arcadekit"
import { Schema } from "effect"

class Dash extends Message.player("Dash") {}
class Rest extends Message.make("Rest") {}
class Score extends Message.make("Score", { input: { slot: Schema.Int } }) {}
class Dashed extends Event.make("Dashed") {}
const Pilot = Player.define({
  name: "Pilot", props: Schema.Struct({ speed: Schema.Number }), input: Input.layout({ x: Input.axis() }),
  model: Schema.Int, messages: [Dash, Rest], events: [Dashed]
})
const logic = Pilot.logic({
  init: $ => $.props.speed,
  update: { Dash: $ => $.emit(new Dashed()), Rest: () => 0 }
})
const Arena = Scene.define({
  name: "Arena", clock: Tick.fixed(30), players: Pilot, messages: [Score],
  props: Schema.Struct({ speed: Schema.Number }), model: Schema.Int
})
const game = Arena.logic({
  players: Scene.player(logic, {
    props: ({ props }, slot) => ({ speed: props.speed + slot }),
    onEmit: { Dashed: (_, { slot }) => new Score({ slot }) }
  }),
  init: $ => $.players[0]?.model ?? 0,
  update: {
    Score($, { slot }) {
      const speed: number = $.players[slot]?.input.x ?? 0
      const prev: number = $.players[slot]?.model ?? 0
      // @ts-expect-error a player model is read only
      $.players[slot]!.model = 10
      // @ts-expect-error no impersonation
      $.send(0, new Dash())
      return $.set(prev + speed).send(slot, new Rest())
    }
  }
})
game.local(new Dash())
// @ts-expect-error arena sends are internal
game.local(new Rest())
// @ts-expect-error the player supplies the layout
Scene.define({ name: "Extra", clock: Tick.fixed(30), players: Pilot, input: Input.empty })
// @ts-expect-error the arena supplies the clock
Scene.define({ name: "Extra", players: Pilot })
const Other = Player.define({ name: "Other", model: Schema.Int, input: Input.empty })
const Empty = Scene.define({ name: "Empty", clock: Tick.fixed(30), players: Other })
Empty.logic({ players: Scene.player(Other.logic({ init: () => 0 }), { props: () => ({}) }) })
// @ts-expect-error different definition
Empty.logic({ players: Scene.player(logic, { props: () => ({ speed: 1 }) }) })
// @ts-expect-error must supply the declared behavior
Empty.logic({})
