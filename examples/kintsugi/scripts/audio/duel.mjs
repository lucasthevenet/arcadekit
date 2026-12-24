import { dice, drift, ease, filter, noise, shape, Stereo } from "./dsp.mjs"
import { balance, beats, line, pool, troupe } from "./score.mjs"
import { bell, drum, kane, rim, shime } from "./struck.mjs"
import { bowed, flute, koto, pitch, shamisen } from "./sung.mjs"

/**
 * The music of the fight: forty bars at 128 beats a minute in the mode D Eb G A Bb, in five parts of eight bars.
 *
 *   0 vigil     a riff on the low string and single notes of the koto
 *   8 theme     the melody, answered in its second half
 *  16 flight    the same scale from G, a long line for the flute
 *  24 stillness almost nothing, then a roll that grows for four bars
 *  32 storm     the melody an octave higher, everybody plays, and a run back to the start
 *
 * It is written in three layers of exactly the same length: `calm` stands alone, `fight` adds the drums and the lute,
 * `danger` adds high strings, bronze and the cry of the flute. The game fades them in and out with the fight.
 */
const step = 60 / 128 / 4
const bars = 40
const length = Math.round(bars * 16 * step * 48000)
const roots = "D D D D D D Bb A  D D G D G Bb Eb D  G G Eb D Eb G Eb A  D D D D Bb Bb A A  D Bb Eb A D Bb G A".split(
  /\s+/
)
const fifth = { D: "A", G: "D", Eb: "Bb", Bb: "D", A: "D" }
const low = root => root + (root === "A" || root === "Bb" ? 1 : 2)

const vigil = `
  D4 . . . . . . . A4 . . . . . . .   | . . . . Bb4, . A4 . . . . . . . . .
  G4 . . . . . Eb4 . . . . . D4 . . . | . . . . . . . . . . . . . . . .
  D5 . . . . . . . A4 . . . . . . .   | . . . . Eb5, . D5 . . . . . Bb4 . . .
  A4 . . . G4 . . . Bb4 . . . . . . . | A4 . . . . . . . Eb4 . . . D4 . . .`
const theme = `
  A4! . . . . . Bb4 . A4 . . G4 . . A4 .    | D5! . . . . . . . . . Eb5 . D5 . Bb4 .
  A4! . . . . . Bb4 . A4 . . G4 . . Eb4 .   | D4! . . . . . . . . . . . D4, . Eb4 .
  G4! . . . . . A4 . Bb4 . . A4 . . G4 .    | A4! . . . . . D5 . Eb5! . . D5 . . Bb4 .
  G4 . . . Bb4 . A4 . G4 . Eb4 . G4 . Eb4 . | D4! . . . . . . . . . . . . . . .`
const flight = `
  D5 . . . . . . . . . Eb5 . . . D5 .   | Bb4 . . . . . A4 . G4 . . . . . . -
  G4 . . . A4 . . . Bb4 . . . . . . .   | A4 . . . . . . . . . . . . . . -
  Eb5 . . . . . . . . . D5 . Bb4 . . .  | D5 . . . . . . . . . . . . . . -
  G5 . . . . . Eb5 . D5 . . . Bb4 . . . | A4 . . . . . . . . . . . . . . -`
const stillness = `
  D3 . . . A3 . . . Eb4 . . . D4 . . .  | . . . . . . . . . . . . . . . .
  D3 . . . Bb3 . . . A3 . . . G3 . . .  | . . . . . . . . . . . . . . . .
  Bb3 . . . . . . . D4 . . . . . . .    | Eb4 . . . . . . . D4 . . . . . . .
  A3 . . . Bb3 . . . D4 . . . Eb4 . . . | A4 . . . Bb4 . . . D5 . Eb5 . G5 . A5 .`
const storm = `
  A5! . . . . . Bb5 . A5 . . G5 . . A5 .    | D6! . . . . . . . . . Eb6 . D6 . Bb5 .
  A5! . . . . . Bb5 . A5 . . G5 . . Eb5 .   | D5! . . . . . D5 . Eb5 . G5 . A5 . Bb5 .
  D6! . . . . . Bb5 . D6 . . Eb6! . . D6 .  | Bb5! . . A5 . . G5 . A5 . . Bb5 . . A5 .
  G5! . . Eb5 . . G5 . Eb5 . . D5 . . Eb5 . | A4! . . . . . . . Eb5 D5 Bb4 A4 G4 Eb4 D4 A3`
const lower = text => text.replaceAll(/([A-G]b?)(\d)/g, (_, name, octave) => name + (Number(octave) - 1))

