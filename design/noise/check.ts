/**
 * Proves what DESIGN.md says. `node check.ts` runs every part side by side and then the cost alone. `node check.ts seams`
 * runs one part, and `node check.ts measure` finds the numbers of the table in Noise.ts.
 */
import { spawn } from "node:child_process"
import { performance } from "node:perf_hooks"
import { fileURLToPath } from "node:url"
import * as Noise from "./Noise.ts"
import { expected, found } from "./bits.ts"

type At = (seed: number, pattern: Noise.Pattern, x: number, y: number, z: number) => number
const kinds = ([["simplex", Noise.simplex], ["value", Noise.value]] as const).flatMap(([name, noise]) => [
  { name: `${name} 1D`, n: 1, at: ((s, p, x) => noise(s, p, x)) as At },
  { name: `${name} 2D`, n: 2, at: ((s, p, x, y) => noise(s, p, x, y)) as At },
  { name: `${name} 3D`, n: 3, at: ((s, p, x, y, z) => noise(s, p, x, y, z)) as At }
])
function claim(holds: boolean, text: string) {
  if (!holds) process.exitCode = 1
  console.log(`${holds ? "ok  " : "FAIL"} ${text}`)
}
/** Places come from a generator that has nothing to do with the noise. */
let state = 1n
const random = () => { state = state * 6364136223846793005n + 1442695040888963407n & 0xffff_ffff_ffff_ffffn; return Number(state >> 32n) / 2 ** 32 }
/** A straight line in any direction, so that it follows no axis of the noise. */
function line(n: number, far = 1000) {
  let way: number[], length: number
  do {
    way = [random() * 2 - 1, n > 1 ? random() * 2 - 1 : 0, n > 2 ? random() * 2 - 1 : 0]
    length = Math.sqrt(way.reduce((sum, a) => sum + a * a, 0))
  } while (length > 1 || length < 0.1)
  const from = [random() * far, random() * far, random() * far]
  return (t: number) => from.map((a, i) => a + t * way[i]! / length) as [number, number, number]
}
/** The square of the height before the curve of `noise`. The mean of it is a quarter for every kind and number of octaves. */
const before = (v: number) => Math.sqrt(v ** 4 / (1 - v ** 4))
/**
 * How far one hilltop is from the next, in sizes. On a line that is the length for each top. On a plane and in space it is
 * the edge of the square or the cube that each top has to itself.
 */
function apart(n: number, at: At) {
  const fine = 20, side = [400_000, 1200, 130][n - 1]!, depth = n > 1 ? side : 1, layers = n > 2 ? side : 1
  const heights = new Float64Array(side * depth * layers), near: number[] = []
  const reach = [0, 1, 2].map(i => i < n ? [-1, 0, 1] : [0])
  for (const a of reach[0]!) for (const b of reach[1]!) for (const c of reach[2]!) if (a || b || c) near.push((c * depth + b) * side + a)
  let tops = 0, places = 0
  for (let seed = 0; seed < (n === 1 ? 1 : n === 2 ? 4 : 12); seed++) {
    for (let z = 0, i = 0; z < layers; z++) for (let y = 0; y < depth; y++) for (let x = 0; x < side; x++) heights[i++] = at(seed, { size: fine }, x, y, z)
    for (let z = n > 2 ? 1 : 0; z < (n > 2 ? side - 1 : 1); z++) for (let y = n > 1 ? 1 : 0; y < (n > 1 ? side - 1 : 1); y++) for (let x = 1; x < side - 1; x++) {
      const i = (z * depth + y) * side + x, h = heights[i]!
      places++
      if (near.every(by => by < 0 ? heights[i + by]! < h : heights[i + by]! <= h)) tops++
    }
  }
  return (places / tops) ** (1 / n) / fine
}
const percent = (part: number) => `${(100 * part).toFixed(1)} %`

