import { dice, ease, Stereo } from "./dsp.mjs"
import { balance } from "./score.mjs"
import { bell, block, drum } from "./struck.mjs"
import { bowed, flute, koto, pitch, reeds } from "./sung.mjs"
import { lap } from "./water.mjs"

/**
 * The title: the mode of the duel with nobody in it yet. Seventy-two seconds of a drone, a koto that leaves long gaps
 * and a flute that answers. There is no beat. Times are in seconds, written the way a player would breathe them.
 */
const seconds = 72
const silk = [
  [0.7, "D3", 0.7],
  [0.86, "A3", 0.5],
  [1.05, "D4", 0.6],
  [3.4, "A4", 0.7, "press"],
  [5.0, "Bb4", 0.45],
  [5.36, "A4", 0.4],
  [6.9, "G4", 0.5],
  [8.1, "Eb4", 0.55, "press"],
  [10.0, "D4", 0.5],
  [12.6, "D3", 0.5],
  [12.78, "D4", 0.4],
  [14.1, "Eb4", 0.36],
  [14.5, "G4", 0.4],
  [14.86, "A4", 0.46],
  [15.2, "D5", 0.6, "press"],
  [23.4, "G3", 0.55],
  [23.56, "D4", 0.42],
  [23.74, "Bb4", 0.5],
  [26.0, "A4", 0.4],
  [26.5, "G4", 0.36],
  [30.6, "Eb3", 0.6],
  [30.76, "Bb3", 0.45],
  [30.95, "G4", 0.5],
  [32.6, "A4", 0.42],
  [33.0, "Bb4", 0.42],
  [33.4, "D5", 0.55, "press"],
  [35.6, "Bb4", 0.4],
  [36.1, "A4", 0.4],
  [37.3, "G4", 0.36],
  [38.6, "A4", 0.5, "press"],
  [43.2, "A2", 0.6],
  [43.38, "Eb4", 0.45],
  [43.58, "A4", 0.5],
  [47.8, "D5", 0.6, "press"],
  [49.3, "Eb5", 0.5],
  [49.65, "D5", 0.42],
  [51.0, "Bb4", 0.46],
  [52.0, "A4", 0.5],
  [53.9, "G4", 0.4],
  [54.4, "Eb4", 0.4],
  [55.8, "D4", 0.55, "press"],
  [59.0, "D3", 0.6],
  [59.14, "A3", 0.45],
  [59.3, "D4", 0.42],
  [59.48, "Eb4", 0.4],
  [59.68, "A4", 0.42],
  [59.9, "D5", 0.5],
  [66.2, "A3", 0.36],
  [67.6, "Bb3", 0.34],
  [68.1, "A3", 0.3]
]
const breath = [
  [16.6, "A4", 3.6],
  [20.25, "Bb4", 0.5],
  [20.8, "A4", 1.7],
  [26.9, "D5", 2.6],
  [29.55, "Eb5", 0.42],
  [30.0, "D5", 1.5],
  [31.7, "Bb4", 0.7],
  [32.45, "A4", 2.2],
  [39.6, "G4", 1.1],
  [40.75, "A4", 0.6],
  [41.4, "D5", 3.4],
  [44.9, "Bb4", 0.8],
  [45.75, "A4", 2.4],
  [56.6, "A4", 1.2],
  [57.85, "G4", 0.7],
  [58.6, "Eb4", 1.1],
  [59.8, "D4", 4.2]
]
const chords = [
  [0, 19, ["D2", "A2"], ["A4", "D5", "G5", "A5"]],
  [17, 19, ["G2", "D3"], ["G4", "Bb4", "D5", "A5"]],
  [34, 18, ["Eb2", "Bb2"], ["G4", "Bb4", "D5", "Eb5"]],
  [50, 24, ["D2", "A2"], ["A4", "D5", "Eb5", "A5"]]
]

function render() {
  const random = dice("title")
  const stage = () => new Stereo(seconds * 48000, true)
  const strings = stage()
  const plucked = stage()
  const pipe = stage()
  for (const [at, long, roots, reed] of chords) {
    roots.forEach((note, i) =>
      strings.add(
        bowed(random, { note, seconds: long, blow: 0.34, attack: 5, release: 5.5, players: 5, shake: 0.5 }),
        at,
        i ? 0.5 : 0.7,
        i ? 0.35 : -0.35
      )
    )
    for (const pan of [-0.6, 0.6]) strings.add(reeds(random, { notes: reed, seconds: long, blow: 0.3 }), at, 0.22, pan)
  }
  for (const [at, note, blow, press] of silk) {
    // A pressed note starts under its pitch, is drawn up to it and trembles as it fades.
    const bend =
      press && (t => -100 * (1 - ease(0.02, 0.16, t)) + 20 * ease(0.5, 1.3, t) * Math.sin(2 * Math.PI * 4.7 * t))
    plucked.add(koto(random, { note, seconds: 5, blow, bend }), at + random.gauss() * 0.008, 0.85, 0.2)
  }
  for (const [at, note, long] of breath)
    pipe.add(
      flute(random, {
        note,
        seconds: long,
        blow: 0.6,
        burst: long > 1.5 ? 0.75 : 0.25,
        scoop: long > 1.5 ? 130 : 50,
        air: 1.35
      }),
      at,
      0.42,
      -0.24
    )
  for (const [at, note] of [
    [0, "D5"],
    [36, "A5"]
  ])
    plucked.add(bell(random, { hz: pitch(note), fade: 8, beat: 0.8, soft: 0.5, tilt: 0.8, seconds: 7 }), at, 0.2, -0.45)
  // Somewhere a bamboo pipe fills with water and tips over.
  for (const at of [28.6, 64.2]) {
    plucked.add(block(random, { hz: 392, hard: 0.6 }), at, 0.4, 0.75)
    plucked.add(block(random, { hz: 385, hard: 0.7 }), at + 0.19, 0.13, 0.75)
    plucked.add(lap(random, 0.8), at - 0.5, 0.16, 0.75)
  }
  for (const [at, blow] of [
    [0, 0.5],
    [43.2, 0.4],
    [59, 0.5]
  ])
    plucked.add(drum(random, { hz: 55, fade: 2.2, slap: 0.2, warm: 1, blow }), at, 0.5)
  return balance(
    [
      [plucked, { hall: 0.5, near: 0.1 }, -22],
      [pipe, { hall: 0.7 }, -24],
      [strings, { hall: 0.5 }, -31]
    ],
    -21,
    0.75
  )
}

export const title = [{ name: "title", quality: 7.2, render }]
