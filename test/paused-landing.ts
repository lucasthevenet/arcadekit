import { Effect, Schema } from "effect"
import { Scene } from "arcadekit"
import { landing } from "../examples/landing/landing.ts"
import { Continue, Pause, PauseRun } from "../examples/relay/relay.ts"

export const pausedLanding = Effect.map(landing, ({ scene }) =>
  Scene.define({
    name: "Fall", clock: scene.spec.clock, model: Schema.Boolean, messages: [PauseRun, Continue],
    children: ({ model }) => ({
      world: Scene.child(scene, { props: {}, status: model ? "sleeping" : "active" }),
      menu: model && Scene.child(Pause, { props: {} })
    })
  }).logic({
    init: () => false,
    update: { PauseRun: $ => $.set(true), Continue: $ => $.set(false) }
  }))
