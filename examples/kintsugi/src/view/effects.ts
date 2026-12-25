import { other } from "../fight/bout.ts"
import { freezes, type Impact } from "../fight/model.ts"
import { stormClock, stormy, strikes } from "../game/storm.ts"
import type { Bolt, Body, Drop, Finish, Light, Ribbon, Shock, Sparks } from "../render/shot.ts"
import { clamp, scale, smooth, type V3 } from "../rig/math.ts"
import { partIndex } from "../rig/parts.ts"
import type { Puppet } from "../rig/puppet.ts"
import { aftermath, longest } from "./fx/aftermath.ts"
import { createAuras } from "./fx/auras.ts"
import { strike } from "./fx/blows.ts"
import { Emitter } from "./fx/emitter.ts"
import { createStrokes } from "./fx/strokes.ts"
import { createThrown } from "./fx/thrown.ts"
import { createWading } from "./fx/wading.ts"
import type { Moment } from "../rig/moment.ts"

interface Effects {
  readonly lights: readonly Light[]
  readonly drops: readonly Drop[]
  readonly finish: Finish
  /** 0..1, how hard the camera shakes. */
  readonly shake: number
  /** 0..1, how far the blow that broke a fighter still whitens the light of the stage. */
  readonly struck: number
  /** 0..1, the black bars this part of the match asks for. */
  readonly bars: number
  readonly sparks: Sparks
  readonly ribbons: readonly Ribbon[]
  readonly bolts: readonly Bolt[]
}

/** How much a player wants of what some people cannot stand. 1 is all of it, 0 is none. */
export interface Comfort {
  readonly shake?: number
  readonly flashes?: number
}

/**
 * Seconds between two flashes of the whole picture, so there are never more than three in one second. Lightning is one
 * of them, and it comes when it comes: the blows just before and after it do without.
 */
const flashGap = 0.4
const printGap = 2.2
/** What a blow without a flash may still do: glow as a jab does, and flare no wider than this, in metres. */
const faint = { glow: 15, flare: 0.75 } as const
/** The renderer has room for twelve, and the stage uses up to seven at night. */
const mostLights = 5

interface Seen {
  readonly tick: number
  /** Seconds on the clock of the film when it landed. That clock goes on in a pause, or a flash could stay on the screen. */
  readonly born: number
  readonly flash: boolean
  readonly print: boolean
}

/** The bars that turn the picture into cinema while nobody is in control. */
function barsOf({ duel, alpha }: Moment) {
  const tick = duel.phaseTick + alpha
  switch (duel.phase) {
    case "enter":
      return 1 - smooth(170, 205, tick)
    case "broken":
      return smooth(24, 60, tick)
    case "whole":
      return 1 - smooth(160, 195, tick)
    case "over":
      return 1
    case "ready":
    case "fight":
      return 0
    default: {
      const missing: never = duel.phase
      return missing
    }
  }
}
/** A short blink of the eye between the end of a round and the mending, when the light of the stage changes. */
function fadeOf({ duel, alpha }: Moment) {
  const tick = duel.phaseTick + alpha
  if (duel.phase === "broken") return 1 - smooth(244, 258, tick)
  return duel.phase === "whole" || duel.phase === "over" ? smooth(0, 16, tick) : 1
}

/** A light of the same colour that is no brighter than this. */
const dimmed = (light: V3, most: number) => scale(light, Math.min(1, most / Math.max(...light, 1e-6)))

