/** What a page knows of its player: whether they see it, whether it has the focus, and when they turn away. */
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Input, Mode, Node, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { many } from "./hosting.ts"
import { inRoom } from "./page-room.ts"

const Pad = Input.actions("Attention", { Pause: Input.button(), Run: Input.button() })
const PadKeys = Input.bind(Pad, { Pause: [Input.key("KeyP")], Run: [Input.key("Space")] })

/** It counts the ticks of its match, and those in which somebody holds the button. */
class Track extends Node.Service<Track>()("Track", {
  make: Effect.gen(function*() {
    const ticks = yield* Node.state(0), run = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      yield* ticks.update(n => n + 1)
      const { Run } = yield* Input.read(Pad)
      if (Run) yield* run.update(n => n + 1)
    }))
    return { ticks: ticks.get, run: run.get }
  })
}) {}
const TrackGame = Node.simulation(Track, { input: [Pad], players: 1 })

// The pause menu of the guide, and how a game opens it.
class PauseMenu extends Node.Service<PauseMenu>()("PauseMenu", {
  make: Effect.gen(function*() {
    yield* Seat.anyone.capture("all")
    yield* Node.connect(Seat.anyone.pressed(Pad.Pause), () => Node.free)
  })
}) {}
class WithMenu extends Node.Service<WithMenu>()("WithMenu", {
  make: Effect.gen(function*() {
    const menus = yield* Node.group("Menu", PauseMenu)
    const paused = Effect.map(menus.all, open => open.length > 0)
    const pause = Effect.flatMap(paused, open => open ? Effect.void : menus.spawn())
    const match = yield* Session.add("Match", TrackGame, { frozen: paused })
    yield* Node.connect(Seat.anyone.pressed(Pad.Pause), () => pause)
    yield* Node.connect(Browser.away, () => pause)
    return { match, menus: Effect.map(menus.all, open => open.length) }
  })
}) {}

/** It only stands still. It also polls, as a game does that knows of no signal. */
class Still extends Node.Service<Still>()("Still", {
  make: Effect.gen(function*() {
    const seen = yield* Node.state<readonly string[]>([])
    yield* Node.process(Effect.gen(function*() {
      const now = `${yield* Browser.visible}/${yield* Browser.focused}`
      yield* seen.update(all => all.at(-1) === now ? all : [...all, now])
    }))
    const match = yield* Session.add("Match", TrackGame, { frozen: Effect.map(Browser.focused, focused => !focused) })
    return { match, seen: seen.get }
  })
}) {}

const MenuView = Browser.node(WithMenu, h => h.p("Harbour")), StillView = Browser.node(Still, h => h.p("Harbour"))
const controls = Input.layer(PadKeys)
const played = (story: Pick<Story.Local, "look">) => Effect.map(story.look(Track, track => track.ticks), ticks => ticks ?? -1)

describe("a pause menu", () => {
  for (const as of ["visible", "hidden"] as const) it.effect(`opens once and stays open: ${as}`, () => Effect.gen(function*() {
    const story = yield* Story.run(MenuView).pipe(Effect.provide(controls))
    yield* story.tick(10)
    yield* story.show(as)
    if (as === "visible") yield* story.tick(2)
    const left = yield* played(story)
    // They go on to somewhere else, and come back by another way.
    if (as === "visible") yield* story.show("hidden")
    yield* story.show("visible")
    yield* story.tick(5)
    yield* story.show("focused")
    yield* story.tick(60)
    expect(yield* story.read(page => page.menus)).toBe(1)
    // Not even the tick that hears of it plays.
    expect([left, yield* played(story)]).toEqual([10, 10])
    yield* story.press(0, Pad.Pause)
    yield* story.tick(5)
    expect(yield* story.read(page => page.menus)).toBe(0)
    expect(yield* played(story)).toBeGreaterThan(13)
  }).pipe(Effect.scoped))

  it.effect("opens no second one over one that the player opened", () => Effect.gen(function*() {
    const story = yield* Story.run(MenuView).pipe(Effect.provide(controls))
    yield* story.press(0, Pad.Pause)
    yield* story.show("hidden")
    yield* story.show("focused")
    yield* story.tick()
    expect(yield* story.read(page => page.menus)).toBe(1)
  }).pipe(Effect.scoped))

  it.effect("can be closed while another window has the focus, such as with a gamepad", () => Effect.gen(function*() {
    const story = yield* Story.run(MenuView).pipe(Effect.provide(controls))
    yield* story.show("visible")
    yield* story.tick(2)
    yield* story.press(0, Pad.Pause)
    yield* story.tick(30)
    expect(yield* story.read(page => page.menus)).toBe(0)
  }).pipe(Effect.scoped))
})

