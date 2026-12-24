import type { Body, Drop, Finish, Light } from "../render/shot.ts"
import type { Puppet } from "../rig/puppet.ts"
import type { Moment } from "./moment.ts"

export interface Effects {
  readonly lights: readonly Light[]
  readonly drops: readonly Drop[]
  readonly finish: Finish
  /** 0..1, how hard the camera shakes. */
  readonly shake: number
}

/** Everything that flashes, splashes and flies. It reads the impacts in the model and remembers which it has shown. */
export function createEffects() {
  return (_moment: Moment, _bodies: readonly [Body, Body], _puppets: readonly [Puppet, Puppet]): Effects => ({
    lights: [], drops: [], shake: 0,
    finish: { exposure: 1, bloom: 0.09, vignette: 0.55, grain: 0.02, shift: 0.004, fade: 1 }
  })
}
