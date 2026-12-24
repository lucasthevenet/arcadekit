import { decibels, filter, limit, loudness, scale, Stereo } from "./dsp.mjs"
import { place } from "./room.mjs"
import { drum } from "./struck.mjs"

/**
 * Notes on a grid, one token per step. `D4` starts a note that lasts until the next token that is not a dot, `-` stops
 * it. `!` after a note is an accent and `,` a soft one. Bar lines are for the reader.
 */
export function line(text, play) {
  const steps = text.replaceAll("|", " ").trim().split(/\s+/)
  steps.forEach((token, at) => {
    if (token === "." || token === "-") return
    let length = 1
    while (at + length < steps.length && steps[at + length] === ".") length++
    const [, note, mark] = /^(\w+)([!,]?)$/.exec(token) ?? []
    if (!note) throw new Error(`Cannot read ${token}`)
    play({ note, at, length, blow: mark === "!" ? 1 : mark === "," ? 0.5 : 0.75 })
  })
}

const weights = { X: 1, x: 0.72, o: 0.46, ",": 0.26 }
/** Drum strokes on a grid, one character per step. */
export function beats(text, play) {
  const steps = text.replaceAll(/[ |]/g, "")
  for (let at = 0; at < steps.length; at++) if (weights[steps[at]]) play({ at, blow: weights[steps[at]] })
}

/** A few takes of each stroke for each strength, drawn at random, so a roll never repeats one sample. */
export function pool(random, make, count = 5) {
  const drawer = new Map()
  let last = -1
  return blow => {
    const strength = Math.max(1, Math.min(6, Math.round(blow * 6)))
    if (!drawer.has(strength))
      drawer.set(
        strength,
        Array.from({ length: count }, () => make(strength / 6))
      )
    let pick = Math.floor(random.next() * count)
    if (pick === last) pick = (pick + 1) % count
    last = pick
    return scale(drawer.get(strength)[pick].slice(), blow / (strength / 6))
  }
}

/** Three players strike together, which means never quite together. */
export function troupe(random, { hz, fade, slap = 0.55, warm = 1.2 }) {
  const players = [
    [-0.55, 1],
    [0.05, 1.045],
    [0.6, 0.965]
  ].map(([pan, tune]) => ({
    pan,
    late: random.range(0, 0.007),
    take: pool(random, blow => drum(random, { hz: hz * tune, fade, slap, warm, blow, drop: 0.28 }), 4)
  }))
  return (out, at, blow, gain = 1) => {
    for (const { pan, late, take } of players) {
      out.add(take(blow * random.range(0.86, 1.06)), at + late + random.gauss() * 0.0035, gain, pan)
    }
  }
}

/**
 * Mix by ear without ears: every group gets its room and is brought to a loudness, and then the whole is too.
 * Each entry is a group, what it sends into which room, and its average loudness in dB.
 */
export function balance(groups, db, ceiling) {
  const out = new Stereo(groups[0][0].length, true)
  for (const [sound, sends, mean] of groups) {
    const placed = place(sound, sends)
    out.layer(placed, 0, decibels(mean - loudness(placed).mean))
  }
  const gain = decibels(db - loudness(out).mean)
  return limit(
    out.each(x => scale(filter(x, "high", 28), gain)),
    ceiling
  )
}