const parts: Record<string, () => void> = {
  measure() {
    for (const { name, n, at } of kinds) {
      let squares = 0
      for (let i = 0; i < 1_500_000; i++) squares += before(at(i % 1000, { size: 1 }, random() * 1000, random() * 1000, random() * 1000))
      console.log(`     ${name}: multiply its spread by ${(2 * Math.sqrt(squares / 1_500_000)).toFixed(4)}, and its cells by ${apart(n, at).toFixed(4)}`)
    }
  },
  range() {
    let most = 0
    for (const { name, n, at } of kinds) for (const octaves of [1, 5]) {
      const all: number[] = []
      let squares = 0
      for (let i = 0; i < 1000; i++) {
        const place = line(n)
        for (let k = 0; k < 500; k++) {
          const v = at(i, { size: 40, octaves }, ...place(k * 2))
          all.push(v)
          squares += before(v)
        }
      }
      all.sort((a, b) => a - b)
      const above = all.filter(v => v > 0.4).length / all.length, high = all.at(-1)!, spread = Math.sqrt(squares / all.length)
      most = Math.max(most, high, -all[0]!)
      claim(Math.abs(spread - 0.5) < 0.02 && above > 0.18 && above < 0.27,
        `${name}, octaves: ${octaves}, ${percent(above)} above 0.4, 98 of 100 within ${all[Math.floor(0.99 * all.length)]!.toFixed(2)}, ` +
        `highest ${high.toFixed(2)}, ${spread.toFixed(3)} before the curve`)
    }
    for (const { at } of kinds) for (let i = 0; i < 300_000; i++)
      most = Math.max(most, Math.abs(at(i, { size: 1, octaves: 1 + i % 16 }, random() * 1e6, random() * 1e6, random() * 1e6)))
    claim(most < 1, `the largest of 7.8 million samples is ${most.toFixed(4)}`)
    for (const { name, at } of kinds) {
      let there = 0, everywhere = 0
      for (let seed = 0; seed < 200_000; seed++) {
        there += at(seed, { size: 1 }, 0, 0, 0) ** 2
        everywhere += at(7, { size: 1 }, random() * 5000, random() * 5000, random() * 5000) ** 2
      }
      const a = Math.sqrt(there / 200_000), b = Math.sqrt(everywhere / 200_000)
      claim(Math.abs(a - b) < 0.006, `${name}: at 0 of 200,000 seeds it spreads as over space, ${a.toFixed(3)} and ${b.toFixed(3)}`)
    }
  },
  size() {
    for (const { name, n, at } of kinds) {
      const far = apart(n, at)
      claim(Math.abs(far - 1) < 0.03, `${name}: one hilltop is ${far.toFixed(3)} sizes from the next`)
    }
  },
  /** With a step, the slope grows as the distance shrinks. */
  seams() {
    for (const { name, n, at } of kinds) {
      const steepest = (step: number) => {
        let most = 0
        for (let i = 0; i < 40; i++) {
          const place = line(n)
          let was = at(i, { size: 1 }, ...place(0))
          for (let k = 1; k <= 100_000; k++) {
            const v = at(i, { size: 1 }, ...place(k * step))
            most = Math.max(most, Math.abs(v - was))
            was = v
          }
        }
        return most / step
      }
      const rough = steepest(1e-2), fine = steepest(1e-4)
      claim(fine < rough * 1.03, `${name}: the steepest slope is ${rough.toFixed(2)} over 0.01 sizes and ${fine.toFixed(2)} over 0.0001`)
    }
    // Where the number of a cell passes 0, 2^31 and 2^32, along the way (t, t, t).
    const cells = [0.91 / 13 * (5 + 17 * 0.3660254037844386), 0.77 * Math.sqrt(3), 0.795 * 2, 3, Math.sqrt(5), Math.cbrt(7)]
    let most = 0
    for (const [k, { at }] of kinds.entries()) for (const cell of [-(2 ** 32), -(2 ** 31), 0, 2 ** 31, 2 ** 32]) {
      let was: number | undefined
      for (let t = -3; t < 3; t += 0.0005) {
        const p = cell / cells[k]! + t, v = at(3, { size: 1 }, p, p, p)
        if (was !== undefined) most = Math.max(most, Math.abs(v - was))
        was = v
      }
    }
    claim(most < 0.0005 * 14 * Math.sqrt(3), `over the cells 0, 2^31, 2^32 and their negatives the largest step is ${most.toFixed(4)} for 0.0005 sizes`)
  },
  beat() {
    const z: number[] = []
    let was = 0
    for (let x = 0; x < 1500; x += 1e-3) {
      const v = Noise.simplex(3, { size: 1 }, x)
      if (x > 0 && (v < 0) !== (was < 0)) z.push(x)
      was = v
    }
    let most = 0
    for (let often = 0.5; often < 4; often += 0.1 / 1500) {
      let c = 0, s = 0
      for (const x of z) { c += Math.cos(2 * Math.PI * x * often); s += Math.sin(2 * Math.PI * x * often) }
      most = Math.max(most, Math.hypot(c, s) / z.length)
    }
    claim(most < 0.4, `simplex 1D: the strongest beat in where it is 0 is ${most.toFixed(2)}, where 1 is a metronome`)
  },
  seeds() {
    const pattern = { size: 1, octaves: 3 }, side = 120
    type Flat = (x: number, y: number) => number
    const field = (f: Flat) => Float64Array.from({ length: side * side }, (_, i) => f(i % side * 0.71, Math.floor(i / side) * 0.71))
    const alike = (a: Float64Array, b: Float64Array) => {
      let xy = 0, xx = 0, yy = 0
      for (let i = 0; i < a.length; i++) { xy += a[i]! * b[i]!; xx += a[i]! ** 2; yy += b[i]! ** 2 }
      return Math.abs(xy / Math.sqrt(xx * yy))
    }
    for (const [name, noise] of [["simplex", Noise.simplex], ["value", Noise.value]] as const) {
      let most = 0
      for (let seed = -50; seed < 50; seed++) {
        const a = field((x, y) => noise(seed, pattern, x, y))
        for (const other of [seed + 1, seed + 2, seed + 2 ** 22, seed + 2 ** 32, -seed - 1000]) most = Math.max(most, alike(a, field((x, y) => noise(other, pattern, x, y))))
      }
      claim(most < 0.05, `${name}: 500 pairs of near seeds have at most ${most.toFixed(3)} in common, where 1 is the same`)
    }
    // One place over many seeds, near 0. Without the salt, kinds and dimensions could share their cells there.
    let most = 0
    const near = kinds.map(({ at }) => Float64Array.from({ length: 20_000 }, (_, seed) => at(seed, { size: 1 }, 0.03, 0.02, 0)))
    for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) most = Math.max(most, alike(near[i]!, near[j]!))
    claim(most < 0.03, `any two of the six kinds and dimensions of one seed have at most ${most.toFixed(3)} in common`)
    // What `nextIntUnsafe` in `internal/node/tree.ts` makes out of 32 random bits.
    const drawn = Array.from({ length: 50_000 }, () => Math.floor(random() * (2 * Number.MAX_SAFE_INTEGER + 1)) + Number.MIN_SAFE_INTEGER)
    const worlds = (seed: (n: number) => number) => new Set(drawn.map(n => Noise.simplex(seed(n), { size: 1 }, 0.3, 0.7))).size
    const all = worlds(n => n), cut = worlds(n => n >>> 0), draws = new Set(drawn).size
    claim(all > draws * 0.999 && cut <= 1024, `${draws} seeds of Random.nextInt in a match give ${all} worlds, and ${cut} if the noise kept only 32 bits of them`)
  },
  bits() {
    claim(JSON.stringify(found()) === JSON.stringify(expected), `the fingerprints are ${JSON.stringify(found())}`)
  },
  edges() {
    const refused = (run: () => unknown) => { try { run(); return false } catch (error) { return error instanceof RangeError } }
    const any = Noise.simplex as (...all: unknown[]) => number, p = { size: 1 }
    const bad: Record<string, unknown[]> = {
      "NaN": [1, p, NaN], "Infinity": [1, p, 0, Infinity], "a y that is undefined": [1, p, 0, undefined], "a z that is undefined": [1, p, 0, 0, undefined],
      "no place": [1, p], "four coordinates": [1, p, 0, 0, 0, 0], "a place that overflows": [1, { size: 1e-300 }, 1e300], "the seed 0.5": [0.5, p, 0],
      "the seed 2^53": [2 ** 53, p, 0], "size 0": [1, { size: 0 }, 0], "size -1": [1, { size: -1 }, 0], "no size": [1, {}, 0],
      "0 octaves": [1, { size: 1, octaves: 0 }, 0], "1.5 octaves": [1, { size: 1, octaves: 1.5 }, 0], "17 octaves": [1, { size: 1, octaves: 17 }, 0]
    }
    const passed = Object.entries(bad).filter(([, all]) => !refused(() => any(...all))).map(([name]) => name)
    claim(passed.length === 0, `a RangeError for ${Object.keys(bad).join(", ")}${passed.length ? `. NOT REFUSED: ${passed.join(", ")}` : ""}`)
    claim(kinds.every(({ at }) => Object.is(at(3, p, -0, -0, -0), at(3, p, 0, 0, 0)) && Object.is(at(-0, p, 0.3, 0, 0), at(0, p, 0.3, 0, 0))), "-0 is 0, as a place and as a seed")
    let zeros = 0
    for (const { at } of kinds) for (const size of [1, 2, 24]) for (let i = 0; i < 2000; i++) if (at(5, { size }, i, i % 7, i % 11) === 0) zeros++
    claim(zeros === 0, "none of 36,000 whole-number places is 0")
    claim(kinds.every(({ at }) => Math.abs(at(1, { size: 1 }, 1e300, 1e300, 1e300)) <= 1), "at 1e300 the result is still from -1 to 1")
  },
  cost() {
    let sink = 0
    for (const { name, at } of kinds) for (const octaves of [1, 5]) {
      const rounds: number[] = [], pattern = { size: 200, octaves }
      for (let r = 0; r < 12; r++) {
        const start = performance.now()
        for (let i = 0; i < 200_000; i++) sink += at(1, pattern, i * 0.7, i * 0.3, i * 0.1)
        if (r > 2) rounds.push((performance.now() - start) * 5)
      }
      rounds.sort((a, b) => a - b)
      console.log(`     ${name}, octaves: ${octaves}, ${rounds[4]!.toFixed(0)} ns, from ${rounds[0]!.toFixed(0)} to ${rounds[8]!.toFixed(0)}`)
    }
    const chunk: number[] = [], hills = { size: 200, octaves: 5 }
    for (let r = 0; r < 60; r++) {
      const start = performance.now()
      for (let x = 0; x < 64; x++) for (let z = 0; z < 64; z++) sink += Noise.simplex(7, hills, r * 64 + x, z)
      chunk.push(performance.now() - start)
    }
    chunk.sort((a, b) => a - b)
    claim(sink !== 0, `a chunk of 64 by 64 heights with 5 octaves takes ${chunk[30]!.toFixed(2)} ms, the median of 60`)
  }
}

const only = process.argv[2]
if (only) parts[only]!()
else {
  const run = (part: string) => new Promise<void>(done => {
    let text = ""
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), part])
    child.stdout.on("data", data => text += data)
    child.stderr.on("data", data => text += data)
    child.on("close", code => { console.log(`\n${part}\n${text.trimEnd()}`); if (code) process.exitCode = 1; done() })
  })
  // Two at a time, so that a shared machine is not busy with nothing else. The cost comes last and alone.
  const left = ["range", "size", "seams", "beat", "seeds", "bits", "edges"]
  const worker = async () => { for (let part = left.shift(); part; part = left.shift()) await run(part) }
  await Promise.all([worker(), worker()])
  await run("cost")
  console.log(process.exitCode ? "\nNot every claim holds" : "\nEvery claim holds")
}