it.effect("hears of a window that was in front between two ticks", () => Effect.gen(function*() {
  const story = yield* Story.run(MenuView).pipe(Effect.provide(controls))
  yield* story.tick(10)
  yield* story.show("visible")
  yield* story.show("focused")
  yield* story.tick(30)
  expect([yield* story.read(page => page.menus), yield* played(story)]).toEqual([1, 10])
}).pipe(Effect.scoped))

it.effect("hears of the other tab after a pad has gone on without the focus", () => Effect.gen(function*() {
  const story = yield* Story.run(MenuView).pipe(Effect.provide(controls))
  yield* story.show("visible")
  yield* story.tick(2)
  yield* story.press(0, Pad.Pause)
  yield* story.tick(5)
  const left = yield* played(story)
  yield* story.show("hidden")
  yield* story.show("focused")
  yield* story.tick(30)
  expect([yield* story.read(page => page.menus), yield* played(story)]).toEqual([1, left])
}).pipe(Effect.scoped))

it.effect("a mode needs no guard, and the press that goes on is not heard as a second leave", () => Effect.gen(function*() {
  class Moded extends Node.Service<Moded>()("Moded", {
    make: Effect.gen(function*() {
      const phase = yield* Mode.make<{ Play: void; Pause: void }>()("Phase", "Play", phase => ({
        Play: Effect.gen(function*() {
          yield* Node.connect(Seat.anyone.pressed(Pad.Pause), () => phase.go("Pause"))
          yield* Node.connect(Browser.away, () => phase.go("Pause"))
        }),
        Pause: Node.connect(Seat.anyone.pressed(Pad.Run), () => phase.go("Play"))
      }))
      yield* Session.add("Match", TrackGame, { frozen: Effect.map(phase.now, now => now === "Pause") })
      return { phase: phase.now }
    })
  }) {}
  const story = yield* Story.run(Browser.node(Moded, h => h.p("Harbour"))).pipe(Effect.provide(controls))
  yield* story.tick(10)
  yield* story.show("visible")
  yield* story.show("hidden")
  yield* story.show("focused")
  yield* story.tick(5)
  expect([yield* story.read(page => page.phase), yield* played(story)]).toEqual(["Pause", 10])
  yield* story.press(0, Pad.Run)
  yield* story.tick(5)
  expect(yield* story.read(page => page.phase)).toBe("Play")
}).pipe(Effect.scoped))

describe("a match that stands still while they are away", () => {
  it.effect("loses no tick on either side", () => Effect.gen(function*() {
    const story = yield* Story.run(StillView).pipe(Effect.provide(controls))
    yield* story.tick(10)
    yield* story.show("visible")
    yield* story.tick(30)
    expect(yield* played(story)).toBe(10)
    yield* story.show("hidden")
    yield* story.show("focused")
    expect(yield* played(story)).toBe(10)
    yield* story.tick(3)
    expect(yield* played(story)).toBe(13)
    // A node that polls saw each of them, although a hidden page runs no tick.
    expect(yield* story.read(page => page.seen)).toEqual(["true/true", "true/false", "false/false", "true/true"])
  }).pipe(Effect.scoped))

  it.effect("lets go of what was held", () => Effect.gen(function*() {
    const story = yield* Story.run(StillView).pipe(Effect.provide(controls))
    yield* story.hold(0, Pad.Run, true)
    yield* story.tick(4)
    yield* story.show("hidden")
    yield* story.show("focused")
    yield* story.tick(4)
    expect(yield* story.look(Track, track => track.run)).toBe(4)
  }).pipe(Effect.scoped))
})

