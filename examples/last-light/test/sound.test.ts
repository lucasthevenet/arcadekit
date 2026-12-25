import { expect, it } from "vitest"
import { blows, cues } from "../src/web/sound/blows.ts"
import { follow, passing, riding, rivalry, type PassingCar, type RideSound } from "../src/web/sound/levels.ts"
import { loops } from "../src/web/sound/loops.ts"
import { loudness, peak } from "../src/web/sound/synth.ts"

const rolling: RideSound = {
  v: 26,
  tuck: 0,
  slide: 0,
  strain: 0,
  fallen: null,
  pace: 1,
  rival: null,
  cars: []
}
const calm = { bite: 0, time: 0 }

it("loops run into their own beginning without a click, all equally loud", () => {
  for (const [name, make] of Object.entries(loops)) {
    for (const wave of make()) {
      let step = 0
      for (let i = 1; i < wave.length; i++) step = Math.max(step, Math.abs(wave[i]! - wave[i - 1]!))
      expect(Math.abs(wave[0]! - wave.at(-1)!), name).toBeLessThanOrEqual(step)
      expect(peak(wave), name).toBeLessThan(1)
      expect(loudness(wave), name).toBeGreaterThan(0.12)
      expect(loudness(wave), name).toBeLessThan(0.2)
    }
  }
})

it("single sounds stay below full scale and end in silence", () => {
  for (const [name, make] of Object.entries({ ...cues, ...blows })) {
    const waves = make()
    expect(Math.max(...waves.map(peak)), name).toBeCloseTo(0.9, 5)
    for (const wave of waves) expect(peak(wave.subarray(-20)), name).toBeLessThan(0.001)
  }
})

it("is the same on every visit", () => {
  expect(loops.wheels()).toEqual(loops.wheels())
  expect(cues.crash()).toEqual(cues.crash())
})

it("wheels and wind rise with speed, and wind is stronger for a rider who stands up", () => {
  const [slow, fast] = [riding({ ...rolling, v: 8 }, calm), riding(rolling, calm)]
  for (const name of ["wheels", "hum", "hiss", "wind", "cloth"] as const) {
    expect(fast[name].gain, name).toBeGreaterThan(slow[name].gain)
    expect(fast[name].tone, name).toBeGreaterThanOrEqual(slow[name].tone)
  }
  expect(fast.wheels.rate).toBeGreaterThan(slow.wheels.rate)
  expect(riding({ ...rolling, tuck: 1 }, calm).wind.gain).toBeLessThan(fast.wind.gain * 0.6)
  expect(Object.values(riding({ ...rolling, v: 0 }, calm)).every(layer => layer.gain === 0)).toBe(true)
})

it("a slide is louder when it is deeper, faster or has just begun, and quiets the rolling", () => {
  const slide = (slide: number, v: number, bite = 0) => riding({ ...rolling, v, slide }, { bite, time: 0 })
  expect(slide(0, 26).scrub.gain).toBe(0)
  expect(slide(1, 26).scrub.gain).toBeGreaterThan(slide(0.5, 26).scrub.gain)
  expect(slide(1, 26).scrub.gain).toBeGreaterThan(slide(1, 12).scrub.gain)
  expect(slide(0.5, 26, 1).squeal.gain).toBeGreaterThan(slide(0.5, 26).squeal.gain)
  expect(slide(1, 26).wheels.gain).toBeLessThan(slide(0, 26).wheels.gain)
})

it("after a fall nothing rolls and the body scrapes until it lies still", () => {
  const fall = (v: number) => riding({ ...rolling, v, slide: 1, fallen: 0.4 }, calm)
  expect([fall(15).wheels.gain, fall(15).hum.gain, fall(15).scrub.gain, fall(15).squeal.gain]).toEqual([0, 0, 0, 0])
  expect(fall(15).scrape.gain).toBeGreaterThan(fall(5).scrape.gain)
  expect(fall(0).scrape.gain).toBe(0)
})

it("a car sounds higher while it comes, lower when it is gone, and sits on its own side", () => {
  const car = (gap: number, side: number): PassingCar => ({ gap, side, v: 14, direction: -1 })
  const [ahead, behind] = [passing(rolling, car(25, -3.7)), passing(rolling, car(-25, -3.7))]
  expect(ahead.tyres.rate / behind.tyres.rate).toBeCloseTo((343 + 40) / (343 - 40), 1)
  expect(ahead.pan).toBeLessThan(0)
  expect(passing(rolling, car(0, 3)).pan).toBeGreaterThan(0.5)
  expect(passing(rolling, car(0, -3.7)).tyres.gain).toBeGreaterThan(ahead.tyres.gain * 2)
})

it("the rival is heard where he rides and not from far away", () => {
  const rival = (gap: number, side: number) => rivalry({ ...rolling, rival: { gap, side, v: 26 } })
  expect(rival(2, 2)!.pan).toBeGreaterThan(0.4)
  expect(rival(2, -2)!.pan).toBeLessThan(-0.4)
  expect(rival(3, 0)!.gain).toBeGreaterThan(rival(20, 0)!.gain * 3)
  expect(rival(80, 0)).toBeNull()
})

it("a voice keeps its car while others come and go", () => {
  const seconds = 1 / 60
  const at = (gap: number, direction: number): PassingCar => ({ gap, side: -3.7 * direction, v: 14, direction })
  const later = (car: PassingCar) => ({ ...car, gap: car.gap + (car.v * car.direction - rolling.v) * seconds })
  const [near, far, next] = [at(8, -1), at(50, 1), at(12, -1)]
  const first = follow([null, null], { ...rolling, cars: [far, near] }, seconds)
  expect(first).toEqual([near, far])
  const cars = [later(far), later(near)]
  expect(follow(first, { ...rolling, cars }, seconds)).toEqual([cars[1], cars[0]])
  // The near one is gone, and the voice it leaves takes the car that came.
  expect(follow(first, { ...rolling, cars: [next, cars[0]!] }, seconds)).toEqual([next, cars[0]])
})
