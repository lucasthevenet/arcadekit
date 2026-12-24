// Measures the encoded sounds, so that a change can be judged without ears: node scripts/audio/inspect.mjs [name ...]
//
// --picture out.png   draws a spectrogram and the wave of each sound, four to a row in the order of the list. Lines
//                     mark 100 Hz, 1 kHz and 10 kHz, ticks mark half seconds, or ten seconds in long sounds.
//
// attack     ms from 10 % to 90 % of the loudest moment       head, tail silence before and after, in ms
// ring       ms to fall by 30 dB from the peak                centroid   Hz at the peak and 60, 200, 600, 1500 ms later
// low        share of energy under 120 Hz                     seam       step from the end of a loop to its start
// 100ms      loudest 100 ms, weighed like the ear, in dB      apart      how different left and right are, 0 to 1
import { execFileSync, spawnSync } from "node:child_process"
import { readdirSync, statSync } from "node:fs"
import { clamp, filter, loudness, rate, spectrum } from "./dsp.mjs"

const folder = new URL("../../public/audio/", import.meta.url).pathname
const args = process.argv.slice(2)
const flag = args.indexOf("--picture")
const picture = flag < 0 ? "" : args.splice(flag, 2)[1]

const size = 2048
function powers(x, at) {
  const re = new Float64Array(size)
  const im = new Float64Array(size)
  for (let i = 0; i < size; i++) re[i] = (x[at + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size))
  spectrum(re, im)
  return re.subarray(0, size / 2).map((v, i) => (v * v + im[i] * im[i]) / ((size * size) / 16))
}
function centroid(x, at) {
  const power = powers(x, at)
  let sum = 0,
    weighed = 0
  for (let i = 1; i < power.length; i++) {
    sum += power[i]
    weighed += (power[i] * i * rate) / size
  }
  return sum < 1e-9 ? "-" : Math.round(weighed / sum)
}
const energy = x => x.reduce((sum, v) => sum + v * v, 0)

const wide = 440
const tall = 270
/** One tile: low notes at the bottom, black at -100 dB, white at -15 dB, and the wave underneath. */
function tile(x) {
  const out = new Uint8Array(wide * tall * 3)
  const plot = tall - 54
  const put = (px, py, r, g, b) => out.set([r, g, b], (py * wide + px) * 3)
  const row = hz => Math.round(plot * (1 - Math.log(hz / 40) / Math.log(18000 / 40)))
  const wave = Array.from({ length: wide }, () => 0)
  for (let i = 0; i < x.length; i++) {
    const px = Math.floor((i / x.length) * wide)
    wave[px] = Math.max(wave[px], Math.abs(x[i]))
  }
  const second = x.length / rate > 12 ? 10 : 0.5
  for (let px = 0; px < wide - 4; px++) {
    const power = powers(x, Math.round((px / wide) * x.length) - size / 4)
    for (let py = 0; py < plot; py++) {
      const [from, to] = [py + 1, py].map(p => (40 * (18000 / 40) ** (1 - p / plot) * size) / rate)
      let top = 0
      for (let k = Math.floor(from); k <= Math.max(from, to - 1); k++) top = Math.max(top, power[k] ?? 0)
      const v = clamp((10 * Math.log10(top + 1e-12) + 100) / 85, 0, 1)
      put(
        px,
        py,
        255 * clamp(v * 2.4 - 0.5, 0, 1),
        255 * clamp(v * 2 - 1, 0, 1),
        255 * clamp(v < 0.45 ? v * 1.6 : 1.3 - v * 1.3 + 3.4 * (v - 0.75), 0, 1)
      )
    }
    const half = Math.round(wave[px] * 24)
    for (let py = -half; py <= half; py++) put(px, tall - 28 + py, 150, 200, 180)
    if (
      Math.floor(((px / wide) * x.length) / rate / second) !==
      Math.floor((((px + 1) / wide) * x.length) / rate / second)
    ) {
      for (let py = 0; py < 8; py++) put(px, plot + py - 4, 255, 255, 255)
    }
  }
  for (const hz of [100, 1000, 10000]) for (let px = 0; px < wide - 4; px += 4) put(px, row(hz), 170, 170, 170)
  return out
}

