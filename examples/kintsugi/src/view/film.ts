import type { Shot } from "../render/shot.ts"
import { clamp } from "../rig/math.ts"
import type { Moment } from "../rig/moment.ts"
import { createPuppet } from "../rig/puppet.ts"
import { createDirector } from "./camera.ts"
import { createEffects, type Comfort } from "./effects.ts"
import { fills, lanterns, setting } from "./stage.ts"

/** Turns moments of the duel into shots for the renderer. One film per match: it remembers what it has shown. */
export function createFilm() {
  const puppets = [createPuppet(0), createPuppet(1)] as const
  const direct = createDirector()
  const effects = createEffects()
  let last: number | undefined
  return {
    shoot(moment: Moment, comfort: Comfort = {}): Shot {
      const { duel, alpha, seconds } = moment
      // The lake and what flies above it do not stop in a pause, as `moment.step` does.
      const step = clamp(seconds - (last ?? seconds), 0, 0.1)
      last = seconds
      const bodies = [puppets[0].update(moment), puppets[1].update(moment)] as const
      const extra = effects(moment, bodies, puppets, comfort)
      const place = setting(duel, seconds, alpha, { lightning: comfort.flashes ?? 1, struck: extra.struck })
      const { camera, cut } = direct(moment, extra.shake)
      return {
        seconds, step, cut, camera: { bars: extra.bars, ...camera },
        mood: place.mood, bodies, props: place.props, lights: [...place.lights, ...extra.lights],
        drops: extra.drops, finish: extra.finish, sparks: extra.sparks, ribbons: extra.ribbons, bolts: extra.bolts,
        lamps: place.mood.stage === 1 ? place.lights.slice(fills, fills + lanterns).map(light => light.at) : []
      }
    }
  }
}
