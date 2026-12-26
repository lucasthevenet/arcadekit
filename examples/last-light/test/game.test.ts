import { expect, it, vi } from "@effect/vitest"
import { Deferred, Effect, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Input } from "arcadekit"
import { Browser, Renderer } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { fade, LastLight } from "../src/game/game.ts"
import { Menu } from "../src/game/menu.ts"
import { Platform, type Cue, type Records, type Services, type Trouble } from "../src/game/platform.ts"
import { goal, paces } from "../src/game/rival.ts"
import { patience } from "../src/game/roads.ts"
import { mph, Run } from "../src/game/run.ts"
import type { Face, RideState } from "../src/ride/contract.ts"
import { Skater } from "../src/ride/controls.ts"
import { pilot } from "../src/ride/pilot.ts"
import { courses } from "../src/road/courses.ts"
import { words } from "../src/web/hud.ts"
import { services } from "../src/web/services.ts"
import type { Sound } from "../src/web/sound.ts"
import { Missing } from "../src/world/riders.ts"
import type { World } from "../src/world/world.ts"

interface Setup {
  readonly records?: Records
  /** Every road but the first is on its way until this is done. */
  readonly slow?: Deferred.Deferred<void>
  /** What goes wrong with the first road that is asked for. */
  readonly trouble?: Trouble
  readonly body?: Services["body"]
}

// The real tree and the real keys. Only the picture, the sound and the storage are replaced, so no test needs a GPU.
function open({ records = {}, slow, trouble, body = Stream.empty }: Setup = {}) {
  const log = {
    heard: [] as string[], saved: [] as Records[], roads: [] as string[], asked: [] as string[],
    /** The side each kind of sound came from the last time. */
    sides: {} as Partial<Record<Cue, number>>
  }
  const write = (line: string) => Effect.sync(() => void log.heard.push(line))
  const platform = Platform.of({
    road: "coast",
    records,
    save: (road, records) =>
      Effect.sync(() => {
        log.roads.push(road)
        log.saved.push(records)
      }),
    load: road =>
      Stream.suspend((): Stream.Stream<number, Trouble> => {
        const first = log.asked.push(road) === 1
        if (first && trouble) return Stream.fail(trouble)
        const end = first || !slow ? Effect.void : Deferred.await(slow)
        return Stream.concat(Stream.make(0.5), Stream.fromEffectDrain(end))
      }),
    away: Stream.empty,
    body,
    mute: muted => write(muted ? "mute" : "unmute"),
    rest: resting => write(resting ? "rest" : "go on"),
    play: (cue, { side } = {}) =>
      Effect.andThen(write(cue), Effect.sync(() => {
        if (side !== undefined) log.sides[cue] = side
      }))
  })
  const view = Browser.node(LastLight, h => h.main())
  const opened = Story.run(view, { actions: [Menu, Skater] }).pipe(Effect.provideService(Platform, platform))
  return Effect.map(opened, story => {
    const until = (done: Effect.Effect<boolean>, most: number) =>
      Effect.gen(function* () {
        for (let ticks = 0; ticks < most; ticks++) {
          if (yield* done) return ticks
          yield* story.tick()
          yield* Effect.yieldNow
        }
        throw new Error(`Nothing happened in ${most} ticks`)
      })
    const game = story.read(({ roads, run, ...game }) =>
      Effect.gen(function* () {
        const now = yield* run
        const { course, number, goal, demo, beginner } = now ?? {}
        return {
          ...yield* Effect.all(game),
          road: yield* roads.picked, ready: yield* roads.ready, share: yield* roads.share, trouble: yield* roads.trouble,
          run: now ? { course, number, goal, demo, beginner, notice: yield* now.notice, dial: yield* now.dial } : null
        }
      })
    )
    const ride = Effect.map(story.look(Run, run => run.ride), ride => ride!)
    /** Let time pass for the browser too, so that what was asked of it can answer. */
    const pass = (ticks: number) =>
      Effect.replicateEffect(Effect.andThen(story.tick(), Effect.yieldNow), ticks, { discard: true })
    const demo = until(Effect.map(game, m => m.run !== null), 60)
    /** From the first screen to the first tick of a ride of one's own. */
    const start = Effect.gen(function* () {
      yield* demo
      yield* story.tap(0, Input.key("Enter"))
      yield* until(Effect.map(game, m => m.run?.demo === false), fade + 2)
      yield* story.tick()
    })
    /** A sound is an effect, so it comes a moment after the tick that asked for it. */
    const heard = Effect.andThen(Effect.yieldNow, Effect.sync(() => log.heard))
    return { ...story, log, heard, until, pass, game, ride, demo, start }
  })
}
type Opened = Effect.Success<ReturnType<typeof open>>

