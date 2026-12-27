/**
 * Measures the browser behaviour that the design depends on, in Chromium with its autoplay rule on.
 *
 * Run it from the root of the repository with `node design/audio/prototype/prove.ts`. It needs `pnpm build` once. With
 * numbers it runs only those parts, such as `prove.ts 1 5`.
 */
import { fileURLToPath } from "node:url"
import { mkdirSync } from "node:fs"
import { chromium, type Page } from "playwright"
import { createServer } from "vite"
import { noise, tone, wav } from "./signals.ts"
import { port } from "./port.ts"
import { chromiumPath } from "../../../packages/arcadekit/test/chromium.ts"

const rate = 48_000, failures: string[] = []
const here = fileURLToPath(new URL(".", import.meta.url)), repository = fileURLToPath(new URL("../../../", import.meta.url))
const clip = noise(rate * 2), quiet = clip.map(sample => sample / 4)
const files: Record<string, Int16Array> = {
  noise: quiet, calm: quiet, inverse: quiet.map(sample => -sample),
  shot: tone(3000, 0.05, 0.3, rate), boost: tone(3000, 0.05, 0.3, rate), siren: tone(1000, 1, 0.5, rate), chase: new Int16Array(rate * 2)
}
const sound = (samples: Int16Array) => Buffer.from(wav(samples, rate))

const server = await createServer({
  root: here + "web", publicDir: repository + "examples/ion-rush/public", plugins: [port], logLevel: "error",
  server: { port: 0, fs: { allow: [repository] } }
})
await server.listen()
const url = server.resolvedUrls!.local[0]!
const browser = await chromium.launch({ executablePath: chromiumPath, args: ["--autoplay-policy=document-user-activation-required"] })

const say = (text: string) => console.log(text)
const check = (what: string, passed: boolean) => {
  say(`  ${passed ? "ok  " : "FAIL"} ${what}`)
  if (!passed) failures.push(what)
}
const parts = process.argv.slice(2)
const part = async (number: number, text: string, run: () => Promise<void>) => {
  if (parts.length > 0 && !parts.includes(String(number))) return
  say(`\n${number}. ${text}`)
  await run()
}
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function open(path: string, silent: readonly string[] = [], ready: (message: string) => boolean = () => false) {
  const context = await browser.newContext({ viewport: { width: 640, height: 360 } }), page = await context.newPage()
  page.on("pageerror", error => { failures.push(String(error)); say(`  FAIL ${error}`) })
  page.on("console", message => { if (message.type() === "error") say(`  console: ${message.text().slice(0, 400)}`) })
  for (const [name, samples] of Object.entries(files)) {
    await page.route(`**/${name}.wav`, route => route.fulfill({
      body: sound(silent.includes(name) ? new Int16Array(rate) : samples), contentType: "audio/wav"
    }))
  }
  const waits = path.startsWith("?") ? page.waitForEvent("console", message => ready(message.text())) : undefined
  await page.goto(url + path)
  await waits
  return page
}
const pageOf = async (name: string, silent?: readonly string[]) => {
  // The page says when, because anything we ask it, even for its title, would count as a gesture.
  return open(`?page=${name}`, silent, message => message === "Ready")
}
interface Tape { readonly left: number[]; readonly right: number[]; readonly state: string }
const tape = (page: Page, from = 0): Promise<Tape> => page.evaluate(`(() => {
  const { left, right, context } = (globalThis.proof ?? globalThis).tape
  return { left: left.slice(${from}), right: right.slice(${from}), state: context.state }
})()`)
const length = (page: Page): Promise<number> => page.evaluate("(globalThis.proof ?? globalThis).tape.left.length")

const first = (samples: readonly number[]) => samples.findIndex(sample => sample !== 0)
const peak = (samples: readonly number[]) => samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0)
const loud = (samples: readonly number[]) => Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length)
const level = (samples: readonly number[]) => loud(samples) < 1e-6 ? "silent" : `${(20 * Math.log10(loud(samples))).toFixed(1)} dB`
/** How loud a part of the spectrum is, averaged over short windows. */
function band(samples: readonly number[], from: number, to: number) {
  const size = 512
  let sum = 0
  for (let start = 0; start + size <= samples.length; start += size) {
    for (let bin = Math.round(from * size / rate); bin <= Math.round(to * size / rate); bin++) {
      let re = 0, im = 0
      for (let i = 0; i < size; i++) {
        re += samples[start + i]! * Math.cos(2 * Math.PI * bin * i / size)
        im += samples[start + i]! * Math.sin(2 * Math.PI * bin * i / size)
      }
      sum += re * re + im * im
    }
  }
  return 10 * Math.log10(sum / Math.floor(samples.length / size))
}
/** Where in the clip a piece of the tape comes from, and how alike they are. */
function placeOf(piece: readonly number[], original: Int16Array) {
  let best = { at: -1, alike: -1 }
  const power = Math.sqrt(piece.reduce((sum, sample) => sum + sample * sample, 0))
  for (let at = 0; at < original.length; at++) {
    let sum = 0, own = 0
    for (let i = 0; i < 256; i++) {
      const sample = original[(at + i) % original.length]!
      sum += piece[i]! * sample
      own += sample * sample
    }
    const alike = sum / (power * Math.sqrt(own))
    if (alike > best.alike) best = { at, alike }
  }
  return best
}

