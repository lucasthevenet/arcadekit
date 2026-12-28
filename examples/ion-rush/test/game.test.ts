import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Input } from "arcadekit"
import { Audio } from "arcadekit/audio"
import { Canvas } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { IonRush } from "../src/game/game.ts"
import { Menu } from "../src/game/menu.ts"
import { Platform } from "../src/game/platform.ts"
import { Pilot } from "../src/race/controls.ts"
import { Race } from "../src/race/craft.ts"
import { MenuKeys, PilotKeys } from "../src/web/keys.ts"
import { screen } from "../src/web/screen.ts"
import { graphics } from "./art.ts"

// Keep the real page and physical bindings. Only the display, the audio device and
// the platform are replaced, so the test needs neither WebGL nor storage.
function open(heard: string[] = []) {
  const trace = (event: Audio.Trace) => {
    if (event._tag === "Start" || event._tag === "Stop") heard.push(`${event._tag} ${event.url}`)
  }
  return Story.run(screen).pipe(
    Effect.provideService(Platform, {
      best: null,
      save: () => Effect.void
    }),
    Effect.provide([graphics, Canvas.layer, Audio.silent({ trace }), Input.layer(MenuKeys, PilotKeys)])
  )
}
const playback = (heard: readonly string[], clip: string) =>
  heard.filter(it => it.endsWith(clip)).map(it => it.split(" ")[0])
type Open = Effect.Success<ReturnType<typeof open>>
const craft = (story: Open) => story.look(Race, race => race.pilot)
const page = (story: Open) =>
  story.read(({ screen, controls, best, record }) => Effect.all({ screen, controls, best, record }))

it.effect.each([
  ["W", Input.key("KeyW")],
  ["Up Arrow", Input.key("ArrowUp")],
  ["Right Trigger", Input.pad("RightTrigger")]
] as const)("%s moves the pilot off the grid", ([, source]) =>
  Effect.gen(function* () {
    const story = yield* open()
    yield* story.tap(0, Input.key("Enter"))
    yield* story.tick(190)
    expect(yield* craft(story)).toMatchObject({ distance: 0, speed: 0 })
    yield* story.tap(0, source)
    expect((yield* craft(story))!.distance).toBeGreaterThan(0)
  })
)

it.effect("boost needs throttle and releasing the throttle lets the craft coast", () =>
  Effect.gen(function* () {
    const story = yield* open()
    yield* story.tap(0, Input.key("Enter"))
    yield* story.tick(190)
    yield* story.tap(0, Input.key("Space"))
    expect(yield* craft(story)).toMatchObject({ distance: 0, speed: 0, charge: 1, boost: 0 })
    yield* story.hold(0, Pilot.Accelerate, true)
    yield* story.tick(30)
    const moving = (yield* craft(story))!
    yield* story.hold(0, Pilot.Accelerate, false)
    yield* story.tick(10)
    const coasting = (yield* craft(story))!
    expect(coasting.distance).toBeGreaterThan(moving.distance)
    expect(coasting.speed).toBeLessThan(moving.speed)
  })
)

it.effect("pausing freezes the clock and restarting replaces the session", () =>
  Effect.gen(function* () {
    const heard: string[] = []
    const story = yield* open(heard)
    yield* story.tick(30)
    yield* story.tap(0, Input.key("Enter"))
    yield* story.hold(0, Pilot.Accelerate, true)
    yield* story.tick(190)
    yield* story.tap(0, Input.key("Space"))
    yield* story.tap(0, Input.key("Escape"))
    const paused = yield* craft(story)
    expect(paused!.boost).toBeGreaterThan(0)
    yield* story.tick(100)
    expect(yield* craft(story)).toEqual(paused)
    yield* story.tap(0, Input.key("Enter"))
    yield* story.tick(4)
    expect((yield* craft(story))!.distance).toBeGreaterThan(paused!.distance)
    yield* story.tap(0, Input.key("KeyR"))
    expect(yield* craft(story)).toMatchObject({ distance: 0, charge: 1, boost: 0 })
    yield* story.click(IonRush, Menu.Leave)
    yield* story.tick(30)
    expect(yield* page(story)).toMatchObject({ screen: "title" })
    expect(yield* craft(story)).toBeUndefined()
    // It pauses and goes on, and the restart begins a new one.
    expect(playback(heard, "music.mp3")).toEqual(["Start", "Stop", "Start", "Stop", "Start", "Stop"])
    expect(heard.filter(it => it === "Start ./rush.mp3")).toHaveLength(1)
    expect(playback(heard, "menu.mp3")).toEqual(["Start", "Stop", "Start"])
  })
)

it.effect("the controls take the buttons of the menu behind them", () =>
  Effect.gen(function* () {
    const story = yield* open()
    const press = (key: Parameters<typeof Input.key>[0]) =>
      Effect.andThen(story.tap(0, Input.key(key)), page(story))
    expect(yield* press("KeyC")).toMatchObject({ screen: "title", controls: true })
    expect(yield* press("Enter")).toMatchObject({ screen: "title", controls: false })
    expect(yield* press("Enter")).toMatchObject({ screen: "race" })
    // A race has no menu to show them in front of.
    expect(yield* press("KeyC")).toMatchObject({ screen: "race", controls: false })
    yield* press("Escape")
    expect(yield* press("KeyC")).toMatchObject({ screen: "pause", controls: true })
    expect(yield* press("KeyR")).toMatchObject({ screen: "pause", controls: true })
    expect(yield* press("Escape")).toMatchObject({ screen: "pause", controls: false })
    expect(yield* press("Escape")).toMatchObject({ screen: "race" })
    yield* press("Escape")
    yield* press("KeyC")
    yield* story.click(IonRush, Menu.Leave)
    yield* story.tick(30)
    expect(yield* page(story)).toMatchObject({ screen: "title", controls: false })
  })
)

it.effect("the confirmed finish sets a record that survives the next grid", () =>
  Effect.gen(function* () {
    const heard: string[] = []
    const story = yield* open(heard)
    yield* story.tick(30)
    yield* story.tap(0, Input.key("Enter"))
    yield* story.hold(0, Pilot.Accelerate, true)
    for (let second = 0; second < 120 && (yield* page(story)).screen === "race"; second++) {
      yield* story.tick(60)
    }
    const time = (yield* story.look(Race, race => race.clock))!
    expect(yield* page(story)).toMatchObject({ screen: "results", best: time, record: true })
    const result = yield* craft(story)
    yield* story.display(3)
    yield* story.tick(240)
    expect(playback(heard, "menu.mp3")).toEqual(["Start", "Stop", "Start"])
    expect(yield* craft(story)).toEqual(result)
    expect(yield* page(story)).toMatchObject({ screen: "results", best: time, record: true })
    yield* story.tap(0, Input.key("Enter"))
    expect(yield* page(story)).toMatchObject({ screen: "race", best: time, record: false })
    expect((yield* story.look(Race, race => race.clock))!).toBeLessThan(0)
    expect(playback(heard, "music.mp3")).toEqual(["Start", "Stop", "Start"])
    expect(playback(heard, "menu.mp3")).toEqual(["Start", "Stop", "Start", "Stop"])
  })
)