/** Hold the keys like somebody who knows the road. */
const press = (story: Opened, { player, rival, cars, props }: RideState) =>
  Effect.gen(function* () {
    const hands = pilot(courses.coast.road, player, {
      effort: 0.5,
      lane: 1.8,
      obstacles: [
        ...cars.map(car => ({ s: car.s, u: car.u, v: car.v * car.direction, half: 1.6, long: 2.8 })),
        ...props.map(({ s, u, size }) => ({ s, u, v: 0, half: 0.7 + size, long: 0.5 })),
        { s: rival.s, u: rival.u, v: rival.v, half: 0.9, long: 1 }
      ]
    })
    yield* story.hold(0, Skater.Steer, hands.steer)
    yield* story.hold(0, Skater.Tuck, hands.tuck > 0.5)
    yield* story.hold(0, Skater.Slide, hands.slide)
  })

it.effect("a demo plays behind the start screen until a key starts a ride", () =>
  Effect.gen(function* () {
    const story = yield* open()
    expect(yield* story.game).toMatchObject({ screen: "start", run: null })
    yield* story.demo
    expect(yield* story.game).toMatchObject({ screen: "start", ready: "coast", share: 1, run: { demo: true } })
    yield* story.start
    expect(yield* story.game).toMatchObject({
      screen: "ride",
      run: { demo: false, number: 1, beginner: true, goal: paces.coast.first }
    })
    expect((yield* story.ride).ticks).toBeLessThan(3)
    expect(yield* story.heard).toEqual(["choose", "start"])
  })
)

it.effect("a pause freezes the ride, and R starts it again with the same traffic", () =>
  Effect.gen(function* () {
    const story = yield* open()
    yield* story.start
    const { cars, props, event } = yield* story.ride
    yield* story.tick(90)
    yield* story.tap(0, Input.key("Escape"))
    const paused = yield* story.ride
    yield* story.tick(100)
    expect(yield* story.ride).toEqual(paused)
    yield* story.tap(0, Input.key("Escape"))
    yield* story.tick(4)
    expect((yield* story.ride).player.s).toBeGreaterThan(paused.player.s)
    yield* story.tap(0, Input.key("KeyR"))
    yield* story.tick(fade)
    expect(yield* story.game).toMatchObject({ screen: "ride", run: { number: 1, demo: false } })
    const again = yield* story.ride
    expect(again.ticks).toBeLessThan(6)
    expect(again).toMatchObject({ props, event })
    expect(again.cars.map(car => car.id)).toEqual(cars.map(car => car.id))
    expect(yield* story.heard).toEqual(["choose", "start", "rest", "back", "go on", "start"])
  })
)

it.effect("after a crash the same ride comes back by itself", () =>
  Effect.gen(function* () {
    const story = yield* open({ records: { coast: { time: 60, points: 100, number: 4 } } })
    yield* story.start
    yield* story.hold(0, Skater.Steer, 1)
    yield* story.until(Effect.map(story.ride, m => m.player.fallen !== null), 900)
    yield* story.hold(0, Skater.Steer, 0)
    yield* story.tick()
    expect((yield* story.game).run!.notice).not.toBeNull()
    // From the first white to the new ride it takes well under a second.
    yield* story.until(Effect.map(story.game, m => m.next === fade), 300)
    expect(yield* story.until(Effect.map(story.ride, m => m.player.fallen === null), 60)).toBeLessThan(20)
    expect(yield* story.game).toMatchObject({ screen: "ride", run: { number: 4, notice: null } })
    expect((yield* story.game).records.coast?.time).toBe(60)
  })
)