/** Time as people keep it: everybody leans the same way together, and each stroke has its own small error. */
function clock(random) {
  const lean = drift(random, 0.35)
  return (at, loose = 0.003) => {
    const t = at * step
    // The lean is gone at both ends of the loop.
    const inside = ease(0, 3, t) * (1 - ease(bars * 16 * step - 3, bars * 16 * step, t))
    return t + 0.007 * lean(t) * inside + random.gauss() * loose
  }
}
const stage = () => new Stereo(length, true)

function calm() {
  const random = dice("calm")
  const when = clock(random)
  const strings = stage()
  const silk = stage()
  const pipe = stage()
  const skins = stage()
  // Two bars to a bow, each stroke growing out of the last one.
  for (let bar = 0; bar < bars; bar += 2) {
    const [a, b] = [roots[bar], roots[bar + 1]]
    const swell = bar >= 24 && bar < 28 ? 0.26 : bar >= 32 ? 0.62 : 0.42
    const parts =
      a === b
        ? [[a, bar, 32]]
        : [
            [a, bar, 16],
            [b, bar + 1, 16]
          ]
    for (const [root, from, steps] of parts) {
      const seconds = steps * step + 0.45
      const at = from * 16 * step - 0.2
      strings.add(bowed(random, { note: low(root), seconds, blow: swell, attack: 0.5, release: 0.55 }), at, 0.8, -0.35)
      strings.add(
        bowed(random, { note: fifth[root] + 3, seconds, blow: swell * 0.8, attack: 0.7, release: 0.6, players: 4 }),
        at,
        0.42,
        0.4
      )
    }
  }
  line(
    vigil + "|" + theme + "|" + "- . . . . . . . . . . . . . . . |".repeat(8) + stillness + "|" + lower(storm),
    ({ note, at, length, blow }) => {
      const bar = Math.floor(at / 16)
      const long = length > 6
      // A long note is pressed behind the bridge, so it bends up to its pitch and trembles.
      const bend = long
        ? t =>
            -95 * Math.exp(-t / 0.05) * (blow > 0.9 ? 1 : 0) + 16 * ease(0.35, 0.9, t) * Math.sin(2 * Math.PI * 5.1 * t)
        : undefined
      silk.add(
        koto(random, {
          note,
          seconds: Math.max(2.2, length * step + 1.6),
          blow: blow * (bar >= 24 && bar < 31 ? 0.62 : 0.85),
          bend
        }),
        when(at, 0.006),
        0.8,
        0.22
      )
      if (blow === 1 && bar >= 8)
        silk.add(koto(random, { note: lower(note), seconds: 2.4, blow: 0.6 }), when(at) - 0.028, 0.6, -0.05)
    }
  )
  // Under the flute the koto rolls through the chord.
  for (let bar = 16; bar < 24; bar++) {
    const root = roots[bar]
    const chord = {
      G: ["G3", "D4", "G4", "Bb4"],
      Eb: ["Eb3", "Bb3", "Eb4", "G4"],
      D: ["D3", "A3", "D4", "A4"],
      A: ["A3", "D4", "Eb4", "A4"]
    }[root]
    const order = [0, 1, 2, 3, 2, 1, 2, 3]
    order.forEach((n, i) =>
      silk.add(
        koto(random, { note: chord[n], seconds: 1.8, blow: i === 0 ? 0.62 : random.range(0.36, 0.5) }),
        when(bar * 16 + i * 2, 0.005),
        0.62,
        -0.25 + 0.12 * n
      )
    )
  }
  line(flight, ({ note, at, length }) =>
    pipe.add(
      flute(random, { note, seconds: length * step - 0.05, blow: 0.55, burst: 0.35 }),
      when(16 * 16 + at, 0.012),
      0.34,
      0.32
    )
  )
  const heart = pool(random, blow => drum(random, { hz: 61, fade: 1.5, slap: 0.35, warm: 1.2, blow, drop: 0.3 }), 4)
  for (let bar = 0; bar < bars; bar++) {
    beats(bar % 2 ? "x.....,........." : "x...............", ({ at, blow }) =>
      skins.add(heart(blow * 0.75), when(bar * 16 + at), 0.55, 0)
    )
  }
  for (const [bar, note] of [
    [0, "D5"],
    [16, "G5"],
    [24, "A5"],
    [32, "D6"]
  ]) {
    silk.add(
      bell(random, { hz: pitch(note), fade: 4.5, beat: 1.1, soft: 0.4, tilt: 0.8, seconds: 4 }),
      bar * 16 * step,
      0.17,
      -0.5
    )
  }
  return balance(
    [
      [silk, { hall: 0.42, near: 0.12 }, -21],
      [pipe, { hall: 0.6 }, -31],
      [strings, { hall: 0.45 }, -31],
      [skins, { hall: 0.3 }, -31]
    ],
    -21,
    0.7
  )
}

