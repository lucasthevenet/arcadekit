import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import type { Reason } from "../src/game/game.ts"
import { courses, courseIds } from "../src/road/courses.ts"
import { blows, cues } from "../src/web/sound/blows.ts"
import { echoes } from "../src/web/sound/echoes.ts"
import { knocks, lands } from "../src/web/sound/falls.ts"
import {
  follow,
  mishap,
  passing,
  riding,
  rivalry,
  verge,
  walls,
  type Fall,
  type Moment,
  type PassingCar,
  type RideSound
} from "../src/web/sound/levels.ts"
import { listen } from "../src/web/sound/listen.ts"
import { loops } from "../src/web/sound/loops.ts"
import { places } from "../src/web/sound/places.ts"
import { seams } from "../src/web/sound/seams.ts"
import { filter, loudness, peak, sampleRate, type Wave } from "../src/web/sound/synth.ts"
import { at, here, met } from "./rides.ts"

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
  expect(blows.bonnet()).toEqual(blows.bonnet())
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

const reasons: readonly Reason[] = ["front", "back", "side", "rock", "rider", "edge"]
const fallen = (reason: Reason, seconds: number): Fall =>
  ({ reason, seconds, down: seconds - lands(reason), speed: 20, side: 0 })

it("after a fall nothing rolls and the body scrapes until it lies still", () => {
  const fall = (v: number, u = 0) => ride({ ...rolling, u, v, slide: 1, fallen: fallen("edge", 0.8) }, calm)
  expect([fall(15).wheels.gain, fall(15).hum.gain, fall(15).scrub.gain, fall(15).squeal.gain]).toEqual([0, 0, 0, 0])
  expect(fall(15).scrape.gain).toBeGreaterThan(fall(5).scrape.gain)
  expect(fall(0).scrape.gain).toBe(0)
  // Grass and sand are softer than the road.
  expect(fall(15, 5).scrape.gain).toBeLessThan(fall(15).scrape.gain)
  expect(fall(15, 5).scrape.tone).toBeLessThan(fall(15).scrape.tone * 0.5)
})

it("nobody scrapes over the ground before he is down", () => {
  for (const reason of reasons) {
    const scrape = (seconds: number) => ride({ ...rolling, fallen: fallen(reason, seconds) }).scrape.gain
    expect([scrape(0), scrape(lands(reason) - 0.01)], reason).toEqual([0, 0])
    expect(scrape(lands(reason) + 0.1), reason).toBeGreaterThan(0.3)
  }
  // A bonnet carries him for a while.
  expect(lands("front")).toBeGreaterThan(2 * lands("side"))
})

it("a fall begins with what he hit, and every knock is heard once, however the time is cut into pictures", () => {
  const start = { seconds: -1, down: -1 }
  const first = reasons.map(reason => knocks(reason, start, { seconds: 0, down: -1 })[0]![1])
  expect(first).toEqual(["bonnet", "tailgate", "door", "board", "board", "board"])
  for (const reason of reasons) {
    const all = knocks(reason, start, { seconds: 9, down: 9 })
    // The ground is struck when his body meets it, be that early or late.
    for (const lands of [0.2, 0.7, 1.6]) {
      const at = (i: number) => (i < 0 ? start : { seconds: i / 60, down: i / 60 < lands ? -1 : i / 60 - lands })
      const cut = Array.from({ length: 200 }, (_, i) => knocks(reason, at(i - 1), at(i)).map(knock => ({ i, knock })))
      expect(cut.flat().map(({ knock }) => knock).sort(), reason).toEqual([...all].sort())
      expect(cut.flat().find(({ knock }) => knock[1] === "ground")!.i, reason).toBe(Math.ceil(60 * lands))
    }
  }
})

it("tin sounds like tin, and each part of a car like itself", () => {
  const above = (wave: Wave, hertz: number) => (loudness(filter(wave, "highpass", hertz)) / loudness(wave)) ** 2
  const [bonnet, door, tailgate, road, soil] = (["bonnet", "door", "tailgate", "road", "soil"] as const)
    .map(name => blows[name]()[0]!) as [Wave, Wave, Wave, Wave, Wave]
  const shares = [bonnet, door, tailgate, road, soil].map(wave => above(wave, 250))
  shares.slice(1).forEach((share, i) => expect(shares[i], String(i)).toBeGreaterThan(1.25 * share))
  // The bonnet is hollow and rings on, the tailgate is dull and stops, and something is loose in the door.
  const tail = (wave: Wave) => loudness(wave.subarray(sampleRate / 4)) / loudness(wave)
  expect(tail(bonnet)).toBeGreaterThan(2 * tail(tailgate))
  expect(above(door, 2000)).toBeGreaterThan(1.25 * above(tailgate, 2000))
  expect(above(cues.dent()[0]!, 250)).toBeGreaterThan(1.25 * above(cues.bump()[0]!, 250))
})

