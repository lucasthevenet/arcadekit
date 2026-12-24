import {
  add,
  clamp,
  dice,
  ease,
  filter,
  level,
  noise,
  rate,
  samples,
  saturate,
  scale,
  shape,
  silence,
  Stereo,
  sweep,
  trim
} from "./dsp.mjs"
import { place } from "./room.mjs"
import {
  bell,
  block,
  clappers,
  click,
  contact,
  drum,
  fracture,
  kane,
  pottery,
  rim,
  ring,
  shard,
  shime,
  temple
} from "./struck.mjs"
import { flute, koto, pitch } from "./sung.mjs"
import { bubble, drips, splash, wash } from "./water.mjs"
import { thunder } from "./weather.mjs"

const stage = seconds => new Stereo(samples(seconds))
/** Several takes of one sound. Each has its own seed, and is brought to the same loudness. */
const takes = (name, count, { db, room = {}, quality = 6.5, ceiling = 0.89 }, make) =>
  Array.from({ length: count }, (_, i) => ({
    name: `${name}-${i + 1}`,
    quality,
    render: () => trim(level(place(make(dice(`${name}:${i}`), i), room), db, ceiling))
  }))

/** Splinters that fly off, clink on each other and drop into the water. */
function scatter(sound, random, { from, seconds, count, low, high, quality = 420, gain = 0.3, wet = 0.5 }) {
  for (let i = 0; i < count; i++) {
    const at = from + seconds * random.next() ** 1.7
    const pan = random.range(-0.85, 0.85)
    const size = gain * random.range(0.3, 1) * (1 - (0.5 * (at - from)) / seconds)
    sound.add(
      shard(random, {
        hz: random.octaves(low, high),
        quality,
        bounces: Math.floor(random.range(0, 4)),
        gap: random.range(0.05, 0.13)
      }),
      at,
      size,
      pan
    )
    if (random.next() < wet)
      sound.add(bubble(random, random.octaves(0.0011, 0.004)), at + random.range(0.12, 0.4), size * 0.7, pan)
  }
  return sound
}

/** What a fighter's fist weighs: a skin with a falling pitch, a knock in the middle and the air it pushes. */
function weight(random, { hz, fade, drop = 0.7, blow = 1, air = 0.4 }) {
  const out = drum(random, { hz, fade, drop, blow, slap: 0.35, edge: 0.05, warm: 0, seconds: fade * 1.6 })
  const push = shape(noise(0.3, random), t => Math.min(1, t / 0.003) * Math.exp(-t / 0.045))
  add(out, filter(filter(push, "low", 210), "low", 320), 0, air * 3)
  return saturate(out, 1.4)
}

const porcelain = [
  ...takes("porcelain-light", 5, { db: -15, room: { near: 0.3, lake: 0.1 } }, (random, i) => {
    const out = stage(0.95)
    const hz = [1240, 1085, 1430, 1160, 1330][i]
    out.add(
      ring(contact(random, 0.07, { bounces: 2, grit: 0.4 }), pottery(random, { hz, quality: 330, tilt: -0.1 }), 0.8),
      0,
      1
    )
    out.add(
      ring(
        contact(random, 0.18, { bounces: 1 }),
        pottery(random, { hz: hz * 0.47, quality: 95, tilt: 0.1, top: 6000 }),
        0.4
      ),
      0,
      0.5
    )
    out.add(
      fracture(random, {
        seconds: 0.03,
        count: 22,
        modes: pottery(random, { hz: hz * 2.1, quality: 90, tilt: 0, rows: 2 })
      }),
      0.0012,
      0.75,
      0.1
    )
    out.add(click(random), 0, 1.1)
    out.add(weight(random, { hz: 142, fade: 0.09, drop: 0.5 }), 0, 0.2)
    return scatter(out, random, { from: 0.03, seconds: 0.26, count: 5, low: 2800, high: 6800, gain: 0.14, wet: 0.35 })
  }),
  ...takes("porcelain-heavy", 4, { db: -11, room: { near: 0.34, lake: 0.18 } }, (random, i) => {
    const out = stage(1.7)
    const hz = [452, 388, 505, 420][i]
    out.add(
      ring(contact(random, 0.16, { bounces: 3, grit: 0.7 }), pottery(random, { hz, quality: 260, tilt: -0.05 }), 1.1),
      0,
      0.9
    )
    out.add(
      ring(contact(random, 0.06, { bounces: 2 }), pottery(random, { hz: hz * 2.6, quality: 300, tilt: 0 }), 0.8),
      0.003,
      0.75,
      -0.15
    )
    out.add(
      fracture(random, { seconds: 0.11, count: 80, modes: pottery(random, { hz: hz * 3.1, quality: 70, tilt: 0 }) }),
      0.001,
      1,
      0.2
    )
    out.add(
      fracture(random, {
        seconds: 0.18,
        count: 50,
        modes: pottery(random, { hz: hz * 5, quality: 60, tilt: 0, rows: 2 })
      }),
      0.014,
      0.75,
      -0.3
    )
    out.add(click(random, { seconds: 0.007, low: 1800 }), 0, 2)
    out.add(weight(random, { hz: 76, fade: 0.24 }), 0, 0.7)
    return scatter(out, random, { from: 0.05, seconds: 0.75, count: 17, low: 1900, high: 7000, gain: 0.3 })
  })
]