const riffs = {
  D: ["D3! . D3 D3 . Eb3 . D3 . A3 . G3 . Eb3 D3 .", "D3! . D3 D3 . Eb3 . D3 . Bb3 . A3 G3 Eb3 D3 ."],
  G: ["G3! . G3 G3 . Bb3 . G3 . D4 . Bb3 . A3 G3 .", "G3! . G3 G3 . A3 . G3 . Bb3 . A3 G3 Eb3 D3 ."],
  Eb: ["Eb3! . Eb3 Eb3 . G3 . Eb3 . Bb3 . G3 . Eb3 D3 .", "Eb3! . Eb3 Eb3 . D3 . Eb3 . G3 . Eb3 D3 Bb2 A2 ."],
  Bb: ["Bb2! . Bb2 Bb2 . D3 . Bb2 . G3 . Eb3 . D3 Bb2 .", "Bb2! . Bb2 Bb2 . D3 . Bb2 . Eb3 . D3 Bb2 A2 G2 ."],
  A: ["A2! . A2 A2 . Bb2 . A2 . Eb3 . D3 . Bb2 A2 .", "A2! . A2 A2 . Eb3 . D3 . Bb3 . A3 G3 Eb3 D3 ."]
}
const strokes = {
  vigil: {
    chu: ["X..x..x...x.x...", "X..x..x...X.xxo."],
    great: "X.......x.......",
    tight: "x.o.x.o.x.o.x.oo",
    rim: "....x.......x..x"
  },
  theme: {
    chu: ["X..xX.x.X..xX.x.", "X..xX.x.X.xxX.xx"],
    great: "X.....x.X.......",
    tight: "XoxoXoxoXoxoXoxx",
    rim: "......x.......x."
  },
  flight: {
    chu: ["X.....x.x...x.x.", "X.....x.x..xx.xx"],
    great: "X.........x.....",
    tight: "x.ox.ox.x.ox.oxo",
    rim: "....X.......X..."
  },
  still: {
    chu: ["................", "................"],
    great: "................",
    tight: "................",
    rim: "................"
  },
  storm: {
    chu: ["X.xxX.xxX.xxX.xX", "X.xxX.xxXxX.XxX."],
    great: "X..X..X.X..X..X.",
    tight: "XxoxXxoxXxoxXxxx",
    rim: "....X.......X.X."
  }
}
const parts = ["vigil", "theme", "flight", "still", "storm"]