it.effect("the ride tells the sound what threw him, how hard, and from which side", () =>
  Effect.gen(function* () {
    const crash = Effect.fnUntraced(function* (car: Parameters<typeof met>[1][number], vu = 0) {
      const story = yield* met({ v: 24, u: 1.8, vu }, [car])
      for (let i = 0; i < 200 && !at(story).player.fallen; i++) story.tick()
      return listen(at(story), { player: null, rival: null }).fallen!
    })
    const front = yield* crash({ s: here + 60, direction: -1, v: 12, u: 1.8 })
    expect(front).toMatchObject({ reason: "front", side: 0 })
    expect(front.speed).toBeGreaterThan(30)
    const back = yield* crash({ s: here + 40, v: 10, u: 1.8 })
    expect(back).toMatchObject({ reason: "back", side: 0 })
    expect(back.speed).toBeLessThan(front.speed / 2)
    // The car is on his right.
    expect(yield* crash({ s: here, v: 24, u: 4.2 }, 5)).toMatchObject({ reason: "side", side: 1 })
  })
)

it.effect("a fall sounds as the body in the picture falls, be it the player's or the rival's", () =>
  Effect.gen(function* () {
    const lying = { fallen: { ticks: 60, cause: "edge" as const }, v: 12 }
    const state = at(yield* met(lying, [], { ...lying, s: here + 9 }))
    const body = { at: [0, 0, 0], way: [0, 0, 1], speed: [3, -5, 4] } as const
    const flying = listen(state, { player: { ...body, down: null }, rival: { ...body, down: 0.25 } })
    expect(flying.v).toBe(5)
    expect(ride(flying).scrape.gain).toBe(0)
    expect(ride(listen(state, { player: { ...body, down: 0.25 }, rival: null })).scrape.gain).toBeGreaterThan(0.1)
    const { rival } = flying
    expect(rival!.fallen!.down).toBe(0.25)
    // His wheels are silent, and his fall is quieter the further away he is.
    expect(rivalry(flying)).toBeNull()
    expect(mishap(rival!).gain).toBeGreaterThan(3 * mishap({ ...rival!, gap: 40 }).gain)
  })
)

it("a car sounds higher while it comes, lower when it is gone, and sits on its own side", () => {
  const car = (gap: number, side: number): PassingCar => ({ id: 0, gap, side, v: 14, direction: -1, brake: 0 })
  const [ahead, behind] = [passing(rolling, car(25, -3.7)), passing(rolling, car(-25, -3.7))]
  expect(ahead.tyres.rate / behind.tyres.rate).toBeCloseTo((343 + 40) / (343 - 40), 1)
  expect(ahead.pan).toBeLessThan(0)
  expect(passing(rolling, car(0, 3)).pan).toBeGreaterThan(0.5)
  expect(passing(rolling, car(0, -3.7)).tyres.gain).toBeGreaterThan(ahead.tyres.gain * 2)
})

it("the tyres of a car cry only when it brakes as hard as it can, and not when it stands", () => {
  const skid = (brake: number, v: number) =>
    passing(rolling, { id: 0, gap: 12, side: 0, v, direction: -1, brake }).skid.gain
  expect([skid(0, 14), skid(5, 14), skid(9, 0)]).toEqual([0, 0, 0])
  expect(skid(9, 14)).toBeGreaterThan(0.2)
})

it("the rival is heard where he rides and not from far away", () => {
  const rival = (gap: number, side: number) => rivalry({ ...rolling, rival: { gap, side, v: 26, slide: 0, fallen: null } })
  expect(rival(2, 2)!.pan).toBeGreaterThan(0.4)
  expect(rival(2, -2)!.pan).toBeLessThan(-0.4)
  expect(rival(3, 0)!.wheels.gain).toBeGreaterThan(rival(20, 0)!.wheels.gain * 3)
  expect(rival(95, 0)).toBeNull()
})

it("a slide of the rival is heard further than his wheels", () => {
  const rival = (gap: number, slide: number) => rivalry({ ...rolling, rival: { gap, side: 0, v: 26, slide, fallen: null } })!
  expect([rival(4, 0).scrub.gain, rival(4, 0).squeal.gain]).toEqual([0, 0])
  expect(rival(4, 1).scrub.gain).toBeGreaterThan(0.2)
  expect(rival(20, 1).scrub.gain).toBeGreaterThan(rival(20, 1).wheels.gain)
})

it("a voice keeps its car while others come and go", () => {
  const car = (id: number, gap: number): PassingCar => ({ id, gap, side: 3.7, v: 14, direction: 1, brake: 0 })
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