/** Ride into a car on purpose, and see what the player is told about it. */
const meet = Effect.fnUntraced(function* (face: Face) {
  const story = yield* open({ records: { coast: { time: 60, points: 100, number: 7 } } })
  yield* story.start
  const direction = face === "back" ? 1 : -1
  yield* story.until(
    Effect.gen(function* () {
      const { player, cars } = yield* story.ride
      const near = cars.filter(car => car.direction === direction && car.s > player.s - 3)
      const car = near.sort((a, b) => a.s - b.s)[0]
      // To meet its side he keeps clear of it, and turns in when its bonnet is almost past.
      const lane = !car ? 1.8 : face === "side" ? -0.2 : car.u
      const turns = car !== undefined && face === "side" && car.s - player.s < 14
      const hands = pilot(courses.coast.road, player, { effort: 0.5, lane, obstacles: [] })
      yield* story.hold(0, Skater.Steer, turns ? -1 : hands.steer)
      yield* story.hold(0, Skater.Slide, hands.slide)
      return player.fallen !== null
    }),
    3000
  )
  yield* story.tick()
  const { player, cars } = yield* story.ride
  const car = cars.find(car => car.id === player.fallen!.met?.car)!
  return { ...words[(yield* story.game).run!.notice!.kind], u: player.u, direction: car.direction }
})

it.effect("whoever rides into a car is told what he hit, and what would have helped", () =>
  Effect.gen(function* () {
    const front = yield* meet("front")
    expect(front).toMatchObject({ title: "Head-on", help: "Stay on your side of the yellow line", direction: -1 })
    expect(front.u).toBeLessThan(0)
    expect(yield* meet("back")).toMatchObject({
      title: "Into the back of a car", help: "Slide to slow down, or go around it", direction: 1
    })
    expect(yield* meet("side")).toMatchObject({
      title: "Into the side of a car", help: "Leave it more room when you pass", direction: -1
    })
  }), 30_000
)

it.effect("a knock is heard on the side it comes from, and one of a car sounds like metal", () =>
  Effect.gen(function* () {
    // He passes Remy on the right and a car on the left.
    for (const [sound, other, beside, on] of [["bump", "dent", 1.7, 0.3], ["dent", "bump", -2.1, -1]] as const) {
      const story = yield* open()
      yield* story.start
      yield* story.until(
        Effect.gen(function* () {
          const { player, rival, cars } = yield* story.ride
          const near = sound === "bump" ? [rival] : cars.filter(car => car.direction > 0 && car.s > player.s - 3)
          const [aim] = [...near].sort((a, b) => a.s - b.s)
          // He draws level with whoever it is, and then leans on him.
          const gap = aim ? aim.s - player.s : 0
          const faster = aim ? player.v - aim.v : 0
          const level = Math.abs(gap) < 2.5
          const lane = !aim ? 1.8 : aim.u + (level ? on : beside)
          const hands = pilot(courses.coast.road, player, { effort: 0.5, lane, obstacles: [] })
          yield* story.hold(0, Skater.Steer, hands.steer)
          yield* story.hold(0, Skater.Tuck, aim !== undefined && faster < Math.min(4, 0.3 * gap))
          yield* story.hold(0, Skater.Slide, hands.slide || faster > Math.max(0, 0.3 * gap) + 1)
          return story.log.sides[sound] !== undefined
        }),
        3000
      )
      expect(yield* story.heard).not.toContain(other)
      expect(story.log.sides[sound]).toBeCloseTo(-0.6 * Math.sign(beside))
    }
  }), 30_000
)

it("no advice on a glass speaks of a key", () => {
  for (const [kind, { help = "", touch = help }] of Object.entries(words)) {
    expect(touch, kind).not.toMatch(/\b([A-Z]|Space|Shift|Enter|key)\b/)
  }
})

it.effect("a press during the fall brings the next try sooner", () =>
  Effect.gen(function* () {
    const story = yield* open({ records: { coast: { time: 60, points: 100, number: 4 } } })
    yield* story.start
    yield* story.hold(0, Skater.Steer, 1)
    yield* story.until(Effect.map(story.ride, m => m.player.fallen !== null), 900)
    yield* story.tap(0, Input.key("Space"))
    expect((yield* story.game).next).toBeGreaterThan(fade)
    yield* story.tick(40)
    yield* story.tap(0, Input.key("Space"))
    expect((yield* story.game).next).toBeLessThanOrEqual(fade)
  })
)

