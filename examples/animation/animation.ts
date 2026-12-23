import { Schema } from "effect"
import { Event, Input, Message, Scene, Session, Tick } from "arcadekit"
import { Animation } from "arcadekit/animation"

export const sheet = Animation.sheet({ width: 160, height: 240, columns: 4, rows: 2 })
export const Pip = Animation.define({
  name: "Pip", initial: "Wait", sheet,
  clips: {
    Wait: { frames: [0, 1, 0, { frame: 2, ticks: 3 }], ticks: 12, on: { Flap: { to: "Leap", blend: 2 } } },
    Leap: { frames: [3, 4, 5, 6, 5, 4, 7], ticks: 3, next: { to: "Wait", blend: 2 },
      markers: [{ tick: 10, name: "Catch" }] }
  }
})
class Jumped extends Event.make("Jumped", { signal: Pip.signal }) {}
class Delivered extends Event.make("Delivered", { marker: Pip.marker }) {}
class Busy extends Event.make("Busy") {}
class Landed extends Event.make("Landed") {}
export class Jump extends Message.player("Jump") {}
export const flight = 72
export const deliveries = 5
export const end = flight * deliveries
export const inReach = (tick: number) => Math.abs(tick % flight - 36) <= 7
/** The rate the host ticks the ledge at. */
export const clock = Tick.fixed(30)
export const Post = Scene.simulation({
  name: "PuffinPost", messages: [Jump], events: [Jumped, Busy, Delivered, Landed],
  model: Schema.Struct({ pip: Pip.schema, score: Schema.Int, last: Schema.Int }),
  shares: ({ model }) => model.score
})
export const PostLogic = Post.logic({
  init: () => ({ pip: Pip.initial(), score: 0, last: -1 }),
  update: {
    Jump: $ => $.model.pip.clip === "Leap" || $.tick > end
      ? $.emit(new Busy())
      : $.evolve({ pip: pip => Pip.send(pip, "Flap") }).emit(new Jumped({ signal: "Flap" }))
  },
  step($) {
    const { state, markers } = Pip.step($.model.pip)
    const delivered = $.tick <= end && inReach($.tick) ? markers.map(marker => new Delivered({ marker })) : []
    if ($.tick === end) return $.evolve({ pip: state }).emit(new Landed())
    if (!delivered.length) return $.evolve({ pip: state })
    // `emit` takes one event, so a tick that passes several markers chains one call for each.
    return delivered.reduce<ReturnType<typeof $.emit>>(
      (next, event) => next.emit(event),
      $.evolve({ pip: state, score: n => n + delivered.length, last: $.tick })
    )
  }
})

/** One control for the whole page: it starts a run, flaps during it and starts the next one after it. */
export const Wings = Input.actions("wings", { flap: Input.button([Input.key("Space")]) })
export class Act extends Message.make("Act") {}

const round = Schema.Struct({ run: Schema.Int, flying: Schema.Boolean })
export const Ledge = Scene.local({ name: "Ledge", model: round, messages: [Act], input: Wings })

const begin = (m: typeof round.Type) => ({ run: m.run + 1, flying: true })

export const LedgeLogic = Ledge.logic({
  uses: [Scene.optional(Post)],
  // A session is the whole run, so playing again opens a new one.
  children: ({ model }) => ({ post: Session.local(PostLogic, { key: String(model.run), frozen: !model.flying }) }),
  init: () => ({ run: 0, flying: false }),
  on: { PuffinPost: { Landed: $ => $.evolve({ flying: false }) } },
  update: { Act: $ => $.model.flying ? $.send(Post, new Jump()) : $.set(begin($.model)) },
  press: { flap: $ => $.model.flying ? $.send(Post, new Jump()) : $.set(begin($.model)) }
})