const pad = (value, width) => String(value).padStart(width)
console.log("name                  kB     s  peak   LUFS  100ms attack  ring  head tail  low  seam apart centroid")
let bytes = 0
const tiles = []
for (const file of readdirSync(folder).sort()) {
  const name = file.replace(".mp3", "")
  if (!file.endsWith(".mp3") || (args.length && !args.some(a => name.startsWith(a)))) continue
  const path = folder + file
  const { size: weight } = statSync(path)
  bytes += weight
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", String(rate), "-"], {
    maxBuffer: 1 << 30
  })
  const both = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4)
  const left = new Float32Array(both.length / 2)
  const right = new Float32Array(both.length / 2)
  const x = new Float32Array(both.length / 2)
  let peak = 0
  for (let i = 0; i < x.length; i++) {
    left[i] = both[2 * i]
    right[i] = both[2 * i + 1]
    x[i] = (left[i] + right[i]) / 2
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]))
  }
  const report = spawnSync("ffmpeg", ["-hide_banner", "-i", path, "-af", "ebur128", "-f", "null", "-"], {
    encoding: "utf8"
  }).stderr
  const whole = /I:\s+(-?[\d.]+) LUFS/.exec(report.slice(report.lastIndexOf("Summary")))?.[1] ?? "-"
  const hop = rate / 4000
  const envelope = Array.from({ length: Math.ceil(x.length / hop) }, (_, i) => {
    let top = 0
    for (let k = i * hop; k < Math.min(x.length, (i + 1) * hop); k++) top = Math.max(top, Math.abs(x[k]))
    return top
  })
  const top = envelope.reduce((a, b) => Math.max(a, b), 0)
  const loudest = envelope.indexOf(top)
  const ninety = envelope.findIndex(v => v >= 0.9 * top)
  const ten = envelope.findIndex(v => v >= 0.1 * top)
  const ring = envelope.findLastIndex(v => v >= top * 0.0316)
  const head = envelope.findIndex(v => v >= 0.002)
  const tail = envelope.length - 1 - envelope.findLastIndex(v => v >= 0.002)
  const low = energy(filter(filter(x.slice(), "low", 120), "low", 120)) / energy(x)
  const side = energy(left.map((v, i) => (v - right[i]) / 2))
  const colours = [0, 60, 200, 600, 1500].map(ms => centroid(x, loudest * hop + (ms * rate) / 1000)).join(" ")
  console.log(
    name.padEnd(18),
    pad((weight / 1024).toFixed(1), 6),
    pad((x.length / rate).toFixed(2), 5),
    pad(peak.toFixed(2), 5),
    pad(whole, 6),
    pad(loudness({ left, right }).peak.toFixed(1), 6),
    pad(((ninety - ten) / 4).toFixed(1), 6),
    pad(Math.round((ring - loudest) / 4), 5),
    pad(Math.round(head / 4), 5),
    pad(Math.round(tail / 4), 4),
    pad(low.toFixed(2), 4),
    pad(Math.abs(x[0] - x[x.length - 1]).toFixed(3), 5),
    pad((side / (side + energy(x))).toFixed(2), 5),
    "",
    colours
  )
  if (picture) tiles.push(tile(x))
}
console.log(`${(bytes / 1048576).toFixed(2)} MB`)
if (picture && tiles.length) {
  const columns = Math.min(4, tiles.length)
  const rows = Math.ceil(tiles.length / columns)
  const sheet = Buffer.alloc(columns * wide * rows * tall * 3)
  tiles.forEach((pixels, i) => {
    for (let py = 0; py < tall; py++) {
      sheet.set(
        pixels.subarray(py * wide * 3, (py + 1) * wide * 3),
        ((Math.floor(i / columns) * tall + py) * columns + (i % columns)) * wide * 3
      )
    }
  })
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-s",
      `${columns * wide}x${rows * tall}`,
      "-i",
      "-",
      picture
    ],
    { input: sheet }
  )
}