const raku = [
  ...takes("raku-light", 5, { db: -14.5, room: { near: 0.26, lake: 0.1 } }, (random, i) => {
    const out = stage(0.7)
    const hz = [236, 208, 262, 222, 247][i]
    out.add(
      ring(
        contact(random, 0.55, { bounces: 1, grit: 0.6 }),
        pottery(random, { hz, quality: 26, tilt: 0.55, top: 6000 }),
        0.35
      ),
      0,
      1.4
    )
    out.add(block(random, { hz: hz * 1.9, hard: 0.7 }), 0, 0.5)
    out.add(
      filter(
        fracture(random, {
          seconds: 0.04,
          count: 24,
          sharp: 0.4,
          modes: pottery(random, { hz: hz * 3.4, quality: 14 })
        }),
        "low",
        5200
      ),
      0.002,
      0.36
    )
    out.add(weight(random, { hz: 98, fade: 0.13, drop: 0.5 }), 0, 0.62)
    return scatter(out, random, {
      from: 0.04,
      seconds: 0.22,
      count: 5,
      low: 620,
      high: 1900,
      quality: 24,
      gain: 0.17,
      wet: 0.4
    })
  }),
  ...takes("raku-heavy", 4, { db: -11, room: { near: 0.3, lake: 0.18 } }, (random, i) => {
    const out = stage(1.5)
    const hz = [134, 118, 149, 126][i]
    out.add(
      ring(
        contact(random, 1, { bounces: 2, grit: 0.8 }),
        pottery(random, { hz, quality: 30, tilt: 0.4, top: 5000 }),
        0.6
      ),
      0,
      1.7
    )
    out.add(
      ring(
        contact(random, 0.4, { bounces: 2, grit: 0.5 }),
        pottery(random, { hz: hz * 3.2, quality: 22, tilt: 0.3, top: 6500 }),
        0.3
      ),
      0.004,
      0.8,
      0.12
    )
    out.add(
      filter(
        fracture(random, {
          seconds: 0.14,
          count: 90,
          sharp: 0.35,
          modes: pottery(random, { hz: hz * 6, quality: 12 })
        }),
        "low",
        5600
      ),
      0.004,
      0.55,
      -0.2
    )
    out.add(weight(random, { hz: 61, fade: 0.36, drop: 0.6 }), 0, 1.15)
    return scatter(out, random, {
      from: 0.06,
      seconds: 0.55,
      count: 16,
      low: 420,
      high: 1700,
      quality: 20,
      gain: 0.26,
      wet: 0.7
    })
  })
]