function fight() {
  const random = dice("fight")
  const when = clock(random)
  const chorus = stage()
  const deep = stage()
  const small = stage()
  const lute = stage()
  const strings = stage()
  const chu = troupe(random, { hz: 98, fade: 0.36, slap: 0.75 })
  const great = pool(random, blow => drum(random, { hz: 56, fade: 1.25, slap: 0.55, warm: 1.5, blow, drop: 0.4 }))
  const tight = pool(random, blow => shime(random, { hz: 384, blow }), 6)
  const wood = pool(random, blow => rim(random, { hz: 740, blow }), 4)
  for (let bar = 0; bar < bars; bar++) {
    const { chu: pair, great: slow, tight: fast, rim: edge } = strokes[parts[Math.floor(bar / 8)]]
    const at = n => when(bar * 16 + n)
    // The last bar of a part answers itself with a fill.
    const fill = bar % 8 === 7 && bar < 24
    beats(fill ? "X..x..X.xxxxXXXX" : pair[bar % 2], b => chu(chorus, at(b.at), b.blow, 0.5))
    beats(slow, b => deep.add(great(b.blow), at(b.at), 0.75, 0))
    beats(fast, b => small.add(tight(b.blow * random.range(0.85, 1.08)), at(b.at), 0.3, 0.42))
    beats(edge, b => small.add(wood(b.blow), at(b.at), 0.26, -0.45))
  }
  // Out of the stillness: one blow, a pulse, then a roll that swallows the pause between its strokes.
  chu(chorus, when(24 * 16), 1, 0.6)
  deep.add(great(1), when(24 * 16), 0.95)
  for (const [bar, text] of [
    [26, "x..............."],
    [28, "x.......x......."],
    [29, "x...x...x...x..."],
    [30, "x.x.x.x.x.x.x.x."],
    [31, "xxxxxxxxxxxxXXXX"]
  ]) {
    beats(text, b => {
      const grown = ease(28 * 16, 32 * 16, bar * 16 + b.at)
      chu(chorus, when(bar * 16 + b.at), b.blow * (0.45 + 0.65 * grown), 0.55)
      if (bar > 28) small.add(tight(b.blow * grown), when(bar * 16 + b.at), 0.3, 0.42)
    })
  }
  chu(chorus, when(32 * 16), 1, 0.7)

  const pluck = ({ note, at, length, blow }, from, gain = 0.62) =>
    lute.add(
      shamisen(random, { note, seconds: Math.min(1.5, length * step + 0.3), blow: blow * random.range(0.9, 1.05) }),
      when(from + at, 0.0025),
      gain,
      -0.24
    )
  for (let bar = 0; bar < bars; bar++) {
    const part = parts[Math.floor(bar / 8)]
    if (part === "still" || part === "storm" || bar === 11 || bar === 15) continue
    const riff = riffs[roots[bar]][bar % 2]
    // Under the melody the riff keeps to its first half, so that the two never speak at once.
    line(part === "theme" ? riff.replace(/^((?:\S+ ){8}).*$/, "$1- . . . . . . .") : riff, note =>
      pluck(note, bar * 16, part === "flight" ? 0.44 : 0.62)
    )
  }
  line(lower(theme), note => note.length < 9 && note.at >= 32 && pluck(note, 8 * 16, 0.55))
  line(lower(storm), note => {
    pluck(note, 32 * 16, 0.72)
    // Long notes are struck again and again with the back of the plectrum.
    for (let n = 2; n < note.length - 1; n += 1)
      pluck({ ...note, at: note.at + n, length: 1, blow: 0.34 + 0.05 * (n % 2) }, 32 * 16, 0.5)
  })
  line(
    `D3! . . . . . . . . . . . . . . . | D3 . . . . . . . Eb3 . . . . . . .
     D3 . . . Eb3 . . . D3 . . . A3 . . . | D3 . Eb3 . D3 . Eb3 . G3 . A3 . Bb3 A3 G3 Eb3`,
    note => pluck(note, 28 * 16, 0.6)
  )

  const short = (note, at, blow, steps = 0.9) =>
    strings.add(
      bowed(random, { note, seconds: steps * step + 0.09, blow, attack: 0.012, release: 0.08, players: 4, shake: 0 }),
      when(at, 0.004),
      0.95,
      -0.12
    )
  for (let bar = 0; bar < bars; bar++) {
    const part = parts[Math.floor(bar / 8)]
    const root = roots[bar]
    const neighbour = { D: "Eb", G: "A", Eb: "D", Bb: "A", A: "Bb" }[root]
    const pattern = {
      vigil: "",
      theme: "R...r.r.R...n.r.",
      flight: "R..r..r.R..r..n.",
      still: "",
      storm: "RrrrRrrrRrrrRrnr"
    }[part]
    ;[...pattern].forEach((c, i) => {
      if (c === ".") return
      const note = c === "n" ? low(neighbour) : low(root)
      short(note, bar * 16 + i, c === "R" ? 0.95 : 0.66)
      if (part === "storm" && c === "R") short(fifth[root] + 3, bar * 16 + i, 0.6)
    })
  }
  return balance(
    [
      [chorus, { hall: 0.34, near: 0.16 }, -21],
      [deep, { hall: 0.24 }, -23],
      [small, { hall: 0.3, near: 0.2 }, -26],
      [lute, { hall: 0.2, near: 0.16 }, -21.5],
      [strings, { hall: 0.28, near: 0.1 }, -25]
    ],
    -17.5,
    0.75
  )
}

