import { Schema } from "effect"
import { Scene } from "arcadekit"
import { Scalar } from "arcadekit/math"

/**
 * A plugin on the scene kernel is a module: a scene with its own model, world and actions, and whatever it needs
 * from the scenes around it. There is no plugin API here, because a tree already selects scenes, `uses` already
 * declares what a scene depends on, and a checkpoint already describes the tree it came from.
 */
export const Weather = Scene.simulation({
  name: "Weather",
  props: Schema.Struct({ strength: Schema.Finite }),
  model: Schema.Struct({ wind: Schema.Finite }),
  shares: ({ model }) => model.wind
})
export const WeatherLogic = Weather.logic({
  init: () => ({ wind: 0 }),
  step: $ => $.evolve({ wind: () => $.props.strength * Scalar.sin($.tick / 46) })
})

/** The kite needs weather, which is one line instead of a version range. Without it this scene cannot mount. */
export const Kite = Scene.simulation({
  name: "Kite",
  model: Schema.Struct({ height: Schema.Finite }),
  shares: ({ model }) => model.height
})
export const KiteLogic = Kite.logic({
  uses: [Weather],
  init: () => ({ height: 140 }),
  step: $ => $.evolve({ height: h => h + (155 - h) * .045 - $.get(Weather) })
})

export const Festival = Scene.simulation({
  name: "Festival", props: Schema.Struct({ strength: Schema.Finite })
})

/**
 * One build of the game. The tree names the scenes this build has, so a save made with the kite does not follow
 * from a build without it: the session refuses the checkpoint instead of restoring half of it.
 */
export const festival = (options: { readonly kite: boolean }) => Festival.logic({
  uses: [Weather, Scene.optional(Kite)],
  children: ({ props }) => ({
    weather: Scene.child(WeatherLogic, { props: { strength: props.strength } }),
    kite: options.kite && Scene.child(KiteLogic)
  })
})

/** Built once, because a tree selects a child by the logic it is given. */
export const builds = { full: festival({ kite: true }), bare: festival({ kite: false }) } as const