const contacts = [
  // Laid under a crushing hit of either material. It is felt more than heard.
  ...takes("blow", 4, { db: -9, room: { near: 0.12, lake: 0.3 } }, (random, i) => {
    const out = stage(1.6)
    const hz = [57, 52, 62, 54.5][i]
    out.add(drum(random, { hz, fade: 0.52, drop: 0.95, slap: 1.3, edge: 0.12, warm: 1.5, seconds: 1 }), 0, 0.95)
    const sub = silence(0.9)
    let phase = 0
    for (let n = 0; n < sub.length; n++) {
      const t = n / rate
      phase += (hz * 0.76 + 70 * Math.exp(-t / 0.028)) / rate
      sub[n] = Math.min(1, t / 0.002) * Math.exp(-t / 0.13) * Math.sin(2 * Math.PI * phase)
    }
    out.add(sub, 0, 0.8)
    const air = shape(noise(0.6, random), t => Math.min(1, t / 0.004) * Math.exp(-t / 0.07))
    out.add(
      sweep(air, "low", t => 260 + 3400 * Math.exp(-t / 0.025), 0.8),
      0,
      1.1
    )
    return out
  }),
  ...takes("block", 5, { db: -16, room: { near: 0.3, lake: 0.08 } }, (random, i) => {
    const out = stage(0.5)
    const hz = [365, 322, 398, 344, 381][i]
    out.add(
      ring(
        contact(random, 0.7, { bounces: 1, grit: 0.4 }),
        pottery(random, { hz, quality: 17, tilt: 0.6, top: 5000 }),
        0.25
      ),
      0,
      1.3
    )
    out.add(block(random, { hz: hz * 1.32, hard: 0.6 }), 0.001, 0.7)
    out.add(rim(random, { hz: hz * 2.2 }), 0.002, 0.3)
    out.add(weight(random, { hz: 112, fade: 0.09, drop: 0.3 }), 0, 0.5)
    return out
  }),
  ...takes("parry", 4, { db: -15, room: { near: 0.18, lake: 0.45 } }, (random, i) => {
    const out = stage(2.6)
    const hz = pitch(["A5", "D6", "G5", "Bb5"][i])
    out.add(bell(random, { hz, fade: 2.4, beat: 2.4, soft: 0.1, tilt: 0.05, seconds: 2.4 }), 0, 1)
    out.add(bell(random, { hz: hz * 2.003, fade: 1.3, beat: 5, soft: 0.06, tilt: 0.1, seconds: 1.4 }), 0.004, 0.4, 0.5)
    out.add(clappers(random, { hz: 1560 }), 0, 0.9)
    out.add(ring(contact(random, 0.1, { bounces: 3 }), pottery(random, { hz: 1450, quality: 300 }), 0.4), 0.002, 0.3)
    for (let n = 0; n < 22; n++) {
      const at = 0.05 + 0.9 * random.next() ** 1.4
      out.add(
        bell(random, {
          hz: hz * random.pick([3, 4, 5.33, 6, 8]),
          fade: 0.35,
          ratios: [1, 2.7],
          soft: 0.06,
          seconds: 0.4
        }),
        at,
        0.2 * (1 - at),
        random.range(-0.9, 0.9)
      )
    }
    return out
  }),
  ...takes("clash", 3, { db: -12, room: { near: 0.25, lake: 0.35 } }, (random, i) => {
    const out = stage(1.9)
    out.add(clappers(random, { hz: [1040, 1130, 980][i] }), 0, 0.9, -0.3)
    out.add(clappers(random, { hz: [1330, 1420, 1260][i] }), 0.006, 0.8, 0.3)
    out.add(kane(random, { hz: [1180, 1244, 1108][i] }), 0.001, 0.55)
    out.add(
      ring(contact(random, 0.2, { bounces: 3, grit: 0.6 }), pottery(random, { hz: 520, quality: 150 }), 0.8),
      0,
      0.8
    )
    out.add(weight(random, { hz: 66, fade: 0.4, drop: 0.9 }), 0, 1)
    return scatter(out, random, { from: 0.03, seconds: 0.4, count: 9, low: 2600, high: 7500, gain: 0.14, wet: 0.3 })
  }),
  ...takes("throw", 3, { db: -14, room: { near: 0.25, lake: 0.18 } }, (random, i) => {
    const out = stage(1.1)
    // Two hands close on a body, silk is pulled tight, and the weight leaves the ground.
    for (const [at, hz, gain] of [
      [0, 410, 0.7],
      [0.055, 330, 0.9]
    ]) {
      out.add(
        ring(
          contact(random, 0.45, { bounces: 2, grit: 0.5 }),
          pottery(random, { hz: hz * [1, 1.09, 0.93][i], quality: 60, top: 6000 }),
          0.4
        ),
        at,
        gain,
        random.range(-0.3, 0.3)
      )
      out.add(weight(random, { hz: 104, fade: 0.12, drop: 0.4 }), at, 0.5)
    }
    return out.layer(swoosh(random, { seconds: 0.55, low: 190, high: 1150, peak: 0.55, cloth: 0.8 }), 0.1, 1)
  })
]

