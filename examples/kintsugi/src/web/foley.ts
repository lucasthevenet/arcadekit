import { type DuelState, entrance, type Fighter } from "../fight/model.ts"
import { gaits, isMove, moves } from "../fight/moves.ts"
import { stormy } from "../game/storm.ts"
import { chance, cue, type Cue, ms, type Options, type Sound } from "./sound.ts"

/** Metres that two steps cover, and the share of them a foot stands. The rig walks by the same numbers. */
const paces = [
  { ahead: 1.06, back: 0.86, stands: 0.58 },
  { ahead: 0.92, back: 0.76, stands: 0.62 }
] as const
const wading = { cycle: 0.84, lead: 0.09 } as const
/** Does a foot come down on this tick? One lands twice in a cycle, half a cycle apart. */
function treads(f: Fighter) {
  if (f.action === "enter") {
    const pace = entrance.distance / (entrance.to - entrance.from) / wading.cycle
    const spot = (frame: number) => Math.floor(2 * ((frame - entrance.from) * pace + wading.lead))
    return f.frame > entrance.from && f.frame <= entrance.to && spot(f.frame) !== spot(f.frame - 1)
  }
  if (f.action !== "walk" || f.frame === 0) return false
  const { ahead, back, stands } = paces[f.look]
  const forward = f.vx * f.facing >= 0
  const usual = forward ? gaits[f.look].walk : gaits[f.look].back
  const speed = Math.abs(f.vx) || usual
  const cycle = (forward ? ahead : back) * Math.max(0.55, Math.min(1.1, speed / usual))
  const spot = (frame: number) =>
    Math.floor(2 * (forward ? (frame * speed) / cycle + 0.34 : 0.34 - (frame * speed) / cycle - stands))
  return spot(f.frame) !== spot(f.frame - 1)
}

/** Milliseconds until a swoosh is at its loudest. */
const crest = { "swoosh-light": 115, "swoosh-heavy": 250 } as const
/** Tetsu stamps before the fight and beats his chest after it, on these frames of the pose. */
const stamp = 181
const drumming = [24, 34, 44, 54]

/** What bodies do between the blows: steps, air torn by a limb, a leap. Read from two ticks of the fight in a row. */
export function foley(before: DuelState | undefined, now: DuelState): readonly Cue[] {
  if (!before || now.tick <= before.tick) return []
  const cues: Cue[] = []
  for (const seat of [0, 1] as const) {
    const f = now.fighters[seat]
    const was = before.fighters[seat]
    const id = now.tick * 2 + seat
    const heavy = f.look === 1
    const play = (sound: Sound, options: Options = {}) => cues.push(cue(sound, id, f.x, { bus: "foley", ...options }))
    const rate = heavy ? 0.84 : 1.08
    if (f.turn === was.turn) {
      if (f.frame === was.frame) continue
      if (treads(f)) play("step", { gain: heavy ? 1.9 : 1.3, rate })
      if (heavy && f.action === "enter" && f.frame === stamp) {
        play("splash-large", { gain: 0.8, priority: 3 })
        play("blow", { gain: 0.7, priority: 3 })
      }
      if (heavy && f.action === "victory" && drumming.includes(f.frame)) play("raku-heavy", { gain: 0.5, rate: 0.8 })
      continue
    }
    if (isMove(f.action)) {
      const { startup, strength } = moves[f.look][f.action]
      if (f.action === "art") continue
      const sound = strength === 1 || f.action === "grab" ? "swoosh-light" : "swoosh-heavy"
      // The air is loudest when the limb gets there.
      play(sound, {
        gain: heavy ? 1.1 : 0.9,
        rate: heavy ? 0.86 : 1.08,
        after: Math.max(0, ms(startup) - crest[sound])
      })
    } else if (f.action === "jump") {
      play("step", { gain: 1.9, rate })
      play("swoosh-light", { gain: 0.5, rate: 0.75 * rate })
    } else if (was.action === "down") {
      play("splash-small", { gain: 0.5, rate })
    }
  }
  if (now.phase === "whole" && before.phase !== "whole")
    cues.push(cue("gather", now.tick, 0, { bus: "calls", pan: 0, stray: 0, priority: 7 }))
  // Now and then the storm answers from behind the hills.
  if (now.round >= stormy && now.tick % 300 === 0 && chance(now.tick, 90) < 0.7) {
    cues.push(
      cue("thunder-far", now.tick, 0, {
        bus: "ambience",
        gain: 0.9,
        pan: chance(now.tick, 91) * 1.4 - 0.7,
        priority: 2
      })
    )
  }
  return cues
}
