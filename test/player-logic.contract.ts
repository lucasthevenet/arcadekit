import { Event, Input, Message, Scene, Tick } from "arcadekit"
import { Schema } from "effect"

class Dash extends Message.player("Dash") {}
class Rest extends Message.make("Rest") {}
class Score extends Message.make("Score", { input: { slot: Schema.Int } }) {}
class Dashed extends Event.make("Dashed", { distance: Schema.Int }) {}
class Tired extends Event.make("Tired") {}
const Pilot = Scene.define({
  name: "Pilot", props: Schema.Struct({ speed: Schema.Number }), input: Input.layout({ x: Input.axis() }),
  model: Schema.Int, messages: [Dash, Rest], events: [Dashed, Tired]
})
const logic = Pilot.logic({
  init: $ => $.props.speed,
  update: { Dash: $ => $.emit(new Dashed({ distance: 1 })), Rest: () => 0 }
})
const Arena = Scene.define({
  name: "Arena", clock: Tick.fixed(30), input: Pilot.spec.input, messages: [Score, Dash],
  props: Schema.Struct({ speed: Schema.Number }), model: Schema.Int,
  children: ({ props, roster }) => ({
    pilots: Scene.childMany(logic, {
      keys: roster.members,
      props: id => ({ speed: props.speed + roster.get(id)!.slot }),
      input: (frame, id) => frame.inputOf(id),
      onEmit: {
        Dashed: ({ distance }, id) => distance > 0 ? new Score({ slot: roster.get(id)!.slot }) : undefined,
        Tired(event) {
          // @ts-expect-error only Dashed carries distance
          event.distance
          return undefined
        }
      }
    })
  })
})
const game = Arena.logic({
  init: () => 0,
  update: {
    Dash: $ => $.children.pilots.send($.player.member, new Rest()),
    Score($, { slot }) {
      const speed: number = $.players[slot]?.input.x ?? 0
      const prev: number = $.children.pilots.get(String(slot)) ?? 0
      // @ts-expect-error slots are separate from scene identity
      $.players[slot]!.model
      // @ts-expect-error a child send cannot impersonate a player
      $.children.pilots.send("1", new Dash())
      // @ts-expect-error keys are string ids
      $.children.pilots.send(slot, new Rest())
      return $.set(prev + speed).children.pilots.send(String(slot), new Rest())
    }
  }
})
game.local(new Dash())
const state = game.initial({ speed: 1 })
const speed: number | undefined = state.children.pilots["0"]?.model
void speed
// @ts-expect-error child state is immutable
state.children.pilots["0"]!.model = 1
const props = { speed: 1 }
// @ts-expect-error child props are required
Scene.child(logic, {})
// @ts-expect-error a map must cover all child events
Scene.child(logic, { props, onEmit: { Dashed: () => undefined } })
const extra = { Dashed: () => undefined, Tired: () => undefined, Typo: () => undefined }
// @ts-expect-error the player never emits Typo
Scene.child(logic, { props, onEmit: extra })
// @ts-expect-error player reactions must be synchronous
Scene.child(logic, { props, onEmit: async () => undefined })
const impersonate = Scene.child(logic, { props, onEmit: () => new Dash() })
// @ts-expect-error a child event cannot submit a player message
Scene.define({ name: "Bad", input: Pilot.spec.input, messages: [Dash], children: () => ({ impersonate }) })
class Pause extends Message.make("Pause") {}
const multiple = Scene.child(logic, {
  props, onEmit: { Dashed: () => new Score({ slot: 0 }), Tired: () => new Pause() }
})
// @ts-expect-error the arena must declare Pause as well as Score
Scene.define({ name: "Bad", input: Pilot.spec.input, messages: [Score], children: () => ({ multiple }) })
Scene.define({
  name: "Race", input: Pilot.spec.input, messages: [Score, Pause], children: () => ({ multiple })
}).logic({
  update: { Score: $ => $.model, Pause: $ => $.children.multiple.send(new Rest()) }
})
// @ts-expect-error child messages are internal
game.local(new Rest())
// @ts-expect-error use keyed children instead of installing player behavior
Scene.define({ name: "Extra", clock: Tick.fixed(30), players: Pilot })
const other = Scene.define({ name: "Other" }).logic({})
// @ts-expect-error there are no events to handle
Scene.child(other, { onEmit: {} })
// @ts-expect-error a host mount cannot run in a deterministic simulation
Scene.define({ name: "Bad", children: () => ({ other: Scene.hosted(other, { props: {} }) }) })

Scene.define({
  name: "Different", input: Pilot.spec.input, children: () => ({ plain: Scene.child(other, {}) })
}).logic({})

Scene.define({
  name: "Literal", messages: [Rest],
  children: () => ({ pads: Scene.childMany(logic, { keys: ["north", "south"], props: () => props }) })
}).logic({
  update: {
    Rest($) {
      // @ts-expect-error literal keys constrain the available targets
      $.children.pads.send("unknown", new Rest())
      return $.children.pads.send("north", new Rest())
    }
  }
})