/** Everything that flashes, splashes and flies. It reads the impacts in the model and remembers which it has shown. */
export function createEffects() {
  const out = new Emitter()
  const strokes = createStrokes()
  const thrown = createThrown(out)
  const auras = createAuras(out)
  const wading = createWading(out)
  // A rollback may take an impact back and give its number to another one, so the number alone does not name it.
  const nameOf = ({ id, tick, kind }: Impact) => `${id}:${tick}:${kind}`
  const shown = new Map<string, Seen>()
  /** Seconds at the last flash. A film may follow another one that ended on a flash, so its beginning counts as one. */
  let flashed: number | undefined
  let printed = -Infinity
  let shaken = 0

  return (
    moment: Moment, bodies: readonly [Body, Body], puppets: readonly [Puppet, Puppet], comfort: Comfort = {}
  ): Effects => {
    const { duel, alpha, seconds, step } = moment
    const { shake: shaking = 1, flashes = 1 } = comfort
    flashed ??= seconds
    out.tick(seconds)
    const storm = stormClock(duel, alpha)
    const calm = duel.round < stormy || !strikes(storm - flashGap, storm + flashGap)
    const lights: Light[] = []
    const drops: Drop[] = []
    const shocks: Shock[] = []
    let shake = 0
    let split = 0
    let flash = 0
    let struck = 0
    let print: Finish["print"]
    /** The last blow and the break come on one tick and are one flash. */
    let joins = false
    for (const [name, { tick }] of shown) if (tick < duel.tick - 600) shown.delete(name)

    for (const impact of duel.impacts) {
      const name = nameOf(impact)
      let seen = shown.get(name)
      let age = seen ? (seconds - seen.born) * 60 : Math.max(0, duel.tick - impact.tick - 1 + alpha)
      if (age > longest) continue
      const free = joins || calm && seconds - flashed > flashGap
      if (!seen && impact.kind === "break" && age < freezes.broken) {
        // A knockout waits for its flash. The body hangs in the air that long and is still whole.
        if (!free || step === 0) continue
        age = 0
      }
      // The model does not know how a fighter kneels or leans.
      const heart = bodies[impact.by].frames[partIndex.chest!]!.at
      const within = impact.kind === "mend" || impact.kind === "art"
      const at: V3 = within ? [heart[0], heart[1], heart[2] + 0.12] : [impact.x, impact.y, 0.12]
      const author = duel.fighters[impact.by].look
      const after = aftermath(impact, author, at, age)
      if (!seen) {
        const victim = duel.fighters[other(impact.by)]
        const wound = Math.max(0, ...victim.wounds.filter(w => Math.abs(w.at - impact.tick) < 2).map(w => w.size))
        seen = {
          tick: impact.tick, born: seconds - age / 60, flash: free && after.flash > 0.15,
          print: free && after.print !== undefined && (joins || seconds - printed > printGap)
        }
        if (seen.flash || seen.print) {
          joins = true
          flashed = seconds
        }
        if (seen.print) printed = seconds
        shown.set(name, seen)
        out.now = seconds - age / 60
        strike(out, {
          kind: impact.kind, at, toward: impact.toward, strength: impact.strength, victim: victim.look,
          author, wound, flare: flashes === 0 ? 0 : seen.flash ? Infinity : faint.flare
        })
        out.now = seconds
        if (age < 4) drops.push(...plunge(impact))
      }
      const light = scale(dimmed(after.light, seen.flash ? Infinity : faint.glow), flashes)
      if (light[0] + light[1] + light[2] > 0.3) {
        lights.push({ at: [at[0], at[1], 0.42], radius: after.radius, color: light })
      }
      shocks.push(...after.shocks)
      shake = Math.max(shake, after.shake)
      split = Math.max(split, after.split)
      if (seen.flash) struck = Math.max(struck, after.struck * flashes)
      if (seen.print && after.print && flashes > 0.5) print = { ...after.print, at }
      else if (seen.flash && !(seen.print && flashes > 0.5)) flash = Math.max(flash, after.flash * flashes)
    }

    // The camera holds still in a pause, even if it was shaking.
    if (step > 0) shaken = clamp(shake) * shaking
    const flying = thrown(moment)
    const aura = auras(moment, bodies)
    drops.push(...flying.drops, ...aura.drops, ...wading(moment, bodies))
    const brightest = [...lights, ...flying.lights, ...aura.lights].sort((a, b) => power(b) - power(a))
    return {
      lights: brightest.slice(0, mostLights), drops, shake: shaken, struck, bars: barsOf(moment),
      sparks: out, ribbons: strokes(moment, puppets), bolts: flying.bolts,
      finish: {
        exposure: duel.round < stormy ? 1 : 1.14, bloom: 0.09, vignette: 0.55, grain: 0.02, shift: 0.004 + split * 0.05,
        fade: fadeOf(moment),
        flash: [flash * 0.95, flash * 0.62, flash * 0.3], veil: aura.veil * 0.72,
        shocks: shocks.sort((a, b) => b.push - a.push).slice(0, 4), ...(print ? { print } : {})
      }
    }
  }
}
const power = ({ color }: Light) => color[0] + color[1] + color[2]

/** The lake feels the heavy ones. */
function plunge({ kind, x, y, toward, strength }: Impact): Drop[] {
  switch (kind) {
    case "hit":
      return [{ x, z: 0, radius: 0.35, push: -0.004 }]
    case "heavy": {
      const slam = strength > 2 && y < 0.9
      return [{ x: x + toward * 0.3, z: 0, radius: 0.45, push: slam ? -0.05 : -0.008 - strength * 0.004 }]
    }
    case "art":
      return [{ x, z: 0, radius: 0.7, push: -0.04 }]
    case "break":
      return [{ x, z: 0, radius: 0.9, push: -0.07 }, { x: x + toward * 0.5, z: 0.2, radius: 0.35, push: 0.05 }]
    case "shot":
    case "burst":
    case "land":
      return [{ x, z: 0, radius: 0.24, push: -0.016 - strength * 0.01 }]
    case "dash":
      return [{ x, z: 0, radius: 0.26, push: -0.016 }]
    case "parry":
    case "clash":
      return [{ x, z: 0, radius: 0.6, push: -0.010 }]
    case "block":
    case "throw":
    case "mend":
      return []
    default: {
      const missing: never = kind
      return missing
    }
  }
}
