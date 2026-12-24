import type { Shot } from "../render/shot.ts"
import { createPuppet } from "../rig/puppet.ts"
import { createDirector } from "./camera.ts"
import { createEffects } from "./effects.ts"
import type { Moment } from "./moment.ts"
import { setting } from "./stage.ts"

/** Turns moments of the duel into shots for the renderer. One film per match: it remembers what it has shown. */
export function createFilm() {
  const puppets = [createPuppet(0), createPuppet(1)] as const
  const direct = createDirector()
  const effects = createEffects()
  return {
    puppets,
    shoot(moment: Moment): Shot {
      const bodies = [puppets[0].update(moment), puppets[1].update(moment)] as const
      const place = setting(moment.duel, moment.seconds)
      const extra = effects(moment, bodies, puppets)
      const { camera, cut } = direct(moment, extra.shake)
      return {
        seconds: moment.seconds, step: moment.step, cut, camera, mood: place.mood, bodies, props: place.props,
        lights: [...place.lights, ...extra.lights], drops: extra.drops, finish: extra.finish
      }
    }
  }
}