it.effect("the line saves the best time, and the rival wants to beat it", () =>
  Effect.gen(function* () {
    const story = yield* open()
    yield* story.start
    yield* story.until(
      Effect.gen(function* () {
        const ride = yield* story.ride
        yield* press(story, ride)
        return ride.player.finished !== null
      }),
      5000
    )
    yield* story.tick()
    const { screen, result, records } = yield* story.game
    expect(screen).toBe("end")
    const { slides, passes, clock, rival } = result!.parts
    expect(slides + passes + clock + rival).toBe(result!.points)
    expect(result!.record).toBe(true)
    expect(records.coast).toEqual({ time: result!.time, points: result!.points, number: 1 })
    yield* Effect.yieldNow
    expect(story.log.saved.at(-1)).toEqual(records)

    yield* story.click(LastLight, Menu.Onward)
    yield* story.tick(fade + 2)
    const next = goal("coast", result!.time)
    expect(next).not.toBe(paces.coast.first)
    expect(yield* story.game).toMatchObject({ screen: "ride", run: { number: 2, goal: next, beginner: false } })
  }), 30_000
)

it.effect("a road is picked with the arrows, and loads while the old one stays in the picture", () =>
  Effect.gen(function* () {
    const slow = yield* Deferred.make<void>()
    const story = yield* open({ slow })
    yield* story.demo
    // Past the canyon to the forest, too fast for the canyon to be asked for. The list goes round.
    yield* story.tap(0, Input.key("ArrowRight"))
    yield* story.tap(0, Input.key("ArrowRight"))
    yield* story.pass(patience + 4)
    expect(story.log.asked).toEqual(["coast", "forest"])
    expect(story.log.roads.at(-1)).toBe("forest")
    expect(yield* story.game).toMatchObject({
      screen: "start", road: "forest", ready: "coast", share: 0.5, run: { course: "coast", demo: true }
    })

    // Start does not wait to be pressed again.
    yield* story.tap(0, Input.key("Enter"))
    yield* story.pass(30)
    expect(yield* story.game).toMatchObject({ screen: "start", eager: true })
    yield* Deferred.succeed(slow, undefined)
    yield* story.until(Effect.map(story.game, m => m.run?.demo === false), fade + 8)
    expect(yield* story.game).toMatchObject({ screen: "ride", ready: "forest", run: { course: "forest", number: 1 } })
    yield* story.tick(3)
    expect((yield* story.ride).player.s).toBeGreaterThan(courses.forest.start)

    // Leave it, and come back.
    yield* story.click(LastLight, Menu.Leave)
    yield* story.tick(fade + 2)
    expect(yield* story.game).toMatchObject({ screen: "start", run: { course: "forest", demo: true } })
    yield* story.tap(0, Input.key("ArrowRight"))
    yield* story.until(Effect.map(story.game, m => m.run?.course === "coast"), patience + fade + 8)
    yield* story.start
    expect(yield* story.game).toMatchObject({ screen: "ride", road: "coast", run: { course: "coast" } })
  })
)

it.effect("the stick picks one road each time it is pushed", () =>
  Effect.gen(function* () {
    const story = yield* open()
    yield* story.demo
    yield* story.hold(0, Menu.Browse, 1)
    yield* story.pass(9)
    expect((yield* story.game).road).toBe("canyon")
    yield* story.hold(0, Menu.Browse, 0)
    yield* story.pass(2)
    yield* story.hold(0, Menu.Browse, -1)
    yield* story.pass(9)
    expect((yield* story.game).road).toBe("coast")
  })
)

it.effect("a road that was asked for and is given up for the old one costs nothing", () =>
  Effect.gen(function* () {
    const story = yield* open({ slow: yield* Deferred.make<void>() })
    yield* story.demo
    yield* story.tap(0, Input.key("ArrowRight"))
    yield* story.pass(patience + 4)
    yield* story.tap(0, Input.key("ArrowLeft"))
    yield* story.pass(patience + 4)
    expect(story.log.asked).toEqual(["coast", "canyon"])
    yield* story.start
    expect(yield* story.game).toMatchObject({ screen: "ride", run: { course: "coast" } })
  })
)

it.effect.each(["device", "connection"] as const)("the player is told what is wrong (%s), and may try again", trouble =>
  Effect.gen(function* () {
    const story = yield* open({ trouble })
    yield* story.pass(5)
    expect(yield* story.game).toMatchObject({ screen: "start", trouble, run: null })
    expect(story.log.asked).toHaveLength(1)
    yield* story.tap(0, Input.key("Enter"))
    yield* story.until(Effect.map(story.game, m => m.run?.demo === false), 60)
    expect(yield* story.game).toMatchObject({ screen: "ride", trouble: null })
    expect(story.log.asked).toHaveLength(2)
  })
)

