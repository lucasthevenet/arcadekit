import { Schema } from "effect"
import { Message, Event, Scene, Tick } from "arcadekit"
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
export class Jump extends Message.player("Jump") {}
export const flight = 72
export const deliveries = 5
export const end = flight * deliveries
export const inReach = (tick: number) => Math.abs(tick % flight - 36) <= 7
/** The page owns the clock now, so the scene no longer carries one and the host drives it at this rate. */
export const clock = Tick.fixed(30)
export const Post = Scene.simulation({
  name: "PuffinPost", messages: [Jump], events: [Jumped, Busy, Delivered],
  model: Schema.Struct({ pip: Pip.schema, score: Schema.Int, last: Schema.Int })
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
    if (!delivered.length) return $.evolve({ pip: state })
    // `emit` takes one event, so a tick that passes several markers chains one call for each.
    return delivered.reduce<ReturnType<typeof $.emit>>(
      (next, event) => next.emit(event),
      $.evolve({ pip: state, score: n => n + delivered.length, last: $.tick })
    )
  }
})