/** Air torn by a limb: the pitch of the hiss follows the speed, the loudness its cube. */
function swoosh(random, { seconds, low, high, peak = 0.5, cloth = 0.3, q = 2.6 }) {
  const out = stage(seconds)
  const speed = t => {
    const x = clamp(t / seconds, 0, 1)
    return x < peak ? ease(0, peak, x) : (1 - ease(peak, 1, x)) ** 0.8
  }
  const flap = filter(noise(seconds, random), "low", 38)
  for (const [ratio, gain, sharp] of [
    [1, 1, q],
    [1.9, 0.5, q * 1.3],
    [3.4, 0.1, q * 0.8],
    [0.5, 0.5, 1.2]
  ]) {
    const x = sweep(noise(seconds, random), "band", t => ratio * (low + (high - low) * speed(t) ** 1.3), sharp)
    shape(
      x,
      t => speed(t) ** 2.6 * (1 - cloth + cloth * 9 * Math.abs(flap[Math.min(flap.length - 1, Math.floor(t * rate))]))
    )
    const turn = random.pick([-1, 1])
    for (const [side, sign] of [
      [out.left, 1],
      [out.right, -1]
    ]) {
      for (let i = 0; i < x.length; i++)
        side[i] += x[i] * gain * Math.sqrt(clamp(0.5 + sign * turn * 0.38 * ((i / x.length) * 2 - 1), 0, 1))
    }
  }
  return out
}

const motion = [
  ...takes("swoosh-light", 5, { db: -23, room: { near: 0.1 } }, (random, i) =>
    swoosh(random, {
      seconds: [0.21, 0.24, 0.19, 0.23, 0.26][i],
      low: 420,
      high: [1950, 1700, 2250, 1850, 1600][i],
      peak: 0.5,
      cloth: 0.25
    })
  ),
  ...takes("swoosh-heavy", 4, { db: -19.5, room: { near: 0.12, lake: 0.08 } }, (random, i) => {
    const seconds = [0.42, 0.48, 0.38, 0.45][i]
    const out = swoosh(random, { seconds, low: 150, high: [980, 820, 1120, 900][i], peak: 0.58, cloth: 0.55, q: 2 })
    const push = shape(noise(seconds, random), t => Math.sin((Math.PI * t) / seconds) ** 3)
    return out.add(filter(filter(push, "low", 130), "low", 180), 0, 0.8)
  }),
  ...takes("dash", 4, { db: -18, room: { near: 0.12, lake: 0.1 } }, (random, i) => {
    const seconds = [0.42, 0.46, 0.4, 0.5][i]
    const out = stage(seconds + 0.5)
    out.layer(wash(random, seconds, { low: 380, high: 1500, density: 300 }), 0.015, 1.1)
    out.layer(swoosh(random, { seconds: seconds * 0.9, low: 200, high: 1200, peak: 0.3, cloth: 0.5 }), 0, 1.5)
    return out.layer(splash(random, 0.12), 0, 0.5)
  }),
  ...takes("step", 6, { db: -25, room: { near: 0.2 } }, (random, i) => {
    const out = stage(0.6)
    out.layer(splash(random, [0.03, 0.05, 0.02, 0.06, 0.04, 0.035][i], { slap: 0.8, spray: 0.45 }), 0.012, 1)
    // The foot itself is fired clay on stone, heard through a hand's breadth of water.
    out.add(
      filter(
        ring(contact(random, 0.9), pottery(random, { hz: random.range(300, 420), quality: 20, top: 3000 }), 0.15),
        "low",
        1500
      ),
      0,
      0.45
    )
    return out
  }),
  ...takes("splash-small", 4, { db: -18, room: { near: 0.15, lake: 0.12 } }, (random, i) =>
    splash(random, [0.22, 0.28, 0.18, 0.32][i])
  ),
  ...takes("splash-large", 4, { db: -13.5, room: { near: 0.12, lake: 0.22 } }, (random, i) => {
    const out = splash(random, [0.8, 1, 0.7, 0.9][i])
    return out.add(weight(random, { hz: 58, fade: 0.28, drop: 0.5 }), 0.004, 0.7)
  })
]

