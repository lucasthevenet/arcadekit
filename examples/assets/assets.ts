/**
 * Coral Loop: one asset bundle feeding a simulation and the view that draws it.
 *
 * A commit is synchronous, so a simulation scene never waits for a loader. The garage is a local scene: it acquires
 * the course, then selects the sprint and hands the course over as props. The car texture is the view's business,
 * not the model's, so the canvas panel declares it with `withAssets` and the surface holds that lease.
 */
import { Effect, Schema } from "effect"
import { Actions, Message, Scene, Session } from "arcadekit"
import { Asset, Manifest } from "arcadekit/assets"

export const Course = Schema.Struct({
  name: Schema.String, start: Schema.Int, finish: Schema.Int, speed: Schema.Int
})

// Inline sources keep the example runnable offline. A deployed game can use HTTPS URLs.
const track = JSON.stringify({ name: "Coral Loop", start: 12, speed: 2, finish: 420 })
const car = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABgAAAAQCAYAAAAMJL+VAAABRUlEQVR4AaySu0oDQRSGz45E3CZFCFhoYUAsbBTMM9iK4DN4bX2HNLZqqYWNoIWtz7AWNilEiIUWQrAIwgopRr7AWWYmAxPILnx7bv+cf9ldI861tLJjYzgSL41p6bkiz4BBZ7MrCnUK1RJjWoMjxIZ19Mxod22yxxZHtnzqSr8nFdTALAYz1b+uDid7wlv1isaXQ4mR7xXS6rWmoA96hsU8bPn+ILYcWGqoDChicOi7+SYKmp+7Q2EReYqkQWpBOB+fngto3zNonLUlRIVuPPldEKAX6rVmBp4BjbrxDPSDuTFl6GrdXM95BtqcJzauLgR0R9Kg+fwhy6ONCg7eH1/L7fY+aZKkQfib6u9KH1wHHiZfP5As72TaNzQpFm8eM/Ktz7Yo1MAsBjPVEtkTYv6+XjIIB3XVU69o0C9EmcVEtcSY/h8AAP//tl5GhAAAAAZJREFUAwBL8dkdfY2/OgAAAABJRU5ErkJggg=="

export const Art = Asset.bundle("coral", {
  course: Asset.json("data:application/json," + encodeURIComponent(track), Course, {
    sha256: "2547936b595c2d174174e2930d33eefebaf2a13aa48b196448824dca6115b9fd"
  }),
  car: Asset.texture(car)
})

export const manifest = Manifest.version("1", Art)

/** Sending the car back to the start line is a press, so the sprint reads it as an action, not a DOM event. */
export const Pad = Actions.actions("sprint", {
  restart: Actions.button([Actions.key("Space"), Actions.press()])
})

export class Restart extends Message.player("Restart") {}

export const Sprint = Scene.simulation({
  name: "Sprint",
  messages: [Restart],
  input: { restart: Pad.restart },
  props: Schema.Struct({ course: Course }),
  model: Schema.Struct({ x: Schema.Int })
})

export const SprintLogic = Sprint.logic({
  init: $ => ({ x: $.props.course.start }),
  update: { Restart: $ => $.set({ x: $.props.course.start }) },
  press: { restart: $ => $.set({ x: $.props.course.start }) },
  step: $ => {
    const { finish, speed } = $.props.course
    return $.evolve({ x: x => Math.min(finish, x + speed) })
  }
})

/** The garage sends itself one of these once the course is in hand, or once the store has given up on it. */
class Ready extends Message.make("Ready", { input: { course: Course } }) {}
class Failed extends Message.make("Failed", { input: { stage: Schema.String } }) {}

export const Garage = Scene.local({
  name: "Garage",
  messages: [Ready, Failed],
  model: Schema.Struct({
    asked: Schema.Boolean, course: Schema.UndefinedOr(Course), failure: Schema.UndefinedOr(Schema.String)
  })
})

export const GarageLogic = Garage.logic({
  init: () => ({ asked: false, course: undefined, failure: undefined }),
  update: {
    Ready: ($, { course }) => $.evolve({ course }),
    Failed: ($, { stage }) => $.evolve({ failure: stage })
  },
  // `$.run` waits outside the tick, and its result comes back as this scene's own message on a later frame. A local
  // scene's effect may not fail, so a load that fails becomes a message the view can show instead.
  step: $ =>
    $.model.asked ? $ : $.evolve({ asked: true }).run(
      Asset.acquire(Art.course).pipe(
        Effect.map(course => new Ready({ course })),
        Effect.catch(error => Effect.succeed(new Failed({ stage: error.stage })))
      )
    ),
  children: ({ model }) => ({
    sprint: model.course !== undefined && Session.local(SprintLogic, { props: { course: model.course } })
  })
})