say(`Chromium ${browser.version()}, --autoplay-policy=document-user-activation-required`)

await part(1, "Before and after the first click", async () => {
  const page = await pageOf("unlock")
  await page.mouse.click(200, 200)
  const before = await page.evaluate("proof.locked")
  say(`  before the click: ${(before as string[]).join(", ")}`)
  check("nothing sounds while locked, and all three shots are reported as missed",
    JSON.stringify(before) === JSON.stringify(["suspended", "0 samples played", "activated: false", "missed", "missed", "missed"]))
  await wait(900)
  const { left, right, state } = await tape(page), l = first(left), r = first(right), n = 24_000
  const off = Math.max(...Array.from({ length: n }, (_, i) => Math.abs(left[l + i]! - quiet[i]! / 32768)))
  say(`  clicked: context ${state}, left starts at sample ${l}, right at ${r}`)
  say(`  the next ${n} samples differ from the start of the clip by ${off.toExponential(1)} at most`)
  check("both sounds that are on start on the same sample", l >= 0 && l === r)
  check("they start from their beginning, and no missed shot is in them", off < 1e-3)
  const from = await length(page)
  await page.evaluate("proof.shoot()")
  await wait(400)
  const after = await tape(page, from)
  check("a shot after the click is heard", band(after.left, 2800, 3200) > band(left.slice(l, l + n), 2800, 3200) + 6)
  await page.context().close()

  const naive = await pageOf("naive")
  await naive.mouse.click(200, 200)
  await wait(500)
  const burst = await tape(naive)
  say(`  without the rule: three shots 150 ms apart give one burst with peak ${peak(burst.left).toFixed(2)}, one shot has ${(peak([...files.shot!]) / 32768).toFixed(2)}`)
  check("plain start() calls do burst, so the rule is needed", peak(burst.left) > 2.5 * peak([...files.shot!]) / 32768)
  await naive.context().close()
})

await part(2, "Layers stay in step", async () => {
  const page = await pageOf("step")
  await page.mouse.click(200, 200)
  await wait(600)
  const heard = async (label: string, change: string, settle: number) => {
    await page.evaluate(change)
    await wait(settle)
    const from = await length(page)
    await wait(300)
    const { left } = await tape(page, from)
    say(`  ${label.padEnd(34)} ${level(left)}`)
    return left
  }
  const alone = await heard("calm alone", "proof.heat = 0", 300)
  const both = await heard("calm and its inverse, half each", "proof.heat = 0.5", 400)
  check("two layers cancel, so no sample is between them", loud(both) < loud(alone) / 1000)
  await heard("calm alone again", "proof.heat = 0", 400)

  const start = await length(page)
  await page.evaluate("proof.paused = true")
  await wait(500)
  await page.evaluate("proof.paused = false")
  await wait(500)
  const { left } = await tape(page, start - 4800), silent = left.findIndex((_, i) => i % 128 === 0 && peak(left.slice(i, i + 4800)) < 1e-9)
  const again = left.findIndex((sample, i) => i > silent && sample !== 0)
  const a = silent - 4800, b = again + 4800
  const was = placeOf(left.slice(a, a + 256), quiet), is = placeOf(left.slice(b, b + 256), quiet)
  const played = (is.at - was.at + quiet.length) % quiet.length, passed = b - a
  say(`  paused: silent for ${((again - silent) / rate * 1000).toFixed(0)} ms. ${(passed / rate * 1000).toFixed(0)} ms passed on the tape and ${(played / rate * 1000).toFixed(0)} ms in the music`)
  check("the pause held the place in the music", Math.abs(passed - played - (again - silent)) < rate * 0.06)
  const still = await heard("half each after the pause", "proof.heat = 0.5", 400)
  const after = await heard("calm alone", "proof.heat = 0", 400)
  check("the layers still cancel after a pause, and still play", loud(still) < loud(alone) / 1000 && loud(after) > loud(alone) / 2)
  await page.evaluate("proof.tape.context.suspend()")
  await wait(300)
  await page.evaluate("proof.tape.context.resume()")
  const resumed = await heard("half each after the device slept", "proof.heat = 0.5", 400)
  const woken = await heard("calm alone", "proof.heat = 0", 400)
  check("the layers still cancel after the device slept, and still play", loud(resumed) < loud(alone) / 1000 && loud(woken) > loud(alone) / 2)
  await page.context().close()
})

