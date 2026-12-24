import { describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Save } from "arcadekit/save"
import { Story } from "arcadekit/testing"
import { Flight, Menu } from "../src/controls.ts"
import { Game, rewind } from "../src/game/game.ts"
import { keep, load, merge, noRecords } from "../src/game/records.ts"
import { lights, ticksPerSecond } from "../src/race/handling.ts"
import { player, Race } from "../src/race/race.ts"
import { Engine } from "../src/sound/engine.ts"
import { GameView } from "../src/view/game.ts"

const platform = Layer.mergeAll(
  Asset.layer(), Audio.silent(), Save.memory, Layer.succeed(Engine, Engine.of({ hum: () => Effect.void }))
)
const play = Story.run(GameView, { actions: [Flight, Menu] })

type Played = Effect.Success<typeof play>
const phase = (story: Played) => Effect.map(story.model(Game), game => game!.phase)
const mine = (story: Played) => Effect.map(story.model(Race), race => race!.board[player]!)

describe("the game", () => {
  it.effect("shows a race nobody flies until somebody starts one", () => Effect.gen(function*() {
    const [story, alone] = [yield* play, yield* play]
    yield* story.hold(0, Flight.Burn, true)
    for (const each of [story, alone]) yield* each.tick(lights + 2 * ticksPerSecond)
    expect(yield* phase(story)).toEqual({ _tag: "Title" })
    expect(yield* mine(story)).toEqual(yield* mine(alone))
    yield* story.hold(0, Flight.Burn, false)
    const before = (yield* story.model(Game))!.run.id
    yield* story.press(0, Menu.Next)
    expect(yield* story.model(Game)).toMatchObject({ course: "umbra", run: { id: before + 1 } })
    yield* story.press(0, Menu.Pick({ course: "halcyon" }))
    yield* story.press(0, Menu.Go)
    expect(yield* story.model(Game)).toMatchObject({ course: "halcyon", phase: { _tag: "Racing" } })
    expect((yield* mine(story)).speed).toBe(0)
  }).pipe(Effect.scoped, Effect.provide(platform)))

  it.effect("stands still while it is paused", () => Effect.gen(function*() {
    const story = yield* play
    yield* story.press(0, Menu.Go)
    yield* story.tick(lights + ticksPerSecond)
    yield* story.press(0, Menu.Back)
    const held = yield* mine(story)
    yield* story.tick(ticksPerSecond)
    expect(yield* mine(story)).toEqual(held)
    yield* story.press(0, Menu.Go)
    yield* story.tick(10)
    expect((yield* mine(story)).distance).toBeGreaterThan(held.distance)
    yield* story.press(0, Menu.Back)
    yield* story.press(0, Menu.Quit)
    expect(yield* phase(story)).toEqual({ _tag: "Title" })
  }).pipe(Effect.scoped, Effect.provide(platform)))

  it.effect("takes back the last seconds, three times a race", () => Effect.gen(function*() {
    const story = yield* play
    yield* story.press(0, Menu.Go)
    for (let left: number = rewind.times; left > 0; left--) {
      yield* story.tick(lights + rewind.every * rewind.moments)
      const { distance } = yield* mine(story)
      yield* story.press(0, Menu.Rewind)
      const back = yield* mine(story)
      expect(back.distance).toBeLessThan(distance - 100)
      expect(yield* phase(story)).toMatchObject({ rewinds: left - 1 })
      yield* story.tick(rewind.hold + ticksPerSecond)
      expect((yield* mine(story)).distance).toBeGreaterThan(back.distance)
    }
    yield* story.tick(rewind.every * rewind.moments)
    const { distance } = yield* mine(story)
    yield* story.press(0, Menu.Rewind)
    expect((yield* mine(story)).distance).toBeGreaterThan(distance)
  }).pipe(Effect.scoped, Effect.provide(platform)))

  it.effect("lands in the same place when it is rewound twice in a row", () => Effect.gen(function*() {
    const story = yield* play
    yield* story.press(0, Menu.Go)
    yield* story.tick(lights + rewind.every * rewind.moments)
    yield* story.press(0, Menu.Rewind)
    const { distance } = yield* mine(story)
    yield* story.tick(rewind.hold + 5)
    expect((yield* mine(story)).distance).toBeGreaterThan(distance)
    yield* story.press(0, Menu.Rewind)
    expect((yield* mine(story)).distance).toBe(distance)
  }).pipe(Effect.scoped, Effect.provide(platform)))

  it.effect("ends in the results and keeps the records", () => Effect.gen(function*() {
    const story = yield* play
    yield* story.press(0, Menu.Go)
    for (let i = 0; i < 200 && (yield* phase(story))._tag === "Racing"; i++) yield* story.tick(ticksPerSecond)
    const results = yield* phase(story)
    if (results._tag !== "Results") return expect.unreachable("The race never ended")
    const { finish, best, rank } = yield* mine(story)
    expect(results).toEqual({ _tag: "Results", rank, flown: { race: finish, lap: best }, rewound: false, beaten: { race: true, lap: true } })
    expect((yield* load).halcyon).toEqual(results.flown)
    yield* story.press(0, Menu.Go)
    expect(yield* phase(story)).toMatchObject({ _tag: "Racing", rewinds: rewind.times })
  }).pipe(Effect.scoped, Effect.provide(platform)))

  it.effect("sets no record in a race that was rewound", () => Effect.gen(function*() {
    const story = yield* play
    yield* story.press(0, Menu.Go)
    yield* story.tick(lights + 2 * ticksPerSecond)
    yield* story.press(0, Menu.Rewind)
    for (let i = 0; i < 200 && (yield* phase(story))._tag === "Racing"; i++) yield* story.tick(ticksPerSecond)
    expect(yield* phase(story)).toMatchObject({ _tag: "Results", rewound: true, beaten: { race: false, lap: false } })
    expect(yield* load).toEqual(noRecords)
  }).pipe(Effect.scoped, Effect.provide(platform)))
})

describe("records", () => {
  it.effect("survive another page that saved in between", () => Effect.gen(function*() {
    const mine = { ...noRecords, umbra: { race: 90, lap: 31 } }, theirs = { ...noRecords, umbra: { race: 95, lap: 29 } }
    yield* Effect.all([keep(mine), keep(theirs)], { concurrency: "unbounded" })
    expect((yield* load).umbra).toEqual({ race: 90, lap: 29 })
  }).pipe(Effect.provide(Save.memory)))

  it("keep the better time of each kind, whichever came first", () => {
    const a = { ...noRecords, umbra: { race: 90, lap: 31 } }, b = { ...noRecords, umbra: { race: 95, lap: 29 } }
    expect(merge(a, b).umbra).toEqual({ race: 90, lap: 29 })
    expect(merge(b, a)).toEqual(merge(a, b))
    expect(merge(noRecords, a)).toEqual(a)
  })
})