it.effect("sound is quiet while they are away, and is back with them", () => {
  const gains: (number | undefined)[] = []
  class Loud extends Node.Service<Loud>()("Loud", {
    make: Effect.gen(function*() {
      yield* Audio.mix(Audio.master, { gain: Effect.map(Browser.focused, focused => focused ? 1 : 0) })
      yield* Audio.Sound.add("Music", { clip: Asset.sound("/sea.ogg"), loop: true })
    })
  }) {}
  return Effect.gen(function*() {
    const story = yield* Story.run(Browser.node(Loud, h => h.p("Harbour")))
    yield* story.tick(3)
    for (const as of ["visible", "focused", "hidden", "focused"] as const) {
      yield* story.show(as)
      if (as !== "hidden") yield* story.tick()
    }
    expect(gains).toEqual([0, 1, 0, 1])
  }).pipe(Effect.scoped, Effect.provide(Audio.silent({ trace: event => { if (event._tag === "Bus") gains.push(event.gain) } })))
})

it("is told and is no answer, so nobody can ask it", () => {
  // @ts-expect-error A signal is no Effect.
  const asks = Effect.gen(function*() { return yield* Browser.away })
  expect(Effect.runSyncExit(asks as Effect.Effect<unknown>)._tag).toBe("Failure")
})

it.effect("a hidden page runs no tick, and a test hears of it", () => Effect.gen(function*() {
  const story = yield* Story.run(StillView).pipe(Effect.provide(controls))
  yield* story.show("hidden")
  const now = story.now
  const exit = yield* Effect.exit(story.tick())
  expect(String(exit)).toContain("The page is hidden, and a browser runs no tick then")
  expect(story.now).toBe(now)
}).pipe(Effect.scoped))

it.effect("a node of a game cannot ask", () => Effect.gen(function*() {
  class Asks extends Node.Service<Asks>()("Asks", { make: Effect.asVoid(Browser.focused) }) {}
  class Hears extends Node.Service<Hears>()("Hears", { make: Node.connect(Browser.away, () => Effect.void) }) {}
  for (const game of [Node.simulation(Asks), Node.simulation(Hears)]) {
    expect(String(yield* Effect.exit(Effect.suspend(() => Story.simulate(game))))).toContain("only a page can do this")
  }
}))

describe("a match in a room", () => {
  class Online extends Node.Service<Online>()("Online", {
    make: Effect.gen(function*() {
      const ticks = yield* Node.state(0)
      yield* Node.process(ticks.update(n => n + 1))
    })
  }) {}
  const OnlineGame = Node.simulation(Online, { input: [Pad] })
  const online = many(OnlineGame, { room: "room", seats: 2 })
  const frozen = { menu: undefined, asks: undefined, visible: Effect.map(Browser.visible, on => !on) }
  for (const [name, how] of Object.entries(frozen)) it(`is asked to pause before a hidden page falls silent: ${name}`, () => {
    class Lobby extends Node.Service<Lobby>()("Lobby", {
      make: Effect.gen(function*() {
        const open = yield* Node.state(false)
        // The second one is a game that asks in each tick and sets a state.
        if (name === "asks") yield* Node.process(Effect.flatMap(Browser.visible, on => on ? Effect.void : open.set(true)))
        else yield* Node.connect(Browser.away, () => open.set(true))
        return { match: yield* Session.add("Match", OnlineGame, { at: Session.room("room"), frozen: how ?? open.get }), close: open.set(false) }
      })
    }) {}
    return inRoom(online, Story.run(Browser.node(Lobby, h => h.p("Harbour"))).pipe(Effect.provide(controls)), ({ story, host, beat, play }) => Effect.gen(function*() {
      expect(host.paused).toBeUndefined()
      yield* story.show("hidden")
      // The page runs nothing from here on. Only the room does, for a second.
      yield* beat(60)
      expect(host.paused?.by).toBe("0")
      const stood = host.session.confirmed.tick
      yield* beat(60)
      expect(host.session.confirmed.tick).toBe(stood)
      yield* story.show("focused")
      if (!how) yield* story.click(Lobby, page => page.close)
      yield* play(60)
      expect(host.paused).toBeUndefined()
      expect(host.session.confirmed.tick).toBeGreaterThan(stood + 30)
    }), { pause: { seconds: 30 } })
  })
})