it.effect("a download that broke off is told from a graphics card that does not start", () =>
  Effect.gen(function* () {
    vi.stubGlobal("document", new EventTarget())
    vi.stubGlobal("isSecureContext", true)
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()))
    const told = (cause: unknown) => {
      const world = { load: () => Effect.fail(new Renderer.Unavailable({ backend: "webgpu", cause })), progress: () => 0 }
      const { load } = services(world as unknown as World, { play: () => Effect.void } as unknown as Sound)
      return Effect.flip(Stream.runDrain(load("coast")))
    }
    expect(yield* told(new Missing("The riders did not load"))).toBe("connection")
    expect(yield* told(new Error("No adapter"))).toBe("browser")
  })
)

it.effect("after a fall the speed is that of the body in the picture", () =>
  Effect.gen(function* () {
    vi.stubGlobal("document", new EventTarget())
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()))
    let speed: readonly [number, number, number] | null = null
    const world = { fallen: () => ({ player: speed && { speed } }) }
    const { body } = services(world as unknown as World, {} as unknown as Sound)
    const story = yield* open({ body })
    const dial = Effect.map(story.game, m => m.run!.dial.mph)
    const wait = Effect.andThen(TestClock.adjust("100 millis"), story.pass(6))
    yield* story.start
    // Nobody steers, so the first bend is the last.
    yield* story.until(Effect.map(story.ride, m => m.player.fallen !== null), 2400)
    const came = mph((yield* story.ride).player.v)
    yield* wait
    expect(Math.abs((yield* dial) - came), "before the picture shows the fall").toBeLessThan(2)
    speed = [6, -3, 8]
    yield* wait
    expect(yield* dial).toBe(mph(10))
    yield* story.pass(110)
    expect((yield* story.ride).player.v, "in the rules he lies still").toBe(0)
    expect(yield* dial, "while he still slides in the picture").toBe(mph(10))
    speed = [0.1, 0, 0]
    yield* wait
    expect(yield* dial).toBe(0)
    yield* story.tap(0, Input.key("KeyR"))
    yield* story.until(Effect.map(story.ride, m => m.player.fallen === null), fade + 2)
    yield* story.pass(60)
    // The picture may be late, and still show the body of the last ride.
    for (let i = 0; i < 6; i++) {
      yield* TestClock.adjust("100 millis")
      yield* story.pass(1)
      expect(yield* dial).toBeGreaterThan(5)
    }
  })
)

it.effect("a browser without WebGPU is not asked twice", () =>
  Effect.gen(function* () {
    const story = yield* open({ trouble: "browser" })
    yield* story.pass(5)
    yield* story.tap(0, Input.key("Enter"))
    yield* story.pass(60)
    expect(yield* story.game).toMatchObject({ screen: "start", trouble: "browser", run: null })
    expect(story.log.asked).toHaveLength(1)
  })
)

it.effect("a ride that a finger has started tucks from its first moment", () =>
  Effect.gen(function* () {
    const story = yield* open()
    yield* story.demo
    yield* story.press(0, Menu.Touch)
    yield* story.click(LastLight, Menu.Go)
    yield* story.until(Effect.map(story.game, m => m.run?.demo === false), fade + 2)
    yield* story.tick(2)
    expect((yield* story.ride).glass).toBe(true)
    yield* story.tick(40)
    expect((yield* story.ride).player.tuck).toBeGreaterThan(0.9)

    // Keys take over, and the next ride does not fold by itself.
    yield* story.hold(0, Skater.Steer, -0.4)
    yield* story.tick(2)
    yield* story.hold(0, Skater.Steer, 0)
    yield* story.tap(0, Input.key("KeyR"))
    yield* story.tick(fade + 30)
    expect((yield* story.ride).player.tuck).toBe(0)
  })
)

it("the rival stays a little ahead of the best time, within what he can do", () => {
  const { fastest, slowest } = paces.coast
  expect(goal("coast", 53)).toBeLessThan(53)
  expect(goal("coast", 53)).toBeGreaterThan(52)
  expect(goal("coast", 90)).toBe(slowest)
  expect(goal("coast", 30)).toBe(fastest)
})

it.effect("M mutes and unmutes on every screen", () =>
  Effect.gen(function* () {
    const story = yield* open()
    yield* story.tap(0, Input.key("KeyM"))
    expect((yield* story.game).muted).toBe(true)
    yield* story.start
    yield* story.tap(0, Input.key("KeyM"))
    expect((yield* story.game).muted).toBe(false)
    expect(yield* story.heard).toEqual(["mute", "choose", "start", "unmute"])
  })
)