function danger() {
  const random = dice("danger")
  const when = clock(random)
  const strings = stage()
  const bronze = stage()
  const pipe = stage()
  const skins = stage()
  for (let bar = 0; bar < bars; bar += 2) {
    const root = roots[bar]
    const next = roots[bar + 1]
    const seconds = 32 * step + 0.4
    const at = bar * 16 * step - 0.15
    // Two high notes a half step apart, bowed as fast as the arm allows.
    const high = { D: ["A4", "Bb4"], G: ["Bb4", "D5"], Eb: ["Bb4", "D5"], Bb: ["Bb4", "D5"], A: ["A4", "Eb5"] }
    const push = bar >= 32 ? 0.8 : 0.5 + 0.16 * ((bar % 8) / 6)
    strings.add(
      bowed(random, {
        note: high[root][0],
        seconds,
        blow: push,
        attack: 0.9,
        release: 0.5,
        tremolo: 11,
        players: 5,
        shake: 0.3
      }),
      at,
      0.34,
      -0.5
    )
    strings.add(
      bowed(random, {
        note: high[next][1],
        seconds,
        blow: push * 0.9,
        attack: 1.3,
        release: 0.5,
        tremolo: 11.6,
        players: 5,
        shake: 0.3
      }),
      at,
      0.28,
      0.5
    )
    // Basses lean into the second half of every bar.
    for (const [n, note] of [
      [bar, root],
      [bar + 1, next]
    ]) {
      if (n >= 24 && n < 28) continue
      strings.add(
        bowed(random, { note: low(note), seconds: 0.42, blow: 1, attack: 0.02, release: 0.2, players: 5, shake: 0 }),
        when(n * 16 + 10),
        0.6,
        0.1
      )
      strings.add(
        bowed(random, { note: low(note), seconds: 0.6, blow: 1, attack: 0.02, release: 0.3, players: 5, shake: 0 }),
        when(n * 16 + 13),
        0.6,
        0.1
      )
    }
  }
  const open = pool(random, blow => kane(random, { blow }), 4)
  const shut = pool(random, blow => kane(random, { blow, open: false }), 4)
  const tight = pool(random, blow => shime(random, { hz: 432, blow }), 6)
  const great = pool(random, blow => drum(random, { hz: 66, fade: 0.8, slap: 0.7, warm: 1.7, blow, drop: 0.35 }))
  for (let bar = 0; bar < bars; bar++) {
    const still = bar >= 24 && bar < 32
    beats(still ? "o......,........" : "X..x..X...x.....", b =>
      bronze.add(open(b.blow), when(bar * 16 + b.at), 0.15, 0.55)
    )
    beats(still ? "................" : "..o,o,..oo,o.o,o", b =>
      bronze.add(shut(b.blow), when(bar * 16 + b.at), 0.14, 0.55)
    )
    const grown = still ? 0.3 + 0.7 * ease(24, 32, bar) : 1
    beats(still ? "ooxoooxoooxoooxo" : "xooxooxooxooxoxo", b =>
      skins.add(tight(b.blow * grown), when(bar * 16 + b.at), 0.3, -0.4)
    )
    beats(still ? "x.x............." : bar % 4 === 3 ? "..x..x....x.x.xx" : "..x..x....x..x..", b =>
      skins.add(great(b.blow * (still ? 0.7 : 1)), when(bar * 16 + b.at), 0.5, -0.1)
    )
  }
  const cries = `
  . . . . . . . . . . . . . . . .      | A5 . . . . . . . . . . . Bb5 . A5 .
  D5 . . . . . . . . . . . . . . -     | . . . . . . . . . . . . . . . .
  . . . . . . . . D5 . Eb5 . G5 . A5 . | Bb5 . . . . . . . . . A5 . G5 . . .
  A5 . . . . . . . . . . . . . . -     | . . . . . . . . . . . . . . . .`
  line(cries, ({ note, at, length }) => {
    for (const bar of [0, 8])
      pipe.add(
        flute(random, { note, seconds: length * step - 0.03, blow: 0.95, burst: 1, scoop: 160, air: 1.5 }),
        when(bar * 16 + at, 0.01),
        0.3,
        0.28
      )
  })
  line(storm, ({ note, at, length, blow }) => {
    if (note[note.length - 1] < "5") return
    pipe.add(
      flute(random, {
        note,
        seconds: length * step - 0.02,
        blow: 0.8 + 0.2 * blow,
        burst: blow === 1 ? 1 : 0.4,
        scoop: 120,
        air: 1.4
      }),
      when(32 * 16 + at, 0.008),
      0.3,
      0.28
    )
  })
  // Wind rises into every new part.
  for (const bar of [8, 16, 24, 32, 40]) {
    const seconds = (4 * 16 * step) / 2
    for (const pan of [-0.7, 0.7]) {
      const gust = shape(noise(seconds, random), t => (t / seconds) ** 2.6)
      pipe.add(filter(filter(gust, "band", 1100, 0.6), "low", 5000), bar * 16 * step - seconds, 0.2, pan)
    }
  }
  return balance(
    [
      [strings, { hall: 0.42 }, -26],
      [bronze, { hall: 0.4 }, -31],
      [pipe, { hall: 0.6 }, -24],
      [skins, { hall: 0.3, near: 0.15 }, -25]
    ],
    -21,
    0.7
  )
}

/** The rendered length in seconds, which `sound.ts` needs to know. */
export const duelSeconds = length / 48000
export const duel = [
  ["duel-calm", calm],
  ["duel-fight", fight],
  ["duel-danger", danger]
].map(([name, render]) => ({ name, quality: 7.2, render }))
