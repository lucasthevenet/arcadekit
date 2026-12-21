import { Event, Input, Message, Player, Scene, Tick } from "arcadekit"
import { Phase, System } from "arcadekit/ecs"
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
  children: ({ props }) => ({
    pilot: Scene.child(logic, {
      props,
      onEmit: {
        Dashed: ({ distance }) => distance > 0 ? new Score({ slot: 0 }) : undefined,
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
    Dash($) {
      const sender: Player.Id = $.player.member
      // @ts-expect-error a raw seat label is not a member ID
      $.inputOf("0")
      // @ts-expect-error slots are not member IDs
      $.inputOf($.player.slot)
      // @ts-expect-error a sample only exposes declared controls
      $.inputOf(sender).fire
      // @ts-expect-error samples are immutable
      $.inputOf(sender).x = 0
      return $.set($.inputOf(sender).x)
    },
    Score($, { slot }) {
      const speed: number = $.inputOf($.players[slot]?.member).x
      // @ts-expect-error slots only expose membership and controls
      $.players[slot]!.model
      // @ts-expect-error child state is only available on committed snapshots
      $.children.pilot.get()
      // @ts-expect-error update plans cannot send to child scenes
      $.set(speed).children.pilot.send(new Rest())
      return $.set(speed)
    }
  }
})
game.local(new Dash())
const state = game.initial({ speed: 1 })
const speed: number | undefined = state.children.pilot.model
void speed
// @ts-expect-error child state is immutable
state.children.pilot.model = 1
const props = { speed: 1 }
// @ts-expect-error child props are required
Scene.child(logic, {})
// @ts-expect-error a map must cover all child events
Scene.child(logic, { props, onEmit: { Dashed: () => undefined } })
const extra = { Dashed: () => undefined, Tired: () => undefined, Typo: () => undefined }
// @ts-expect-error the child never emits Typo
Scene.child(logic, { props, onEmit: extra })
// @ts-expect-error child reactions must be synchronous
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
  update: { Score: $ => $.model, Pause: $ => $.model }
})
// @ts-expect-error child messages are internal
game.local(new Rest())
// @ts-expect-error a scene does not install separate player behavior
Scene.define({ name: "Extra", clock: Tick.fixed(30), players: Pilot })
const other = Scene.define({ name: "Other" }).logic({})
// @ts-expect-error there are no events to handle
Scene.child(other, { onEmit: {} })
// @ts-expect-error child selection has one declaration
Scene.define({ name: "Bad", mounts: () => ({ other: Scene.child(other, { props: {} }) }) })

Scene.define({
  name: "Different", input: Pilot.spec.input, children: () => ({ plain: Scene.child(other, {}) })
}).logic({})

// @ts-expect-error only single named children can be declared
Scene.childMany(logic, { keys: ["north", "south"] })
// @ts-expect-error a child accepts one key
Scene.child(logic, { props, keys: ["north"] })
// @ts-expect-error input belongs to the scene or host
Scene.child(logic, { props, input: () => ({ x: 1 }) })
// @ts-expect-error onEmit receives the declared event alone
Scene.child(logic, { props, onEmit: (_event: Scene.Fact<typeof Pilot.spec>, _key: string) => undefined })

const Car = Scene.define({
  name: "Car", input: Pilot.spec.input, model: Schema.Struct({ driver: Schema.NullOr(Player.Id) }),
  messages: [Player.RosterChanged]
}).logic({
  init($) {
    // @ts-expect-error initialization has no input frame
    $.inputOf(null)
    return { driver: $.roster.members[0] ?? null }
  },
  update: {
    RosterChanged: ($, { changes }) => $.set({ driver: changes[0].current.member })
  },
  step($) {
    const speed: number = $.inputOf($.model.driver).x
    return speed === 0 ? { driver: null } : $.model
  }
})
// @ts-expect-error regular strings cannot be used as stored player IDs
const driver: Scene.Model<typeof Car.spec>["driver"] = "left"
void driver

System.define("Steer", { phase: Phase.motion, input: Pilot.spec.input }).make($ => {
  const speed: number = $.inputOf($.players[0]?.member).x
  // @ts-expect-error a system can only read its declared controls
  $.inputOf(null).boost
  void speed
})
System.define("NoControls", { phase: Phase.motion }).make($ => {
  // @ts-expect-error a system that declares no input gets an empty sample
  $.inputOf(null).x
})