for (const [shape, name] of [["nodes", "game"], ["bank", "bank"]] as const) {
  await part(3, `A siren that drives past a camera that flies the other way (${shape})`, async () => {
    const page = await pageOf(name, ["calm"])
    await page.mouse.click(200, 200)
    await wait(4200)
    const { left, right } = await tape(page), size = rate / 2, start = first(left), sides: number[] = [], levels: number[] = []
    say("  seconds   left      right     side")
    for (let at = start; at + size <= left.length && sides.length < 8; at += size) {
      const l = loud(left.slice(at, at + size)), r = loud(right.slice(at, at + size)), side = (r - l) / (r + l)
      sides.push(side)
      levels.push(Math.hypot(l, r))
      say(`  ${((at - start) / rate).toFixed(1).padEnd(9)} ${l.toFixed(4)}    ${r.toFixed(4)}    ${side < -0.15 ? "left" : side > 0.15 ? "right" : "middle"}`)
    }
    const nearest = levels.indexOf(Math.max(...levels))
    check("it comes from the left and leaves to the right", sides[0]! < -0.3 && sides.at(-1)! > 0.3)
    check("the side changes step by step", sides.every((side, i) => i === 0 || side > sides[i - 1]! - 0.02))
    check("it is loudest when it passes", nearest > 0 && nearest < levels.length - 1)
    await page.context().close()
  })

  await part(4, `The pause menu muffles the music (${shape})`, async () => {
    const page = await pageOf(name, ["siren"])
    await page.mouse.click(200, 200)
    await wait(1500)
    const hear = async (label: string) => {
      const from = await length(page)
      await wait(400)
      const { left } = await tape(page, from), low = band(left, 100, 300), high = band(left, 4000, 6000)
      say(`  ${label.padEnd(12)} 100 to 300 Hz ${low.toFixed(1)} dB, 4 to 6 kHz ${high.toFixed(1)} dB, ${await page.locator("p").textContent()}`)
      return { low, high }
    }
    const race = await hear("race")
    await page.keyboard.press("KeyP")
    await wait(600)
    const pause = await hear("pause")
    await page.keyboard.press("KeyP")
    await wait(600)
    const again = await hear("race again")
    check("the highs go", race.high - pause.high > 30)
    check("the lows only get quieter by the gain of the mix", Math.abs(race.low - pause.low - 6) < 3)
    check("closing the menu brings all of it back", Math.abs(race.high - again.high) < 2)
    await page.context().close()
  })
}

await part(5, "Ion Rush with the ported files", async () => {
  const page = await open("ion-rush.html")
  await page.locator("button.primary").waitFor()
  await wait(1500)
  const hear = async (label: string, ms = 600) => {
    const from = await length(page)
    await wait(ms)
    const { left, right } = await tape(page, from), all = left.map((sample, i) => (sample + right[i]!) / 2)
    say(`  ${label.padEnd(26)} ${level(all)}`)
    return loud(all)
  }
  const { state, left } = await tape(page)
  say(`  title, before any key       context ${state}, ${left.length} samples`)
  await page.keyboard.press("Enter")
  await wait(4500)
  const race = await hear("race", 1500)
  mkdirSync(here + "output", { recursive: true })
  await page.screenshot({ path: here + "output/ion-rush.png" })
  await page.keyboard.press("Escape")
  await wait(500)
  const pause = await hear("pause")
  await page.keyboard.press("Enter")
  await wait(1200)
  const again = await hear("race again", 1500)
  await page.keyboard.press("KeyM")
  await wait(500)
  const mute = await hear("muted with M")
  check("the race sounds", race > 0.001 && again > 0.001)
  check("the pause and the mute are silent", pause < race / 1000 && mute < race / 1000)
  await page.context().close()
})

await part(6, "A boolean that turns a layer up over 700 ms", async () => {
  const page = await pageOf("heat")
  await page.mouse.click(200, 200)
  await wait(500)
  const from = await length(page)
  await page.evaluate("proof.heat = 1")
  await wait(1100)
  const { left } = await tape(page, from), size = 4800, levels: number[] = []
  for (let at = 0; at + size <= left.length; at += size) levels.push(loud(left.slice(at, at + size)))
  const top = levels.at(-1)!, start = levels.findIndex(level => level > top / 100)
  say(`  level every 100 ms, of the full one: ${levels.slice(Math.max(0, start - 1)).map(level => (level / top).toFixed(2)).join(" ")}`)
  const half = levels.findIndex(level => level > top / 2) - start, full = levels.findIndex(level => level > top * 0.98) - start
  check("it is half way after about 350 ms and there after about 700 ms", half >= 2 && half <= 5 && full >= 5 && full <= 8)
  await page.context().close()
})

await browser.close()
await server.close()
say(failures.length === 0 ? "\nEverything holds." : `\n${failures.length} do not hold.`)
process.exit(failures.length === 0 ? 0 : 1)