/** Gold: grains of a warm, bell-like tone that climb a scale over a hum, like metal finding its way along a crack. */
function gold(random, { seconds, root, notes, density, rise = 1, hum = 0.5 }) {
  const out = stage(seconds + 1)
  const count = Math.round(density * seconds)
  for (let i = 0; i < count; i++) {
    const t = (i + random.next()) / count
    const step = clamp(
      Math.floor((rise > 0 ? t : 1 - t) * (notes.length - 3) + random.range(0, 3)),
      0,
      notes.length - 1
    )
    const hz = pitch(notes[step]) * 2 ** ((random.gauss() * 4) / 1200)
    const length = random.range(0.09, 0.26)
    const grain = silence(length)
    const bright = random.range(0.1, 0.4)
    for (let n = 0; n < grain.length; n++) {
      const x = n / grain.length
      const phase = (2 * Math.PI * hz * n) / rate
      grain[n] =
        Math.min(1, x * 9) *
        (1 - x) ** 2.4 *
        (Math.sin(phase) + bright * Math.sin(2.01 * phase) + 0.4 * bright * Math.sin(3.98 * phase))
    }
    out.add(
      grain,
      t * seconds,
      0.15 * Math.sin(Math.PI * (0.12 + 0.8 * t)) * random.range(0.4, 1),
      random.range(-0.85, 0.85)
    )
  }
  for (const [ratio, gain] of [
    [0.5, 0.5],
    [1, 1],
    [1.5, 0.55],
    [2, 0.4],
    [3, 0.16]
  ]) {
    const x = silence(seconds + 0.5)
    let phase = random.next()
    for (let n = 0; n < x.length; n++) {
      const t = n / rate
      phase += (root * ratio * (1 + 0.0016 * Math.sin(2 * Math.PI * 4.3 * t))) / rate
      x[n] = Math.sin(Math.PI * clamp(t / (seconds + 0.5), 0, 1) ** 0.8) ** 1.6 * Math.sin(2 * Math.PI * phase)
    }
    out.add(x, 0, hum * gain * 0.4, ratio === 1 ? 0 : random.range(-0.5, 0.5))
  }
  // Molten metal hisses where it meets the glaze.
  const hiss = noise(seconds, random)
  const spit = filter(noise(seconds, random), "low", 60)
  shape(
    hiss,
    t =>
      (0.1 + 3 * Math.max(0, spit[Math.min(spit.length - 1, Math.floor(t * rate))])) * Math.sin((Math.PI * t) / seconds)
  )
  out.add(filter(filter(hiss, "high", 3800), "low", 9500), 0, 0.09)
  return out
}
const bright = ["D4", "A4", "D5", "Eb5", "G5", "A5", "Bb5", "D6", "Eb6", "G6", "A6", "D7"]

const bodies = [
  ...takes("mend", 4, { db: -19, room: { near: 0.1, lake: 0.5 } }, (random, i) => {
    const out = gold(random, {
      seconds: 1.15,
      root: pitch(["D3", "G3", "D3", "A3"][i]),
      notes: bright,
      density: 62,
      hum: 0.2
    })
    return out.add(
      bell(random, { hz: pitch(["D6", "G6", "A6", "D6"][i]), fade: 1.7, beat: 3, soft: 0.3, tilt: 0.8, seconds: 1.4 }),
      1.0,
      0.22
    )
  }),
  ...takes("break", 3, { db: -9.5, room: { near: 0.3, lake: 0.36 }, quality: 6 }, (random, i) => {
    const out = stage(3.9)
    const hz = [214, 188, 236][i]
    out.add(
      ring(contact(random, 0.5, { bounces: 4, grit: 0.9 }), pottery(random, { hz, quality: 170, tilt: -0.05 }), 1.4),
      0,
      1
    )
    for (const [at, ratio, pan, gain] of [
      [0, 4.2, -0.4, 1],
      [0.035, 6.4, 0.5, 0.9],
      [0.08, 3.1, 0.1, 0.8],
      [0.15, 8, -0.6, 0.7],
      [0.24, 5.2, 0.35, 0.6]
    ]) {
      out.add(
        fracture(random, { seconds: 0.2, count: 130, modes: pottery(random, { hz: hz * ratio, quality: 80 }) }),
        at,
        gain,
        pan
      )
    }
    out.add(weight(random, { hz: 49, fade: 0.7, drop: 1.1 }), 0, 1.5)
    out.add(click(random, { seconds: 0.012, low: 1500 }), 0, 1)
    // Big plates first, with splinters all through. Everything ends in the lake.
    scatter(out, random, {
      from: 0.05,
      seconds: 1.1,
      count: 22,
      low: 620,
      high: 1500,
      quality: 210,
      gain: 1.2,
      wet: 0.2
    })
    scatter(out, random, { from: 0.06, seconds: 2.4, count: 130, low: 1600, high: 7200, gain: 0.95, wet: 0.6 })
    out.layer(splash(random, 0.75, { slap: 0.5 }), 0.34, 1.1)
    out.layer(splash(random, 0.4), 0.7, 0.9)
    for (let n = 0; n < 7; n++)
      out.layer(splash(random, random.range(0.05, 0.25)), random.range(0.5, 1.9), random.range(0.4, 0.9))
    return drips(out, random, { from: 0.9, seconds: 2.4, count: 130, gain: 0.45, large: 0.007 })
  }),
  // The same splinters, run backwards, on their way home.
  ...takes("gather", 2, { db: -16, room: { lake: 0.4 }, quality: 6 }, (random, i) => {
    const pieces = stage(2.1)
    scatter(pieces, random, { from: 0.05, seconds: 1.6, count: 70, low: 1300, high: 6400, gain: 0.3, wet: 0.4 })
    drips(pieces, random, { from: 0.35, seconds: 1.7, count: 80, gain: 0.22, large: 0.006 })
    pieces.each(x => x.reverse())
    const out = stage(3.8).layer(pieces, 0, 1)
    out.layer(gold(random, { seconds: 2.1, root: pitch("D3"), notes: bright, density: 40, hum: 0.24 }), 0.2, 0.9)
    // The rig closes the last seam on this moment.
    const lock = 2.32
    for (let n = 0; n < 5; n++) {
      out.add(
        ring(
          contact(random, 0.2, { bounces: 1 }),
          pottery(random, { hz: [330, 410, 520, 700, 910][n], quality: 160 }),
          0.5
        ),
        lock - 0.3 * (1 - n / 4) ** 1.5,
        0.3 + 0.1 * n,
        random.range(-0.5, 0.5)
      )
    }
    return out.add(
      bell(random, { hz: pitch(["D5", "A5"][i]), fade: 2.4, beat: 1.4, soft: 0.4, tilt: 0.7, seconds: 1.4 }),
      lock,
      0.5
    )
  }),
  ...takes("land", 4, { db: -15, room: { near: 0.15, lake: 0.14 } }, (random, i) => {
    const out = stage(1.2).layer(splash(random, [0.34, 0.42, 0.3, 0.38][i]), 0, 1)
    out.add(
      filter(
        ring(contact(random, 0.8, { bounces: 1 }), pottery(random, { hz: 250, quality: 30, top: 3000 }), 0.25),
        "low",
        2000
      ),
      0.002,
      0.6
    )
    return out.add(weight(random, { hz: 72, fade: 0.2, drop: 0.4 }), 0, 0.7)
  })
]

