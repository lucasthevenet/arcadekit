import { Event, Input, Message, Player, Scene, Tick } from "arcadekit"
import { Schema } from "effect"

class Dash extends Message.player("Dash") {}
class Rest extends Message.make("Rest") {}
class Score extends Message.make("Score", { input: { slot: Schema.Int } }) {}
class Dashed extends Event.make("Dashed", { distance: Schema.Int }) {}
class Tired extends Event.make("Tired") {}
const Pilot = Player.define({
  name: "Pilot", props: Schema.Struct({ speed: Schema.Number }), input: Input.layout({ x: Input.axis() }),
  model: Schema.Int, messages: [Dash, Rest], events: [Dashed, Tired]
})
const logic = Pilot.logic({
  init: $ => $.props.speed,
  update: { Dash: $ => $.emit(new Dashed({ distance: 1 })), Rest: () => 0 }
})
const Arena = Scene.define({
  name: "Arena", clock: Tick.fixed(30), players: Pilot, messages: [Score],
  props: Schema.Struct({ speed: Schema.Number }), model: Schema.Int
})
const game = Arena.logic({
  players: Scene.player(logic, {
    props: ({ props }, slot) => ({ speed: props.speed + slot }),
    onEmit: {
      Dashed: ({ distance }, { slot }) => distance > 0 ? new Score({ slot }) : undefined,
      Tired(event) {
        // @ts-expect-error only Dashed carries distance
        event.distance
        return undefined
      }
    }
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
const props = () => ({ speed: 1 })
const pilot = Scene.player(logic, {
  props,
  onEmit(event, source) {
    const active: Player.Active = source
    // @ts-expect-error the source only identifies the active player
    source.model
    return event._tag === "Dashed" && event.distance > 0 ? new Score({ slot: active.slot }) : undefined
  }
})
Arena.logic({ players: pilot, init: () => 0, update: { Score: () => 0 } })
// @ts-expect-error a map must cover all player events
Scene.player(logic, { props, onEmit: { Dashed: () => undefined } })
const extra = { Dashed: () => undefined, Tired: () => undefined, Typo: () => undefined }
// @ts-expect-error the player never emits Typo
Scene.player(logic, { props, onEmit: extra })
// @ts-expect-error player reactions must be synchronous
Scene.player(logic, { props, onEmit: async () => undefined })
const impersonate = Scene.player(logic, { props, onEmit: () => new Dash() })
// @ts-expect-error a player event cannot submit a player message
Arena.logic({ players: impersonate, init: () => 0, update: { Score: () => 0 } })
class Pause extends Message.make("Pause") {}
Scene.player<typeof Pilot.spec, {}, Score>(logic, { props, onEmit: (_, { slot }) => new Score({ slot }) })
// @ts-expect-error respect the explicit arena message type
Scene.player<typeof Pilot.spec, {}, Score>(logic, { props, onEmit: () => new Pause() })
const multiple = Scene.player(logic, {
  props, onEmit: { Dashed: (_, { slot }) => new Score({ slot }), Tired: () => new Pause() }
})
// @ts-expect-error the arena must declare Pause as well as Score
Arena.logic({ players: multiple, init: () => 0, update: { Score: () => 0 } })
Scene.define({ name: "Race", clock: Tick.fixed(30), players: Pilot, messages: [Score, Pause] }).logic({
  players: multiple, update: { Score: $ => $.model, Pause: $ => $.model }
})
// @ts-expect-error arena sends are internal
game.local(new Rest())
// @ts-expect-error the player supplies the layout
Scene.define({ name: "Extra", clock: Tick.fixed(30), players: Pilot, input: Input.empty })
// @ts-expect-error the arena supplies the clock
Scene.define({ name: "Extra", players: Pilot })
const Other = Player.define({ name: "Other", model: Schema.Int, input: Input.empty })
const Empty = Scene.define({ name: "Empty", clock: Tick.fixed(30), players: Other })
Empty.logic({ players: Scene.player(Other.logic({ init: () => 0 }), { props: () => ({}) }) })
// @ts-expect-error there are no events to handle
Scene.player(Other.logic({ init: () => 0 }), { props: () => ({}), onEmit: {} })
// @ts-expect-error different definition
Empty.logic({ players: Scene.player(logic, { props: () => ({ speed: 1 }) }) })
// @ts-expect-error must supply the declared behavior
Empty.logic({})
