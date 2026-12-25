import { expect, it } from "vitest"
import { courses, courseIds } from "../src/road/courses.ts"
import { blows, cues } from "../src/web/sound/blows.ts"
import { echoes } from "../src/web/sound/echoes.ts"
import {
  follow,
  passing,
  riding,
  rivalry,
  verge,
  walls,
  type Moment,
  type PassingCar,
  type RideSound
} from "../src/web/sound/levels.ts"
import { loops } from "../src/web/sound/loops.ts"
import { places } from "../src/web/sound/places.ts"
import { seams } from "../src/web/sound/seams.ts"
import { loudness, peak } from "../src/web/sound/synth.ts"

const rolling: RideSound = {
  s: 100,
  u: 0,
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
const ride = (state: RideSound, moment: Moment = calm) => riding(state, moment, places.coast.wind)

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
}, 30_000)

it("single sounds stay below full scale and end in silence", () => {
  for (const [name, make] of Object.entries({ ...cues, ...blows, ...echoes })) {
    const waves = make()
    expect(Math.max(...waves.map(peak)), name).toBeCloseTo(0.9, 5)
    for (const wave of waves) expect(peak(wave.subarray(-20)), name).toBeLessThan(0.001)
  }
}, 30_000)

it("is the same on every visit", () => {
  expect(loops.wheels()).toEqual(loops.wheels())
  expect(cues.crash()).toEqual(cues.crash())
})

it("wheels and wind rise with speed, and wind is stronger for a rider who stands up", () => {
  const [slow, fast] = [ride({ ...rolling, v: 8 }, calm), ride(rolling, calm)]
  for (const name of ["wheels", "hum", "hiss", "wind", "cloth"] as const) {
    expect(fast[name].gain, name).toBeGreaterThan(slow[name].gain)
    expect(fast[name].tone, name).toBeGreaterThanOrEqual(slow[name].tone)
  }
  expect(fast.wheels.rate).toBeGreaterThan(slow.wheels.rate)
  expect(ride({ ...rolling, tuck: 1 }, calm).wind.gain).toBeLessThan(fast.wind.gain * 0.6)
  expect(Object.values(ride({ ...rolling, v: 0 }, calm)).every(layer => layer.gain === 0)).toBe(true)
})

it("a slide is louder when it is deeper, faster or has just begun, and quiets the rolling", () => {
  const slide = (slide: number, v: number, bite = 0) => ride({ ...rolling, v, slide }, { bite, time: 0 })
  expect(slide(0, 26).scrub.gain).toBe(0)
  expect(slide(1, 26).scrub.gain).toBeGreaterThan(slide(0.5, 26).scrub.gain)
  expect(slide(1, 26).scrub.gain).toBeGreaterThan(slide(1, 12).scrub.gain)
  expect(slide(0.5, 26, 1).squeal.gain).toBeGreaterThan(slide(0.5, 26).squeal.gain)
  expect(slide(1, 26).wheels.gain).toBeLessThan(slide(0, 26).wheels.gain)
})

it("after a fall nothing rolls and the body scrapes until it lies still", () => {
  const fall = (v: number) => ride({ ...rolling, v, slide: 1, fallen: 0.4 }, calm)
  expect([fall(15).wheels.gain, fall(15).hum.gain, fall(15).scrub.gain, fall(15).squeal.gain]).toEqual([0, 0, 0, 0])
  expect(fall(15).scrape.gain).toBeGreaterThan(fall(5).scrape.gain)
  expect(fall(0).scrape.gain).toBe(0)
})

it("a car sounds higher while it comes, lower when it is gone, and sits on its own side", () => {
  const car = (gap: number, side: number): PassingCar => ({ id: 0, gap, side, v: 14, direction: -1 })
  const [ahead, behind] = [passing(rolling, car(25, -3.7)), passing(rolling, car(-25, -3.7))]
  expect(ahead.tyres.rate / behind.tyres.rate).toBeCloseTo((343 + 40) / (343 - 40), 1)
  expect(ahead.pan).toBeLessThan(0)
  expect(passing(rolling, car(0, 3)).pan).toBeGreaterThan(0.5)
  expect(passing(rolling, car(0, -3.7)).tyres.gain).toBeGreaterThan(ahead.tyres.gain * 2)
})

it("the rival is heard where he rides and not from far away", () => {
  const rival = (gap: number, side: number) => rivalry({ ...rolling, rival: { gap, side, v: 26, slide: 0 } })
  expect(rival(2, 2)!.pan).toBeGreaterThan(0.4)
  expect(rival(2, -2)!.pan).toBeLessThan(-0.4)
  expect(rival(3, 0)!.wheels.gain).toBeGreaterThan(rival(20, 0)!.wheels.gain * 3)
  expect(rival(95, 0)).toBeNull()
})

it("a slide of the rival is heard further than his wheels", () => {
  const rival = (gap: number, slide: number) => rivalry({ ...rolling, rival: { gap, side: 0, v: 26, slide } })!
  expect([rival(4, 0).scrub.gain, rival(4, 0).squeal.gain]).toEqual([0, 0])
  expect(rival(4, 1).scrub.gain).toBeGreaterThan(0.2)
  expect(rival(20, 1).scrub.gain).toBeGreaterThan(rival(20, 1).wheels.gain)
})

it("a voice keeps its car while others come and go", () => {
  const car = (id: number, gap: number): PassingCar => ({ id, gap, side: 3.7, v: 14, direction: 1 })
  const first = follow([null, null], [car(1, 50), car(2, 8)])
  expect(first.map(car => car?.id)).toEqual([2, 1])
  expect(follow(first, [car(1, 9), car(2, 10)]).map(car => car?.gap)).toEqual([10, 9])
  // The second one is gone, and the voice it leaves takes the car that came.
  expect(follow(first, [car(1, 40), car(3, 12)]).map(car => car?.id)).toEqual([3, 1])
  expect(follow(first, [])).toEqual([null, null])
})

it("the edge of the asphalt is heard on its own side, and not from the middle", () => {
  expect(verge(rolling).gain).toBe(0)
  const [left, right] = [verge({ ...rolling, u: -3.6 }), verge({ ...rolling, u: 3.6 })]
  expect(left.gain).toBeGreaterThan(0.2)
  expect(left.gain).toBe(right.gain)
  expect(left.pan).toBe(-right.pan)
  expect(verge({ ...rolling, u: 3.6, v: 0 }).gain).toBe(0)
})

it("every seam is passed once, however the way is cut into pictures", () => {
  const whole = seams(0, 500, 1)
  expect(whole.length).toBeGreaterThan(15)
  const cut = Array.from({ length: 1000 }, (_, i) => seams(i / 2, (i + 1) / 2, 1)).flat()
  expect(cut).toEqual(whole)
})

it("the forest muffles the wind of the ride", () => {
  const [open, muffled] = [places.coast, places.forest].map(({ wind }) => riding(rolling, calm, wind).wind)
  expect(muffled!.tone).toBeLessThan(open!.tone * 0.8)
  expect(muffled!.gain).toBeLessThan(open!.gain)
})

it("only the canyon has walls to throw a sound back", () => {
  const highest = (id: (typeof courseIds)[number]) =>
    Array.from({ length: 60 }, (_, i) => walls(courses[id].profile, { s: 40 + 12 * i, u: 0 }))
  const high = highest("canyon").filter(sides => sides.some(({ height }) => height > 6))
  expect(high.length).toBeGreaterThan(10)
  for (const { distance } of highest("canyon").flat()) {
    expect(distance).toBeGreaterThan(3)
    expect(distance).toBeLessThan(30)
  }
})