const arts = [
  // A crescent of glaze leaves the hand: a glassy sweep upwards on a breath of air.
  ...takes("launch", 3, { db: -16, room: { near: 0.15, lake: 0.25 } }, (random, i) => {
    const out = stage(1).layer(
      swoosh(random, { seconds: 0.5, low: 300, high: 2300, peak: 0.28, cloth: 0.15, q: 4 }),
      0,
      1.6
    )
    const base = [587, 523, 659][i]
    for (const [ratio, gain] of [
      [1, 0.5],
      [1.51, 0.4],
      [2.04, 0.35],
      [3.13, 0.2],
      [4.6, 0.12]
    ]) {
      const x = silence(0.7)
      let phase = 0
      for (let n = 0; n < x.length; n++) {
        const t = n / rate
        phase += (base * ratio * (1 + 0.55 * (1 - Math.exp(-t / 0.05)) - 0.25 * t)) / rate
        x[n] =
          Math.min(1, t / 0.006) *
          Math.exp(-t / (0.16 / ratio ** 0.4)) *
          Math.sin(2 * Math.PI * phase + 1.4 * Math.sin(2 * Math.PI * phase * 2.76) * Math.exp(-t / 0.05))
      }
      out.add(x, 0.012, gain * 0.55, random.range(-0.3, 0.3))
    }
    return out.add(weight(random, { hz: 92, fade: 0.16 }), 0, 0.55)
  }),
  ...takes("burst", 3, { db: -13, room: { near: 0.25, lake: 0.26 } }, (random, i) => {
    const out = stage(1.5)
    out.add(
      fracture(random, { seconds: 0.09, count: 80, modes: pottery(random, { hz: [930, 830, 1040][i], quality: 120 }) }),
      0,
      0.9
    )
    out.add(weight(random, { hz: 82, fade: 0.26, drop: 0.9 }), 0, 0.9)
    const air = shape(noise(0.5, random), t => Math.min(1, t / 0.002) * Math.exp(-t / 0.06))
    out.add(
      sweep(air, "low", t => 700 + 7000 * Math.exp(-t / 0.03), 0.8),
      0,
      0.5
    )
    scatter(out, random, { from: 0.02, seconds: 0.5, count: 18, low: 2200, high: 7600, gain: 0.2, wet: 0.5 })
    return out.layer(splash(random, 0.2), 0.05, 0.4)
  }),
  // An Art draws everything in, then holds its breath. The silence before `thunder-near` is part of the sound.
  ...takes("inhale", 3, { db: -17, room: { near: 0.1 } }, (random, i) => {
    const seconds = 0.42
    const out = stage(seconds)
    const pull = t => clamp(t / seconds, 0, 1) ** 2.4
    for (const pan of [-0.8, 0.8]) {
      out.add(
        shape(
          sweep(noise(seconds, random), "band", t => 260 + 3600 * pull(t), 1.6),
          t => pull(t)
        ),
        0,
        1,
        pan
      )
    }
    const rung = bell(random, { hz: pitch(["D5", "Eb5", "A5"][i]), fade: 0.9, beat: 6, soft: 0.2, seconds })
    out.add(rung.reverse(), 0, 0.8)
    const low = silence(seconds)
    for (let n = 0; n < low.length; n++)
      low[n] = pull(n / rate) * Math.sin((2 * Math.PI * (52 + 60 * pull(n / rate)) * n) / rate)
    out.add(low, 0, 0.3)
    return out.each(x => shape(x, t => 1 - ease(seconds - 0.012, seconds, t)))
  }),
  ...takes("thunder-near", 3, { db: -8.5, room: { near: 0.2, lake: 0.3 }, quality: 6 }, (random, i) => {
    const out = thunder(random, { away: [90, 130, 70][i], seconds: 4.2 })
    out.add(drum(random, { hz: [46, 50, 43][i], fade: 1.3, drop: 1.2, slap: 0.8, warm: 2 }), 0.004, 0.9)
    return out.add(
      ring(contact(random, 0.3, { bounces: 4, grit: 0.9 }), pottery(random, { hz: 170, quality: 150 }), 1.2),
      0,
      0.35
    )
  })
]

