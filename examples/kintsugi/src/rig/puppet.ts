import type { Action, Fighter } from "../fight/model.ts"
import { mending, type Limb, type MoveId } from "../fight/moves.ts"
import { mark } from "../fight/model.ts"
import type { Body } from "../render/shot.ts"
import type { Moment } from "../view/moment.ts"
import { shift, type Act, type Cue } from "./acts.ts"
import { createBlend } from "./blend.ts"
import { createCords } from "./cords.ts"
import { gather, joining, whole } from "./gather.ts"
import { add, clamp, mix, place, scale, sub, type Frame, type V3 } from "./math.ts"
import { partIndex, type Boxes } from "./parts.ts"
import { sagiMoves } from "./sagi-moves.ts"
import { sagiShow } from "./sagi-show.ts"
import { sagiStances } from "./sagi-stances.ts"
import { sagiBoxes, sagiBuild } from "./sagi.ts"
import { createShatter, settled, type Shatter } from "./shatter.ts"
import { ground, solve, stand, tips, type Build } from "./skeleton.ts"
import type { Stances } from "./stances.ts"
import { held, striking } from "./strikes.ts"
import { createSkirt } from "./skirt.ts"
import { tetsuMoves } from "./tetsu-moves.ts"
import { tetsuShow } from "./tetsu-show.ts"
import { tetsuStances } from "./tetsu-stances.ts"
import { tetsuBoxes, tetsuBuild } from "./tetsu.ts"
import { cracks } from "./wounds.ts"

/** Turns the state of one fighter into a posed body. It keeps the momentum of skirts, cords and loose pieces. */
export interface Puppet {
  update(moment: Moment): Body
  /** Where a part of the body is now, for trails, splashes and lights. */
  limb(limb: Limb): V3
  /** The limb that leads the attack right now. During an Art it changes with every blow. */
  readonly striking: Limb | undefined
}

interface Cast {
  readonly build: Build
  readonly boxes: Boxes
  readonly acts: Stances & Readonly<Record<MoveId, Act>>
}
const casts: readonly [Cast, Cast] = [
  { build: sagiBuild, boxes: sagiBoxes, acts: { ...sagiStances, ...sagiMoves, ...sagiShow } },
  { build: tetsuBuild, boxes: tetsuBoxes, acts: { ...tetsuStances, ...tetsuMoves, ...tetsuShow } }
]

type Role = Action | "wake"
const roleOf = ({ action, waking }: Fighter): Role => action === "rise" && waking ? "wake" : action

/** Seconds in which half of the way from the last pose is gone. Attacks and hits have to read at once. */
function haste(role: Role): number {
  switch (role) {
    case "hurtHigh": case "hurtLow": case "stagger": case "launched": case "held": case "broken":
      return 0.8 / 60
    case "block": case "crouchBlock": case "parry": case "land": case "jump": case "down":
      return 1.3 / 60
    case "dash": case "backdash": case "art": case "wake":
      return 1.8 / 60
    case "idle": case "walk": case "crouch": case "mend": case "whole":
      return 3.2 / 60
    case "enter": case "victory":
      return 5 / 60
    default:
      role satisfies MoveId
      return 1.2 / 60
  }
}

/** What the wind of each round does to silk, in metres per second. */
const breeze = [1.0, 0.7, 4.2] as const
const windAt = (round: number, seconds: number, x: number): V3 => {
  const force = breeze[(round - 1) % breeze.length]!
  const gust = 0.5 + 0.35 * Math.sin(seconds * 1.7 + x * 1.3) + 0.25 * Math.sin(seconds * 4.3 + x * 2.1)
  return [force * gust, 0.06 * force * Math.sin(seconds * 3.1), 0.25 * force * Math.sin(seconds * 2.3 + 1)]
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

export function createPuppet(seat: 0 | 1): Puppet {
  let frames: Frame[] = []
  let palms = { L: false, R: false }
  let leading: Limb | undefined
  const blend = createBlend()
  let wear: { readonly look: 0 | 1; readonly skirt: ReturnType<typeof createSkirt>; readonly cords: ReturnType<typeof createCords> } | undefined
  let seen = { tick: -1, turn: -1, frame: 0, from: 0 }
  let playing = ""
  let facing: 1 | -1 = 1
  let clock: number | undefined
  let root: V3 | undefined
  let fallen: { readonly key: number; readonly pieces: Shatter; last: number } | undefined

  /** Break the body as it stood when the blow landed. It depends on the state alone, so a replay breaks the same way. */
  function shatter(cast: Cast, cue: Cue, moment: Moment) {
    const { fighter } = cue
    const blow = moment.duel.impacts.findLast(impact => impact.kind === "break" && impact.by !== seat)
    // `whole` is the turn after `broken`, and belongs to the next round already.
    const key = fighter.action === "broken" ? fighter.turn : fighter.turn - 1
    if (fallen?.key === key) return fallen
    const { x, y } = moment.at[seat]
    const pose = cast.acts.broken({ ...cue, t: 0 })
    const body = stand(solve(cast.build, pose, ground - y), x, y, 0, fighter.facing)
    const pieces = createShatter(body, cast.boxes, {
      toward: blow?.toward ?? (fighter.facing === 1 ? -1 : 1), speed: [fighter.vx * 60, fighter.vy * 60, 0],
      seed: key * 7 + seat
    })
    fallen = { key, pieces, last: settled }
    return fallen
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

      if (wear?.look !== fighter.look) wear = { look: fighter.look, skirt: createSkirt(fighter.look), cords: createCords(fighter.look) }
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
        look: fighter.look, frames, palms, heat: glow(fighter, role, t), wounds: cracks(fighter, cast.boxes, duel.tick + alpha),
        cords: cords.draw()
      }
    }
  }
}

/** Shaken by the blow that has just landed. */
const struck = (role: Role, { stun, frame }: Fighter) =>
  role === "hurtHigh" || role === "hurtLow" || role === "stagger" || role === "broken" && frame === 0 ||
  (role === "block" || role === "crouchBlock") && stun > 0 || role === "launched" && frame < 2

/** How much of the gold inside shines through the glaze. Black lacquer shows a tenth as a deep amber. */
function glow({ seams, stun }: Fighter, role: Role, t: number): number {
  const calm = seams * 0.0025
  switch (role) {
    case "art": return calm + 0.035 * Math.exp(-(((t - 6) / 12) ** 2))
    case "mend": return calm + (stun > 0 ? 0 : 0.022 * clamp((t - mending.parry) / mending.pour))
    case "whole": return calm + joining(t)
    case "broken": return calm + 0.07 * Math.exp(-t / 5) + 0.01 * Math.exp(-t / 40)
    default: return calm
  }
}
