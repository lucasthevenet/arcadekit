import { mark } from "../fight/model.ts"
import type { Limb } from "../fight/moves.ts"
import type { Body } from "../render/shot.ts"
import type { Moment } from "../view/moment.ts"
import { shift, type Cue } from "./acts.ts"
import { createBlend } from "./blend.ts"
import { casts, type Cast } from "./casts.ts"
import { createCords } from "./cords.ts"
import { gather, whole } from "./gather.ts"
import { add, clamp, mix, place, scale, sub, type Frame, type V3 } from "./math.ts"
import { partIndex } from "./parts.ts"
import { glow, haste, roleOf, struck } from "./roles.ts"
import { createShatter, settled, type Shatter } from "./shatter.ts"
import { ground, solve, stand, tips } from "./skeleton.ts"
import { createSkirt } from "./skirt.ts"
import { held, striking } from "./strikes.ts"
import { windAt } from "./wind.ts"
import { cracks } from "./wounds.ts"

/** Turns the state of one fighter into a posed body. It keeps the momentum of skirts, cords and loose pieces. */
export interface Puppet {
  update(moment: Moment): Body
  /** Where a part of the body is now, for trails, splashes and lights. */
  limb(limb: Limb): V3
  /** The limb that leads the attack right now. During an Art it changes with every blow. */
  readonly striking: Limb | undefined
}

function reach(frames: readonly Frame[], limb: Limb, open: { readonly L: boolean; readonly R: boolean }): V3 {
  const at = (name: string, p: V3) => place(frames[partIndex[name]!]!, p)
  switch (limb) {
    case "handL": return at("fistL", open.L ? tips.palm : tips.fist)
    case "handR": return at("fistR", open.R ? tips.palm : tips.fist)
    case "footL": return at("footL", tips.foot)
    case "footR": return at("footR", tips.foot)
    case "head": return at("head", tips.head)
    case "both": return scale(add(reach(frames, "handL", open), reach(frames, "handR", open)), 0.5)
    default: return limb satisfies never
  }
}

const dress = (look: 0 | 1) => ({ look, skirt: createSkirt(look), cords: createCords(look) })

export function createPuppet(seat: 0 | 1): Puppet {
  let frames: Frame[] = []
  let palms = { L: false, R: false }
  let leading: Limb | undefined
  const blend = createBlend()
  let wear: ReturnType<typeof dress> | undefined
  let seen = { tick: -1, turn: -1, frame: 0, from: 0 }
  let playing = ""
  let facing: 1 | -1 = 1
  let clock: number | undefined
  let root: V3 | undefined
  let fallen: { readonly pieces: Shatter; last: number } | undefined

  /** Break the body where the blow has thrown it. It depends on the state alone, so a replay breaks the same way. */
  function shatter(cast: Cast, cue: Cue, moment: Moment) {
    const { fighter } = cue
    const blow = moment.duel.impacts.findLast(impact => impact.kind === "break" && impact.by !== seat)
    if (fallen) return fallen
    const { x, y } = moment.at[seat]
    const pose = cast.acts.broken({ ...cue, t: 0 })
    const body = stand(solve(cast.build, pose, ground - y), x, y, 0, fighter.facing)
    const pieces = createShatter(body, cast.boxes, {
      toward: blow?.toward ?? (fighter.facing === 1 ? -1 : 1), speed: [fighter.vx * 60, fighter.vy * 60, 0],
      // `whole` is the turn after `broken`.
      seed: (fighter.action === "broken" ? fighter.turn : fighter.turn - 1) * 7 + seat
    })
    return fallen = { pieces, last: settled }
  }

  return {
    get striking() {
      return leading
    },
    limb: limb => reach(frames, limb, palms),
    update(moment) {
      const { duel, at, alpha, seconds } = moment
      const fighter = duel.fighters[seat]
      const other = duel.fighters[1 - seat]!
      const { x, y } = at[seat]
      const cast = casts[fighter.look]
      const role = roleOf(fighter)

      if (duel.tick !== seen.tick) {
        const same = fighter.turn === seen.turn
        const from = same ? clamp(seen.frame, fighter.frame - 1, fighter.frame) : Math.max(0, fighter.frame - 1)
        seen = { tick: duel.tick, turn: fighter.turn, frame: fighter.frame, from }
      }
      const t = mix(seen.from, fighter.frame, alpha)
      const now = (duel.tick + alpha) / 60
      const step = clamp(now - (clock ?? now), 0, 0.1)
      // A match that starts again has nothing to do with the last one.
      if (clock !== undefined && now < clock - 1) blend.forget()
      clock = now

      const cue: Cue = {
        t, left: fighter.stun > 0 ? fighter.frame + fighter.stun - t : 0, fighter, other,
        away: (at[1 - seat]!.x - x) * fighter.facing, above: at[1 - seat]!.y - y, y
      }
      const goal = cast.acts[role](cue)
      const act = `${fighter.turn}:${role}:${role === "walk" ? Math.sign(fighter.vx * fighter.facing) : 0}`
      if (act !== playing || facing !== fighter.facing) {
        if (facing !== fighter.facing) blend.turnAround()
        blend.leave(goal)
        playing = act
        facing = fighter.facing
      }
      leading = striking(fighter, t)
      const floor = ground - y
      let pose = blend.settle(goal, step, haste(role))
      if (leading) {
        pose = held(cast.build, pose, leading, fighter, other, cue.away, t, floor, (body, limb, { openL, openR }) =>
          reach(body, limb, { L: openL, R: openR }))
      }
      if (duel.freeze > 0 && struck(role, fighter)) {
        const shake = Math.cos(Math.PI * (duel.tick + alpha)) * 0.016 * Math.min(1, duel.freeze / 6)
        pose = shift(pose, shake, 0)
      }
      palms = { L: pose.openL, R: pose.openR }

      const loose = role === "broken" || role === "whole" && t < whole
      if (role !== "broken" && role !== "whole") fallen = undefined
      // While the last blow hangs in the air the body is still whole, and is thrown into the pose it breaks from.
      if (role === "broken" && t > 0) {
        const wreck = shatter(cast, cue, moment)
        wreck.last = t
        frames = wreck.pieces.at(t)
      } else {
        const home = role === "whole" && fighter.vx !== 0 ? (seat === 0 ? -mark : mark) : x
        const way = role === "whole" ? seat === 0 ? 1 : -1 : fighter.facing
        frames = stand(solve(cast.build, pose, floor), home, y, 0, way)
        if (role === "whole") {
          const { pieces, last } = shatter(cast, cue, moment)
          frames = gather(pieces.at(last), frames, home, fighter.turn * 7 + seat, t)
        }
      }

      if (wear?.look !== fighter.look) wear = dress(fighter.look)
      const { skirt, cords } = wear
      const hips = frames[partIndex.pelvis!]!.at
      const moved = root ? sub(hips, root) : ([0, 0, 0] as const)
      if (Math.hypot(...moved) > 0.35 + 24 * step) {
        skirt.carry(moved)
        cords.carry(moved)
      }
      root = hips
      const wind = windAt(duel.round, seconds, x)
      // While the blow hangs in the air the silk goes on, slowly.
      const flow = duel.freeze > 0 ? step * 0.35 : step
      if (loose) skirt.reset()
      else skirt.update(frames, flow, wind)
      cords.update(frames, flow, wind)

      return {
        look: fighter.look, frames, palms, heat: glow(fighter, role, t),
        wounds: cracks(fighter, cast.boxes, duel.tick + alpha), cords: cords.draw()
      }
    }
  }
}