const calls = [
  ...takes("select", 4, { db: -22, room: { near: 0.2, lake: 0.06 } }, (random, i) =>
    stage(0.35).add(block(random, { hz: [880, 932, 830, 905][i], hard: 0.3 }), 0, 1)
  ),
  ...takes("confirm", 3, { db: -19, room: { near: 0.15, lake: 0.3 } }, (random, i) => {
    const out = stage(1.7).add(block(random, { hz: 640, hard: 0.35 }), 0, 0.8)
    return out.add(
      bell(random, { hz: pitch(["D6", "A5", "G5"][i]), fade: 1.7, beat: 2, soft: 0.28, tilt: 0.8, seconds: 1.5 }),
      0.03,
      0.75
    )
  }),
  // Paper: a sheet drawn aside, its fibres catching.
  ...takes("back", 3, { db: -23, room: { near: 0.25 } }, (random, i) => {
    const seconds = [0.24, 0.28, 0.22][i]
    const out = stage(seconds + 0.1)
    for (const pan of [-0.4, 0.4]) {
      const x = noise(seconds, random)
      const catches = filter(noise(seconds, random), "low", 170)
      shape(
        x,
        t =>
          Math.sin(Math.PI * clamp(t / seconds, 0, 1) ** 0.7) ** 1.4 *
          (0.15 + 7 * Math.abs(catches[Math.floor(t * rate)] ?? 0) ** 1.5)
      )
      out.add(
        sweep(x, "band", t => 1700 + (2600 * t) / seconds, 0.7),
        0,
        1,
        pan
      )
    }
    return out.add(
      filter(ring(contact(random, 1.2), pottery(random, { hz: 210, quality: 9, top: 1500 }), 0.1), "low", 900),
      seconds * 0.82,
      0.16
    )
  }),
  // A wet brush: bristles on fibre, pressed at the start and lifted at the end.
  ...takes("brush", 3, { db: -23, room: { near: 0.2, lake: 0.08 } }, (random, i) => {
    const seconds = [0.5, 0.6, 0.44][i]
    const out = stage(seconds)
    const press = t =>
      ease(0, 0.07, t) * (1 - ease(seconds * 0.45, seconds, t)) * (0.75 + 0.25 * Math.sin((5 * t) / seconds))
    for (const pan of [-0.5, 0, 0.5]) {
      const x = noise(seconds, random)
      const bristle = filter(noise(seconds, random), "band", 240, 0.6)
      shape(x, t => press(t) * (0.3 + 2.2 * Math.abs(bristle[Math.min(bristle.length - 1, Math.floor(t * rate))])))
      out.add(
        sweep(x, "band", t => 900 + 2300 * press(t), 0.9),
        0,
        0.8,
        pan
      )
    }
    return out
  }),
  // The clappers quicken until the fight begins. The phase before it lasts 80 ticks, 1.33 s, and so does this.
  ...takes("round", 3, { db: -13, room: { near: 0.12, lake: 0.42 } }, (random, i) => {
    const out = stage(1.7)
    out.add(drum(random, { hz: [84, 80, 88][i], fade: 0.9, slap: 0.6 }), 0, 0.75)
    let at = 0.16
    let wait = 0.27
    while (at < 1.3) {
      const near = ease(0.1, 1.3, at)
      out.add(
        clappers(random, { hz: 1180 * random.range(0.99, 1.01), blow: 0.3 + 0.6 * near + random.range(-0.05, 0.05) }),
        at,
        0.75,
        0.12
      )
      out.add(shime(random, { hz: 372, blow: 0.25 + 0.3 * near }), at + 0.004, 0.4, -0.25)
      wait = Math.max(0.052, wait * 0.835)
      at += wait * random.range(0.97, 1.03)
    }
    return out
  }),
  ...takes("fight", 3, { db: -9.5, room: { near: 0.1, lake: 0.5 } }, (random, i) => {
    const out = stage(2.2)
    for (const [late, hz, pan] of [
      [0, 58, 0],
      [0.006, 87, -0.5],
      [0.011, 82, 0.5]
    ]) {
      out.add(
        drum(random, { hz: hz * [1, 0.96, 1.04][i], fade: 1.25, slap: 0.75, drop: 0.45, warm: 1.7 }),
        late,
        0.75,
        pan
      )
    }
    out.add(clappers(random, { hz: 1120 }), 0, 0.85)
    return out.add(kane(random, { hz: 1660 }), 0.002, 0.18)
  }),
  ...takes("ko", 3, { db: -9.5, room: { near: 0.06, lake: 0.55 }, quality: 6 }, (random, i) => {
    const out = stage(5)
    out.add(temple(random, { hz: pitch(["G2", "A2", "F2"][i]), fade: 6.5, seconds: 5 }), 0.015, 1.5)
    for (const [at, hz, pan] of [
      [0, 52, 0],
      [0.008, 76, -0.4],
      [0.014, 71, 0.4]
    ])
      out.add(drum(random, { hz, fade: 1.5, slap: 0.7, warm: 1.8 }), at, 0.7, pan)
    return out
  }),
  ...takes("victory", 3, { db: -13, room: { near: 0.05, lake: 0.15, hall: 0.5 }, quality: 6 }, (random, i) => {
    const run = [
      ["D4", "Eb4", "G4", "A4", "Bb4", "D5"],
      ["A3", "D4", "Eb4", "G4", "A4", "D5"],
      ["G4", "A4", "Bb4", "D5", "Eb5", "G5"]
    ][i]
    const last = [
      ["A4", "D5", "A5"],
      ["D5", "A5", "D6"],
      ["Bb4", "D5", "A5"]
    ][i]
    const [first, held] = [
      ["Bb5", "A5"],
      ["Eb6", "D6"],
      ["Bb5", "A5"]
    ][i]
    const out = stage(6.2)
    run.forEach((note, n) =>
      out.add(
        koto(random, { note, seconds: 3, blow: 0.55 + 0.06 * n }),
        0.05 + 0.1 * n - 0.004 * n * n,
        0.6,
        -0.3 + 0.1 * n
      )
    )
    last.forEach((note, n) =>
      out.add(koto(random, { note, seconds: 4, blow: 0.9 }), 0.72 + 0.028 * n, 0.55, -0.2 + 0.2 * n)
    )
    out.add(flute(random, { note: first, seconds: 0.32, blow: 0.75, burst: 0.9, shake: 0 }), 0.72, 0.26, 0.15)
    out.add(flute(random, { note: held, seconds: 2.7, blow: 0.7, burst: 0.4, scoop: 120 }), 1.08, 0.26, 0.15)
    for (const [at, hz, blow] of [
      [0, 84, 0.6],
      [0.72, 60, 1],
      [0.724, 88, 0.9],
      [2.1, 60, 0.45],
      [2.45, 60, 0.3]
    ])
      out.add(drum(random, { hz, fade: 1.3, blow, slap: 0.6 }), at, 0.36)
    return out.add(
      bell(random, { hz: pitch("D6"), fade: 3, beat: 1.5, soft: 0.35, tilt: 0.8, seconds: 3 }),
      0.72,
      0.2,
      0.4
    )
  })
]

export const effects = [...porcelain, ...raku, ...contacts, ...motion, ...bodies, ...arts, ...calls]
